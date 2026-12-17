import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, open, readFile, realpath, rm, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { workspaceFilePathKey, workspaceTemporaryDirectoryPrefix } from '@setsuna-desktop/contracts';
import { designDocumentFileName, designImageFileExtensions, designPackageContentPrefix, designPackageImportStagingPrefix, designPackageManifestFile, designPackageResourceRoot,
  designPackageStagingFile, isDesignDocumentPath, isDesignLibraryPresetDocumentId, maxDesignPackageArchiveBytes,
  maxDesignPackageManifestBytes, type DesignPackageManifest, type DesignPackageImporters, type DesignPackageImportResult,
  type ImportDesignPackageInput } from '@setsuna-desktop/feature-design/contracts';
import { isNodeError } from '../../shared/node-errors.js';
import { withFileStateUpdate } from '../store/file-state-coordinator.js';
import { renameWithRetry } from '../store/json-file.js';
import { invalidDesignPackage, withDesignPackageArchive, type DesignPackageArchive } from './design-package-archive.js';
import { designPackageDependencies, designPackageFileLimits, designPackageTooLarge,
  parseDesignPackageText, readDesignPackageImageType, type DesignPackageDependency } from './design-package-dependencies.js';
import type { designStorageDirectories } from './design-storage-directories.js';
import type { DesignResourceOwnership } from './design-workspace-resource-root.js';
import { resolveExistingWorkspaceEntry } from './workspace-entry-mutations.js';

type ImportHost = Readonly<{
  storage: ReturnType<typeof designStorageDirectories>;
  ownership: DesignResourceOwnership;
  importers?: DesignPackageImporters;
}>;

type UnpackedDesignPackage = Readonly<{
  entry: string;
  documents: ReadonlyMap<string, string>;
  pencilLayoutRevision?: string;
}>;

export async function installDesignPackage(dataDirectory: string, root: string, input: ImportDesignPackageInput, host: ImportHost,
  signal: AbortSignal): Promise<DesignPackageImportResult> {
  const source = await resolveExistingWorkspaceEntry(dataDirectory, `${designPackageImportStagingPrefix}${input.ticket}/${designPackageStagingFile}`);
  if (!source.stats.isFile() || !source.stats.size) throw invalidDesignPackage();
  if (source.stats.size > maxDesignPackageArchiveBytes) throw designPackageTooLarge();
  signal.throwIfAborted();
  const staging = await importDirectory(await mkdtemp(path.join(root, workspaceTemporaryDirectoryPrefix)));
  try {
    const restored = input.format === 'sketch'
      ? await (await import('./design-sketch-import.js')).unpackSketch(source.target, staging.path, input.destination.name, signal, host.importers?.sketch)
      : await unpackPackage(source.target, staging.path, input.destination.name, signal, host.importers);
    return await withFileStateUpdate(root, () => commitPackage(root, staging, input.destination, restored, host, signal));
  } finally {
    await assertImportDirectory(staging).then(() => rm(staging.path, { recursive: true, force: true, maxRetries: 5 })).catch(() => undefined);
  }
}

async function unpackPackage(source: string, staging: string, name: string, signal: AbortSignal, importers?: DesignPackageImporters) {
  return withDesignPackageArchive(source, signal, async (archive) => {
    // A native manifest always wins. A damaged native package must not be reinterpreted as Pencil.
    if (!archive.paths.has(designPackageManifestFile)) {
      if (!importers) throw invalidDesignPackage();
      return unpackPencil(archive, staging, name, signal, importers.pencil);
    }
    const manifest = JSON.parse(await archive.readText(designPackageManifestFile, maxDesignPackageManifestBytes)) as Partial<DesignPackageManifest> | null;
    const archiveEntry = manifest?.entry;
    if (manifest?.formatVersion !== 1 || manifest.resourceRoot !== designPackageResourceRoot || typeof archiveEntry !== 'string'
      || !archiveEntry.startsWith(designPackageContentPrefix) || !isDesignDocumentPath(archiveEntry)) throw invalidDesignPackage();
    const entry = archiveEntry.slice(designPackageContentPrefix.length);
    const dependencies = designPackageDependencies(entry);
    const documents = new Map<string, string>();
    // Extract only the dependency graph, keeping the original bytes and paths intact.
    for (const dependency of dependencies.files.values()) {
      const document = await extractDependency(archive, designPackageContentPrefix, dependency, staging, signal);
      if (document) {
        if (dependency.path === entry && isDesignLibraryPresetDocumentId(document.documentId)) throw invalidDesignPackage();
        documents.set(dependency.path, document.documentId);
        dependencies.collect(document);
      }
    }
    if (archive.paths.size !== dependencies.files.size + 1) throw invalidDesignPackage('The design package contains unrelated files.');
    return { entry, documents };
  });
}

async function unpackPencil(archive: DesignPackageArchive, staging: string, name: string, signal: AbortSignal,
  convert: DesignPackageImporters['pencil']) {
  const candidates = [...archive.paths].filter((file) => /\.pen$/iu.test(file) && !file.startsWith('__MACOSX/') && !path.posix.basename(file).startsWith('._'));
  if (candidates.length !== 1) throw invalidDesignPackage('Expected a ZIP with one .pen document.');
  const [source] = candidates;
  const prefix = source.slice(0, source.lastIndexOf('/') + 1);
  const text = await archive.readText(source, designPackageFileLimits.document);
  const id = randomUUID();
  const { document, needsLayout } = await convert(text, id, (url, kind) => {
    // Resolve relative URLs only against the validated archive index, never the local filesystem.
    let relative: string;
    try { relative = decodeURIComponent(url).replace(/^(?:\.\/)+/u, ''); } catch { return; }
    if (!archive.paths.has(prefix + relative)) return;
    const extension = path.posix.extname(relative).slice(1).toLowerCase();
    if (kind === 'shader' ? extension === 'glsl' : designImageFileExtensions.some((ext) => ext === extension)) return relative;
  }, signal).catch((error: unknown) => {
    signal.throwIfAborted();
    throw invalidDesignPackage(error instanceof Error ? error.message : undefined);
  });
  const content = JSON.stringify(document, null, 2) + '\n';
  if (Buffer.byteLength(content) > designPackageFileLimits.document) throw designPackageTooLarge();
  const entry = designDocumentFileName(name);
  const dependencies = designPackageDependencies(entry, id);
  dependencies.collect(document);
  for (const asset of dependencies.files.values()) {
    if (asset.kind === 'image' || asset.kind === 'shader') await extractDependency(archive, prefix, asset, staging, signal);
  }
  await writeFile(path.join(staging, entry), content, { flag: 'wx', mode: 0o600, signal });
  const pencilLayoutRevision = needsLayout ? createHash('sha256').update(content).digest('hex') : undefined;
  return { entry, documents: new Map([[entry, id]]), pencilLayoutRevision };
}

async function extractDependency(archive: DesignPackageArchive, prefix: string, dependency: DesignPackageDependency,
  staging: string, signal: AbortSignal) {
  const target = path.join(staging, dependency.path);
  await mkdir(path.dirname(target), { recursive: true });
  const size = await archive.extract(prefix + dependency.path, target, designPackageFileLimits[dependency.kind]);
  if (dependency.kind === 'image') {
    const file = await open(target, 'r');
    try { await readDesignPackageImageType(file, size); } finally { await file.close(); }
    return;
  }
  return parseDesignPackageText(dependency, await readFile(target, { signal }));
}

async function commitPackage(root: string, staging: ImportDirectory, { name, linkedProjectId }: ImportDesignPackageInput['destination'],
  { entry, documents, pencilLayoutRevision }: UnpackedDesignPackage, { storage, ownership }: ImportHost, signal: AbortSignal) {
  const knownRoots = new Set((await storage.list()).map(({ path }) => workspaceFilePathKey(path, '.')));
  await assertImportDirectory(staging);
  const container = await reserveImportDirectory(root, name, knownRoots, signal);
  const resourceRoot = path.join(container.path, designPackageResourceRoot);
  const bindings = new Map<string, string>();
  try {
    for (const [relative, id] of documents) {
      signal.throwIfAborted();
      const target = path.join(resourceRoot, relative);
      if (relative === entry) await ownership.setProject(target, id, resourceRoot, linkedProjectId ?? null);
      else await ownership.remember(target, id, resourceRoot);
      bindings.set(target, id);
    }
    async function checkDestination() {
      // Even an empty directory added during registration belongs to its creator.
      const occupied = await lstat(resourceRoot).catch((error: unknown) => {
        if (isNodeError(error) && error.code === 'ENOENT') return undefined;
        throw error;
      });
      if (occupied) throw new Error('The design package destination is already occupied.');
      await Promise.all([assertImportDirectory(container), assertImportDirectory(staging)]);
      signal.throwIfAborted();
    }
    await checkDestination();
    const directory = await storage.withNewDirectoryGrant(resourceRoot,
      () => renameWithRetry(staging.path, resourceRoot, { beforeRename: checkDestination }));
    return { storageId: directory.id, path: entry, ...(pencilLayoutRevision && { pencilLayoutRevision }) };
  } catch (error) {
    for (const [target, id] of bindings) await ownership.forget(target, id).catch(() => undefined);
    await assertImportDirectory(container).then(() => rmdir(container.path)).catch(() => undefined);
    throw error;
  }
}

async function reserveImportDirectory(root: string, name: string, knownRoots: ReadonlySet<string>, signal: AbortSignal) {
  for (let ordinal = 1; ; ordinal += 1) {
    signal.throwIfAborted();
    const folder = path.join(root, ordinal === 1 ? name : `${name} ${ordinal}`);
    if (knownRoots.has(workspaceFilePathKey(folder, designPackageResourceRoot))) continue;
    try {
      await mkdir(folder, { mode: 0o700 });
      return importDirectory(folder);
    } catch (error) {
      if (!isNodeError(error) || error.code !== 'EEXIST') throw error;
    }
  }
}

type ImportDirectory = Awaited<ReturnType<typeof importDirectory>>;

async function importDirectory(directory: string) {
  const [canonical, stats] = await Promise.all([realpath(directory), lstat(directory, { bigint: true })]);
  if (path.relative(directory, canonical) || !stats.isDirectory()) throw new Error('The design package directory has changed.');
  return { path: directory, dev: stats.dev, ino: stats.ino, birthtime: stats.birthtimeNs };
}

async function assertImportDirectory(expected: ImportDirectory) {
  const current = await importDirectory(expected.path);
  if (current.dev !== expected.dev || current.ino !== expected.ino || current.birthtime !== expected.birthtime) {
    throw new Error('The design package directory has changed.');
  }
}
