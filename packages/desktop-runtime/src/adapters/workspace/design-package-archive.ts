import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { addAbortSignal } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32 } from 'node:zlib';
import { openPromise, type Entry, type ZipFile } from 'yauzl';
import { designPackageContentPrefix, designPackageManifestFile, maxDesignPackageContentBytes,
  maxDesignPackageFiles, maxDesignPackageManifestBytes } from '@setsuna-desktop/feature-design/contracts';
import { FeatureOperationFailure } from '@setsuna-desktop/feature-core/operation';
import { isNodeError } from '../../shared/node-errors.js';
import { designPackageTooLarge, reserveDesignPackagePath, type DesignPackagePaths } from './design-package-dependencies.js';

type DesignPackageArchive = Readonly<{
  entryCount: number;
  extract(name: string, target: string, limit: number): Promise<number>;
}>;

export function withDesignPackageArchive<T>(source: string, signal: AbortSignal, use: (archive: DesignPackageArchive) => Promise<T>) {
  return withDesignZipReader(source, signal, invalidDesignPackage, async (zip) => {
    const entries = await indexArchive(zip, signal);
    return use({ entryCount: entries.size, extract: (name, target, limit) => extract(zip, entries, name, target, limit, signal) });
  });
}

export async function withDesignZipReader<T>(source: string, signal: AbortSignal, invalid: () => FeatureOperationFailure,
  use: (zip: ZipFile) => Promise<T>) {
  let zip: ZipFile | undefined;
  try {
    signal.throwIfAborted();
    zip = await openPromise(source, { autoClose: false, decodeStrings: false });
    return await use(zip);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof FeatureOperationFailure || (isNodeError(error) && error.syscall)) throw error;
    throw invalid();
  } finally {
    if (zip) {
      const closed = once(zip, 'close');
      zip.close();
      await closed;
    }
  }
}

async function indexArchive(zip: ZipFile, signal: AbortSignal) {
  if (zip.entryCount > maxDesignPackageFiles + 1) throw designPackageTooLarge();
  const names: DesignPackagePaths = new Map();
  const entries = new Map<string, Entry>();
  const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let contentBytes = 0;
  let compressedBytes = 0;
  for await (const entry of designZipEntries(zip, signal)) {
    const name = utf8.decode(entry.fileNameRaw);
    const unixType = (entry.externalFileAttributes >>> 16) & 0o170000;
    const dosDirectoryOrReparsePoint = entry.externalFileAttributes & 0x410;
    if (entries.has(name) || !entry.canDecodeFileData() || dosDirectoryOrReparsePoint
      || (unixType !== 0 && unixType !== 0o100000)) throw invalidDesignPackage();
    compressedBytes += entry.compressedSize;
    if (compressedBytes > zip.fileSize) throw invalidDesignPackage();
    if (name === designPackageManifestFile) {
      if (entry.uncompressedSize > maxDesignPackageManifestBytes) throw designPackageTooLarge();
    } else {
      if (!name.startsWith(designPackageContentPrefix)) throw invalidDesignPackage();
      reserveDesignPackagePath(name.slice(designPackageContentPrefix.length), names);
      contentBytes += entry.uncompressedSize;
      if (contentBytes > maxDesignPackageContentBytes) throw designPackageTooLarge();
    }
    entries.set(name, entry);
  }
  return entries;
}

export async function* designZipEntries(zip: ZipFile, signal: AbortSignal) {
  // Entry objects retain central-directory strings and extra fields independently of file contents.
  let metadataBytes = 0;
  for await (const entry of zip.eachEntry()) {
    signal.throwIfAborted();
    metadataBytes += entry.fileNameLength + entry.extraFieldLength + entry.fileCommentLength;
    if (metadataBytes > 4 * 1024 ** 2) throw designPackageTooLarge();
    yield entry;
  }
}

async function extract(zip: ZipFile, entries: ReadonlyMap<string, Entry>, name: string, target: string, limit: number, signal: AbortSignal) {
  const entry = entries.get(name);
  if (!entry) throw invalidDesignPackage(`The design package is missing "${name}".`);
  if (entry.uncompressedSize > limit) throw designPackageTooLarge();
  const chunks = readDesignZipEntry(zip, entry, signal, () => invalidDesignPackage(`The design package entry "${name}" is damaged.`));
  await pipeline(chunks, createWriteStream(target, { flags: 'wx', mode: 0o600 }), { signal });
  return entry.uncompressedSize;
}

export async function* readDesignZipEntry(zip: ZipFile, entry: Entry, signal: AbortSignal, invalid: () => FeatureOperationFailure) {
  signal.throwIfAborted();
  const stream = addAbortSignal(signal, await zip.openReadStreamPromise(entry));
  let checksum = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    checksum = crc32(chunk, checksum);
    yield chunk;
  }
  // The ZIP reader enforces the declared size. Verify the complete payload as well.
  if (checksum !== entry.crc32) throw invalid();
}

export function invalidDesignPackage(message = 'The ZIP is not a valid Setsuna design package.') {
  return new FeatureOperationFailure({ code: 'DESIGN_PACKAGE_INVALID', message, retryable: false });
}
