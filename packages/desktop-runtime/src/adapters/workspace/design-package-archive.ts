import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { addAbortSignal } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32 } from 'node:zlib';
import { openPromise, type Entry, type ZipFile } from 'yauzl';
import { designPackageContentPrefix, designPackageManifestFile, isPortableDesignPackagePathPart, maxDesignPackageContentBytes,
  maxDesignPackageFiles, maxDesignPackageManifestBytes } from '@setsuna-desktop/feature-design/contracts';
import { FeatureOperationFailure } from '@setsuna-desktop/feature-core/operation';
import { isNodeError } from '../../shared/node-errors.js';
import { designPackageTooLarge, reserveDesignPackagePath, type DesignPackagePaths } from './design-package-dependencies.js';

export type DesignPackageArchive = Readonly<{
  paths: ReadonlySet<string>;
  readText(name: string, limit: number): Promise<string>;
  extract(name: string, target: string, limit: number): Promise<number>;
}>;

export function withDesignPackageArchive<T>(source: string, signal: AbortSignal, use: (archive: DesignPackageArchive) => Promise<T>) {
  return withDesignZipReader(source, signal, invalidDesignPackage, async (zip) => {
    const entries = await indexArchive(zip, signal);
    function contents(name: string, limit: number) {
      const entry = entries.get(name);
      if (!entry) throw invalidDesignPackage(`The design package is missing "${name}".`);
      if (entry.uncompressedSize > limit) throw designPackageTooLarge();
      const chunks = readDesignZipEntry(zip, entry, signal, () => invalidDesignPackage(`The design package entry "${name}" is damaged.`));
      return { chunks, size: entry.uncompressedSize };
    }
    return use({
      paths: new Set(entries.keys()),
      async readText(name, limit) {
        const { chunks, size } = contents(name, limit);
        const buffers: Buffer[] = [];
        for await (const chunk of chunks) buffers.push(chunk);
        return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(buffers, size));
      },
      async extract(name, target, limit) {
        const { chunks, size } = contents(name, limit);
        await pipeline(chunks, createWriteStream(target, { flags: 'wx', mode: 0o600 }), { signal });
        return size;
      },
    });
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
  const entries = new Map<string, Entry>();
  let hasDirectories = false;
  const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let contentBytes = 0;
  let compressedBytes = 0;
  for await (const entry of designZipEntries(zip, signal)) {
    const name = utf8.decode(entry.fileNameRaw);
    const unixType = (entry.externalFileAttributes >>> 16) & 0o170000;
    const directory = name.endsWith('/') && !entry.uncompressedSize && (unixType === 0 || unixType === 0o040000);
    if (directory && !(entry.externalFileAttributes & 0x400)) {
      // Pencil exports can include directory markers. Only file dependencies are extracted.
      if (!name.slice(0, -1).split('/').every(isPortableDesignPackagePathPart)) throw invalidDesignPackage();
      hasDirectories = true;
      continue;
    }
    if (entries.has(name) || !entry.canDecodeFileData() || (entry.externalFileAttributes & 0x410)
      || (unixType !== 0 && unixType !== 0o100000)) throw invalidDesignPackage();
    compressedBytes += entry.compressedSize;
    if (compressedBytes > zip.fileSize) throw invalidDesignPackage();
    if (name === designPackageManifestFile) {
      if (entry.uncompressedSize > maxDesignPackageManifestBytes) throw designPackageTooLarge();
    } else {
      contentBytes += entry.uncompressedSize;
      if (contentBytes > maxDesignPackageContentBytes) throw designPackageTooLarge();
    }
    entries.set(name, entry);
  }
  // The manifest may be the last entry. Native packages have a strict content/ layout.
  const native = entries.has(designPackageManifestFile);
  if (native && hasDirectories) throw invalidDesignPackage();
  const names: DesignPackagePaths = new Map();
  for (const name of entries.keys()) {
    if (name === designPackageManifestFile) continue;
    if (native && !name.startsWith(designPackageContentPrefix)) throw invalidDesignPackage();
    reserveDesignPackagePath(native ? name.slice(designPackageContentPrefix.length) : name, names);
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

export function invalidDesignPackage(message = 'The ZIP is not a valid Setsuna or Pencil design package.') {
  return new FeatureOperationFailure({ code: 'DESIGN_PACKAGE_INVALID', message, retryable: false });
}
