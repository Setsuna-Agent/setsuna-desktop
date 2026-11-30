import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Entry, ZipFile } from 'yauzl';
import { detectWorkspacePreviewImageMimeType, MAX_WORKSPACE_IMAGE_BYTES, WORKSPACE_TEXT_FILE_EDIT_MAX_BYTES } from '@setsuna-desktop/contracts';
import { designDocumentFileName, designImageExtensions, maxDesignPackageContentBytes, maxDesignPackageFiles,
  type DesignSketchImporter } from '@setsuna-desktop/feature-design/contracts';
import { FeatureOperationFailure } from '@setsuna-desktop/feature-core/operation';
import { designZipEntries, readDesignZipEntry, withDesignZipReader } from './design-package-archive.js';
import { designPackageTooLarge } from './design-package-dependencies.js';

const sketchPageRef = /^pages\/[^/\\\p{Cc}]+$/u;
const sketchImageRef = /^images\/[^/\\\p{Cc}]+$/u;
const maxSketchJsonBytes = 64 * 1024 ** 2;

export function unpackSketch(source: string, staging: string, name: string, signal: AbortSignal, convertSketch?: DesignSketchImporter) {
  if (!convertSketch) throw invalidSketch('Sketch import is unavailable.');
  return withDesignZipReader(source, signal, invalidSketch, async (zip) => {
    const entries = await indexSketchEntries(zip, signal);
    let jsonBytes = 0;
    async function readJson(name: string) {
      const entry = entries.get(name);
      if (!entry) throw invalidSketch(`The Sketch file is missing ${name}.`);
      jsonBytes += entry.uncompressedSize;
      if (jsonBytes > maxSketchJsonBytes) throw designPackageTooLarge();
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readEntry(zip, entry, signal))) as unknown;
    }
    const document = await readJson('document.json');
    const refs = record(document)?.pages;
    if (!Array.isArray(refs) || !refs.length || refs.length > entries.size) throw invalidSketch();
    const pages: unknown[] = [];
    const seenPages = new Set<string>();
    for (const reference of refs) {
      const ref = record(reference)?._ref;
      if (typeof ref !== 'string' || !sketchPageRef.test(ref) || seenPages.has(ref)) throw invalidSketch();
      seenPages.add(ref);
      pages.push(await readJson(`${ref}.json`));
    }

    const images = new Map<string, string | undefined>();
    const written = new Set<string>();
    async function importImage(reference: unknown) {
      const image = record(reference);
      const ref = typeof image?._ref === 'string' && sketchImageRef.test(image._ref) ? image._ref : undefined;
      if (ref && images.has(ref)) return images.get(ref);
      const file = ref ? entries.get(ref) : undefined;
      if (file && file.uncompressedSize > MAX_WORKSPACE_IMAGE_BYTES) throw designPackageTooLarge();
      const bytes = file ? await readEntry(zip, file, signal) : inlineSketchImage(image);
      const mime = bytes && detectWorkspacePreviewImageMimeType(bytes);
      let asset: string | undefined;
      if (bytes && mime && mime !== 'image/svg+xml') {
        const hash = createHash('sha256').update(bytes).digest('hex');
        asset = `design-assets/${hash}.${designImageExtensions[mime]}`;
        if (!written.has(asset)) {
          if (!written.size) await mkdir(path.join(staging, 'design-assets'));
          await writeFile(path.join(staging, asset), bytes, { flag: 'wx', mode: 0o600, signal });
          written.add(asset);
        }
      }
      if (ref) images.set(ref, asset);
      return asset;
    }

    const id = randomUUID();
    const imported = await convertSketch(document, pages, id, importImage, signal).catch((error: unknown) => {
      // Keep format errors actionable while retaining the storage adapter's filesystem and cancellation errors.
      if (error instanceof Error && !('code' in error)) throw invalidSketch(error.message);
      throw error;
    });
    const content = JSON.stringify(imported, null, 2) + '\n';
    if (Buffer.byteLength(content) > WORKSPACE_TEXT_FILE_EDIT_MAX_BYTES) throw designPackageTooLarge();
    const entry = designDocumentFileName(name);
    await writeFile(path.join(staging, entry), content, { flag: 'wx', mode: 0o600, signal });
    return { entry, documents: new Map([[entry, id]]) };
  });
}

async function indexSketchEntries(zip: ZipFile, signal: AbortSignal) {
  if (zip.entryCount > maxDesignPackageFiles) throw designPackageTooLarge();
  const entries = new Map<string, Entry>();
  let total = 0;
  let compressed = 0;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for await (const entry of designZipEntries(zip, signal)) {
    const name = decoder.decode(entry.fileNameRaw);
    if (name !== 'document.json' && !sketchPageRef.test(name) && !sketchImageRef.test(name)) continue;
    const unixType = (entry.externalFileAttributes >>> 16) & 0o170000;
    if (entries.has(name) || !entry.canDecodeFileData() || (entry.externalFileAttributes & 0x410)
      || (unixType !== 0 && unixType !== 0o100000)) throw invalidSketch();
    total += entry.uncompressedSize;
    compressed += entry.compressedSize;
    if (total > maxDesignPackageContentBytes) throw designPackageTooLarge();
    if (compressed > zip.fileSize) throw invalidSketch();
    entries.set(name, entry);
  }
  return entries;
}

async function readEntry(zip: ZipFile, entry: Entry, signal: AbortSignal) {
  const chunks: Buffer[] = [];
  for await (const chunk of readDesignZipEntry(zip, entry, signal, invalidSketch)) chunks.push(chunk);
  return Buffer.concat(chunks, entry.uncompressedSize);
}

function inlineSketchImage(image: Record<string, unknown> | undefined) {
  const data = record(image?.data)?._data;
  if (typeof data !== 'string') return;
  if (data.length > Math.ceil(MAX_WORKSPACE_IMAGE_BYTES / 3) * 4) throw designPackageTooLarge();
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length > MAX_WORKSPACE_IMAGE_BYTES) throw designPackageTooLarge();
  return bytes.toString('base64') === data ? bytes : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function invalidSketch(message = 'The .sketch file is not a valid Sketch document.') {
  return new FeatureOperationFailure({ code: 'DESIGN_PACKAGE_INVALID', message, retryable: false });
}
