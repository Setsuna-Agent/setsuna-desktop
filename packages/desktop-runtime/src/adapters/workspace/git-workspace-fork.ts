import {
  workspaceProjectRoots, type WorkspaceProject, type WorkspaceWorktree, type WorkspaceWorktreeArchive,
} from '@setsuna-desktop/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, readdir, readlink, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { CreatedWorkspaceFork, WorkspaceFork } from '../../ports/workspace-fork.js';
import { pathWithinRoot } from '../../security/workspace-path-policy.js';
import { isNodeErrorCode } from '../../shared/node-errors.js';
import { withFileStateUpdate } from '../store/file-state-coordinator.js';
import { readJsonFile, writeJsonFile } from '../store/json-file.js';
import {
  checkoutRegistration, fetchWorktreeRemotes, git, gitBytes, gitCommonDirectory, gitTopLevel, listGitWorktreeLocations,
  matchesCheckout, relativeWithin, requireCheckoutRegistration, resolveWorktreePath, type CheckoutRegistration,
} from './git-worktree-locations.js';
import { WorktreeConfiguration, worktreeScriptForPlatform } from './worktree-configuration.js';
import { runWorktreeScript } from './worktree-setup.js';

const MANAGED_DIRECTORY = /^[a-f0-9-]{36}$/u;
const WORKTREE_ID = /^worktree_([a-f0-9-]{36}|[a-f0-9]{32})$/u;
type AttachedCheckout = { gitRoot: string; gitDirectory: string };
type WorktreeMetadata = {
  prefix: string; name: string; createdAt: string; sourceProjectId?: string; primaryRootId?: string;
  checkout?: AttachedCheckout;
  registrationId?: string;
  directory?: string;
  snapshot?: { head: string; archivedAt: string; commonDirectory: string; gitDirectory: string };
};
type ProjectWorktree = { view: WorkspaceWorktree; prefix: string; gitDirectory: string; registrationId: string; managed: boolean };

/** Copies the current checkout without stashing, checking out, or changing its index. */
export class GitWorkspaceFork implements WorkspaceFork {
  private readonly pending = new Set<string>();
  private readonly configuration: WorktreeConfiguration;

  constructor(private readonly root: string, listProjectIds: () => Promise<readonly string[]> = async () => []) {
    this.configuration = new WorktreeConfiguration(root, listProjectIds);
  }

  async getWorkspace(workspaceId: string, sourceProject?: WorkspaceProject): Promise<(WorkspaceProject & { sourceProjectId?: string }) | undefined> {
    const id = WORKTREE_ID.exec(workspaceId)?.[1];
    if (!id) return undefined;
    const file = this.metadataFile(id);
    const observed = await readJsonFile<WorktreeMetadata | null>(file, null);
    if (!observed || (sourceProject && observed.sourceProjectId && observed.sourceProjectId !== sourceProject.id)) return undefined;
    const gitRoot = observed.checkout?.gitRoot ?? observed.directory ?? path.join(await realpath(this.root), id);
    const registration = await checkoutRegistration(gitRoot);
    const registrationId = !observed.snapshot && isRecordedCheckout(registration, observed) ? registration?.registrationId : undefined;
    const metadata = await completeLegacyBinding(file, observed, registrationId, sourceProject);
    if (!metadata || (sourceProject && metadata.sourceProjectId !== sourceProject.id)) return undefined;
    const usable = isRecordedCheckout(registration, metadata);
    const workspacePath = usable ? await resolveWorktreePath(gitRoot, metadata.prefix) : undefined;
    return {
      id: workspaceId, name: metadata.name, path: workspacePath, gitRoot: usable ? gitRoot : undefined,
      createdAt: metadata.createdAt, updatedAt: metadata.createdAt,
      ...(metadata.sourceProjectId ? { sourceProjectId: metadata.sourceProjectId } : {}),
      ...(metadata.primaryRootId && workspacePath ? { roots: [{ id: metadata.primaryRootId, path: workspacePath, gitRoot }] } : {}),
    };
  }

  async listWorktrees(project: WorkspaceProject): Promise<WorkspaceWorktree[]> {
    return (await this.projectWorktrees(project)).map(({ view }) => view);
  }

  reuseWorktree<T>(project: WorkspaceProject, worktreeId: string, bind: (workspaceId: string) => Promise<T>): Promise<T | undefined> {
    return this.withProjectWorktree(project, worktreeId, async ({ managed, prefix, gitDirectory, registrationId, view }) => {
      if (!managed) {
        const file = this.metadataFile(worktreeId.slice('worktree_'.length));
        await withFileStateUpdate(file, async () => {
          if (await readJsonFile<WorktreeMetadata | null>(file, null)) return;
          await writeJsonFile(file, {
            prefix, checkout: { gitRoot: view.gitRoot, gitDirectory }, registrationId, name: project.name,
            createdAt: new Date().toISOString(), sourceProjectId: project.id, primaryRootId: workspaceProjectRoots(project)[0]?.id,
          } satisfies WorktreeMetadata);
        });
      }
      if ((await this.getWorkspace(worktreeId, project))?.path) return bind(worktreeId);
    });
  }

  async removeWorktree(
    project: WorkspaceProject,
    worktreeId: string,
    whileIdle: Parameters<WorkspaceFork['removeWorktree']>[2],
    { archive = false, signal }: NonNullable<Parameters<WorkspaceFork['removeWorktree']>[3]> = {},
  ): Promise<boolean> {
    const source = project.path;
    if (!source) return false;
    const removed = await this.withProjectWorktree(project, worktreeId, async (checkout) => {
      const { view, gitDirectory, registrationId, managed } = checkout;
      if (!view.canRemove) throw new Error('The repository’s main checkout cannot be removed.');
      if (archive && !managed) throw new Error('Only managed worktrees can be archived.');
      await whileIdle(view, async (assertUnoccupied) => {
        signal?.throwIfAborted();
        await assertUnoccupied();
        const cleanup = worktreeScriptForPlatform((await this.readEnvironment(project.id)).value.cleanup);
        await requireCleanWorktree(checkout, archive && !cleanup);
        if (!archive) await requireReachableWorktreeHead(view.gitRoot);
        if (cleanup) {
          await requireNoSubmodules(view.gitRoot);
          await runWorktreeScript('cleanup', cleanup, source, view.path, path.dirname(this.root), signal);
          // A cleanup script can remove generated files. Archive only after checking what remains.
          await requireCleanWorktree(checkout, archive);
          if (!archive) await requireReachableWorktreeHead(view.gitRoot);
        }
        signal?.throwIfAborted();
        if (archive) await this.saveArchive(project.id, view, gitDirectory, registrationId);
        // Another window can register part of the checkout while a hook runs.
        await assertUnoccupied();
        if (!matchesCheckout(await checkoutRegistration(view.gitRoot), gitDirectory, registrationId)) {
          throw new Error('The worktree registration changed before removal.');
        }
        signal?.throwIfAborted();
        await git(source, ['worktree', 'remove', '--', view.gitRoot]);
        if (managed && !archive) await rm(this.metadataFile(worktreeId.slice('worktree_'.length)), { force: true });
      });
      return true;
    });
    return removed === true;
  }

  private async saveArchive(projectId: string, worktree: WorkspaceWorktree, gitDirectory: string, registrationId: string): Promise<void> {
    const id = worktree.id.slice('worktree_'.length);
    const file = this.metadataFile(id);
    await withFileStateUpdate(file, async () => {
      const metadata = await readJsonFile<WorktreeMetadata | null>(file, null);
      if (!metadata || metadata.checkout || (metadata.sourceProjectId && metadata.sourceProjectId !== projectId)) {
        throw new Error('Worktree registration changed.');
      }
      const head = (await git(worktree.gitRoot, ['rev-parse', '--verify', 'HEAD'])).trim();
      const commonDirectory = await gitCommonDirectory(worktree.gitRoot);
      // Pin the saved commit and persist recovery metadata before removing the checkout.
      await git(worktree.gitRoot, ['update-ref', archiveRef(id), head]);
      await writeJsonFile(file, {
        ...metadata, sourceProjectId: projectId, registrationId, snapshot: { head, commonDirectory, gitDirectory, archivedAt: new Date().toISOString() },
      } satisfies WorktreeMetadata);
    });
  }

  async listArchives(project: WorkspaceProject): Promise<WorkspaceWorktreeArchive[]> {
    const files = await readdir(this.root).catch((error: unknown) => {
      if (!isNodeErrorCode(error, 'ENOENT')) throw error;
      return [];
    });
    const archives: WorkspaceWorktreeArchive[] = [];
    for (const name of files) {
      const id = name.endsWith('.json') ? name.slice(0, -5) : '';
      if (!MANAGED_DIRECTORY.test(id)) continue;
      const metadata = await readJsonFile<WorktreeMetadata | null>(this.metadataFile(id), null);
      if (metadata?.sourceProjectId !== project.id || !metadata.snapshot) continue;
      const gitRoot = metadata.directory ?? path.join(this.root, id);
      if (isRecordedCheckout(await checkoutRegistration(gitRoot), metadata)) continue;
      archives.push({ id: `worktree_${id}`, gitRoot, head: metadata.snapshot.head, archivedAt: metadata.snapshot.archivedAt });
    }
    return archives.sort((a, b) => b.archivedAt.localeCompare(a.archivedAt));
  }

  async restoreArchive(project: WorkspaceProject, worktreeId: string): Promise<boolean> {
    const id = WORKTREE_ID.exec(worktreeId)?.[1];
    const source = project.path;
    if (!id || !MANAGED_DIRECTORY.test(id) || !source) return false;
    const file = this.metadataFile(id);
    const observed = await readJsonFile<WorktreeMetadata | null>(file, null);
    if (!observed?.snapshot || observed.sourceProjectId !== project.id) return false;
    const previousRoot = observed.directory ?? path.join(await realpath(this.root), id);
    // Wait for removal's Git process to release the checkout before reusing its path.
    return withFileStateUpdate(previousRoot, () => withFileStateUpdate(file, async () => {
      const metadata = await readJsonFile<WorktreeMetadata | null>(file, null);
      const snapshot = metadata?.snapshot;
      if (!metadata || !snapshot || snapshot.archivedAt !== observed.snapshot?.archivedAt || metadata.sourceProjectId !== project.id) return false;
      if (isRecordedCheckout(await checkoutRegistration(previousRoot), metadata)) return false;
      const repository = await gitTopLevel(source);
      if (path.relative(snapshot.commonDirectory, await gitCommonDirectory(repository)) !== '') {
        throw new Error('This snapshot belongs to a different Git repository.');
      }
      const { value } = await this.readSettings(project.id);
      const destination = await this.createDestination(value.rootDirectory, repository, id);
      this.pending.add(destination);
      let added = false;
      try {
        await git(repository, ['-c', 'core.hooksPath=', 'worktree', 'add', '--detach', '--', destination, snapshot.head]);
        added = true;
        await ensureWorktreeDirectory(destination, path.resolve(destination, metadata.prefix));
        const { registrationId } = await requireCheckoutRegistration(destination);
        await writeJsonFile(file, { ...metadata, registrationId, directory: value.rootDirectory ? destination : undefined, snapshot: undefined });
      } catch (error) {
        if (added) await git(repository, ['worktree', 'remove', '--force', '--', destination]);
        throw error;
      } finally {
        this.pending.delete(destination);
      }
      // The checkout now holds HEAD. A stale pin is safe if Git cannot remove it yet.
      await git(repository, ['update-ref', '-d', archiveRef(id), snapshot.head]).catch(() => undefined);
      return true;
    }));
  }

  private async withProjectWorktree<T>(
    project: WorkspaceProject, worktreeId: string, operation: (choice: ProjectWorktree) => Promise<T>,
  ): Promise<T | undefined> {
    const choice = (await this.projectWorktrees(project)).find(({ view }) => view.id === worktreeId);
    if (!choice) return undefined;
    // A worktree can appear under several projects. Serialize by its physical checkout
    // so conversation binding cannot race removal through a different project ID.
    return withFileStateUpdate(choice.view.gitRoot, async () => {
      if (matchesCheckout(await checkoutRegistration(choice.view.gitRoot), choice.gitDirectory, choice.registrationId)) return operation(choice);
    });
  }

  readSettings(projectId?: string) { return this.configuration.readSettings(projectId); }
  saveSettings(projectId: string, input: Parameters<WorktreeConfiguration['saveSettings']>[1]) {
    return this.configuration.saveSettings(projectId, input);
  }
  readEnvironment(projectId: string) { return this.configuration.readEnvironment(projectId); }
  saveEnvironment(projectId: string, input: Parameters<WorktreeConfiguration['saveEnvironment']>[1]) {
    return this.configuration.saveEnvironment(projectId, input);
  }
  getSetupCommand(projectId: string) { return this.configuration.readSetupCommand(projectId); }
  setSetupCommand(projectId: string, input: Parameters<WorktreeConfiguration['saveSetupCommand']>[1]) {
    return this.configuration.saveSetupCommand(projectId, input);
  }

  private async projectWorktrees(project: WorkspaceProject): Promise<ProjectWorktree[]> {
    if (!project.path) return [];
    const locations = await listGitWorktreeLocations(project.path);
    const managedRoot = await realpath(this.root).catch((error: unknown) => {
      if (!isNodeErrorCode(error, 'ENOENT')) throw error;
      return undefined;
    });
    const options: ProjectWorktree[] = [];
    for (const checkout of locations) {
      const { gitDirectory, registrationId, prefix, gitRoot, path: workspacePath, branch, head, canRemove } = checkout;
      const location = { gitRoot, path: workspacePath, branch, head, canRemove };
      if (this.pending.has(location.gitRoot)) continue;
      const directory = path.basename(location.gitRoot);
      if (MANAGED_DIRECTORY.test(directory)) {
        const file = this.metadataFile(directory);
        const observed = await readJsonFile<WorktreeMetadata | null>(file, null);
        const managed = observed?.directory ?? (managedRoot && path.join(managedRoot, directory));
        if (observed && managed && path.relative(managed, gitRoot) === '' && isRecordedCheckout(checkout, observed)) {
          const metadata = await completeLegacyBinding(file, observed, observed.snapshot ? undefined : registrationId);
          if (!metadata || (metadata.registrationId && metadata.registrationId !== registrationId)) continue;
          if (metadata.prefix === prefix && (!metadata.sourceProjectId || metadata.sourceProjectId === project.id)) {
            options.push({ view: { id: `worktree_${directory}`, ...location, createdAt: metadata.createdAt },
              prefix, gitDirectory, registrationId, managed: true });
          }
          continue;
        }
      }

      // Store external checkout bindings only when selected. The same Git checkout
      // can back different projects in a monorepo without sharing their identities.
      const id = createHash('sha256').update(JSON.stringify([project.id, location.gitRoot, gitDirectory, registrationId, prefix])).digest('hex').slice(0, 32);
      options.push({ view: { id: `worktree_${id}`, ...location }, prefix, gitDirectory, registrationId, managed: false });
    }
    return options;
  }

  private metadataFile(id: string): string {
    return path.join(this.root, `${id}.json`);
  }

  private async createDestination(directory: string | null, repository: string, id: string): Promise<string> {
    const root = directory ?? this.root;
    if (pathWithinRoot(root, repository)) throw new Error('Choose a worktree directory outside the source checkout.');
    await mkdir(root, { recursive: true });
    const resolved = await realpath(root);
    if (pathWithinRoot(resolved, repository)) throw new Error('Choose a worktree directory outside the source checkout.');
    return path.join(resolved, id);
  }

  async createWorktree(workspacePath: string, project?: WorkspaceProject, signal?: AbortSignal): Promise<CreatedWorkspaceFork> {
    signal?.throwIfAborted();
    const setup = project ? await this.getSetupCommand(project.id) : '';
    const { value: settings } = await this.readSettings(project?.id);
    const source = await realpath(workspacePath);
    const repository = await gitTopLevel(source);
    const prefix = relativeWithin(repository, source);
    if (settings.fetchBeforeCreate) await fetchWorktreeRemotes(repository, signal);
    const head = (await git(repository, ['rev-parse', '--verify', 'HEAD'])).trim();
    const id = randomUUID();
    const destination = await this.createDestination(settings.rootDirectory, repository, id);
    await mkdir(this.root, { recursive: true });
    const patchFile = path.join(this.root, `${id}.patch`);
    const metadataFile = this.metadataFile(id);
    let added = false;
    this.pending.add(destination);
    const publish = () => { this.pending.delete(destination); };
    const rollback = async () => {
      try {
        if (!added) return;
        await git(repository, ['worktree', 'remove', '--force', destination]);
        added = false;
        await rm(metadataFile, { force: true });
      } finally {
        publish();
      }
    };
    try {
      // One binary patch includes both staged and unstaged changes. Git ignores ignored
      // build outputs; untracked files are copied separately without following symlinks.
      // A linked checkout would omit the submodules' working files.
      await requireNoSubmodules(repository);
      // Text hunks can contain non-UTF-8 bytes even with --binary. Keep the patch opaque.
      const patch = await gitBytes(repository, ['diff', '--binary', '--no-color', '--no-ext-diff', '--no-textconv', head, '--']);
      const untracked = (await git(repository, ['ls-files', '--others', '--exclude-standard', '-z'])).split('\0').filter(Boolean);
      signal?.throwIfAborted();
      await git(repository, ['-c', 'core.hooksPath=', 'worktree', 'add', '--detach', destination, head]);
      added = true;
      if (patch.length) {
        try {
          await writeFile(patchFile, patch);
          await git(destination, ['apply', '--binary', '--', patchFile]);
        } finally {
          await rm(patchFile, { force: true });
        }
      }
      for (const relative of untracked) await copyUntrackedFile(repository, destination, relative);
      // A project may point below the repository root, including an untracked directory.
      const forkPath = await ensureWorktreeDirectory(destination, path.resolve(destination, prefix));
      if (setup) {
        await runWorktreeScript('setup', setup, source, forkPath, path.dirname(this.root), signal);
        if (!await resolveWorktreePath(destination, prefix)) throw new Error('The worktree directory is unavailable after setup.');
      }
      signal?.throwIfAborted();
      // Keep the directory binding outside Git and the project index. Several
      // conversations may share it, so deleting a conversation must not remove it.
      const { registrationId } = await requireCheckoutRegistration(destination);
      await writeJsonFile(metadataFile, {
        prefix, registrationId, name: path.basename(source), createdAt: new Date().toISOString(),
        ...(settings.rootDirectory ? { directory: destination } : {}),
        ...(project ? { sourceProjectId: project.id, primaryRootId: workspaceProjectRoots(project)[0]?.id } : {}),
      } satisfies WorktreeMetadata);
      return { workspaceId: `worktree_${id}`, path: forkPath, publish, rollback };
    } catch (error) {
      try { await rollback(); } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], `Worktree creation failed; cleanup also failed at ${destination}.`);
      }
      throw error;
    }
  }
}

function archiveRef(id: string): string { return `refs/setsuna/worktree-archives/${id}`; }

function isRecordedCheckout(registration: CheckoutRegistration | undefined, metadata: WorktreeMetadata): boolean {
  const directory = metadata.checkout?.gitDirectory ?? metadata.snapshot?.gitDirectory;
  if (!registration || !matchesCheckout(registration, directory, metadata.registrationId)) return false;
  // A legacy record was written after Git created the checkout. A newer registration is a replacement.
  return Boolean(metadata.registrationId) || registration.registeredAtMs <= Date.parse(metadata.snapshot?.archivedAt ?? metadata.createdAt);
}

/** Older managed checkouts recorded only a path. Bind the existing registration on first use. */
async function completeLegacyBinding(file: string, observed: WorktreeMetadata, registrationId?: string, source?: WorkspaceProject) {
  if ((!registrationId || observed.registrationId) && (!source || observed.sourceProjectId)) return observed;
  return withFileStateUpdate(file, async () => {
    const current = await readJsonFile<WorktreeMetadata | null>(file, null);
    if (!current) return null;
    const updated = { ...current };
    if (registrationId && !current.registrationId && !current.snapshot) updated.registrationId = registrationId;
    if (source && !current.sourceProjectId) {
      const roots = workspaceProjectRoots(source);
      updated.sourceProjectId = source.id;
      updated.primaryRootId = roots.find((root) => root.id === 'primary')?.id ?? roots[0]?.id;
    }
    await writeJsonFile(file, updated);
    return updated;
  });
}

async function requireCleanWorktree({ view: { gitRoot }, gitDirectory, registrationId }: ProjectWorktree, checkIgnored: boolean): Promise<void> {
  if (!matchesCheckout(await checkoutRegistration(gitRoot), gitDirectory, registrationId)) throw new Error('The worktree changed. Refresh the list.');
  const gitState = await readdir(gitDirectory);
  if (gitState.includes('locked')) throw new Error('Unlock the worktree before removing it.');
  // A paused operation can have a clean index while its only autostash lives in this checkout's Git directory.
  const operationRefs = ['MERGE_AUTOSTASH', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'];
  const markers = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'sequencer', 'BISECT_START', ...operationRefs];
  if (markers.some((name) => gitState.includes(name))
    || (gitState.includes('reftable') && (await Promise.all(operationRefs.map((ref) => gitRefExists(gitRoot, ref)))).some(Boolean))) {
    throw new Error('Finish or abort the current Git operation before removing this worktree.');
  }
  const status = await git(gitRoot, ['status', '--porcelain', '-z', '--untracked-files=normal',
    ...(checkIgnored ? ['--ignored=matching'] : []),
  ]);
  if (status) throw new Error('The worktree contains local files or changes.');
  // Git status and worktree remove both trust these flags. HEAD cannot recover a hidden edit.
  const index = await git(gitRoot, ['ls-files', '-v', '-z']);
  for (const entry of index.split('\0')) {
    if (/^[a-z] /u.test(entry) || (entry.startsWith('S ') && await entryExists(path.join(gitRoot, entry.slice(2))))) {
      throw new Error('Clear assume-unchanged and skip-worktree flags on local files before removing this worktree.');
    }
  }
}

async function gitRefExists(gitRoot: string, ref: string): Promise<boolean> {
  // Reftable stores these refs in the per-worktree table instead of loose files.
  try { await git(gitRoot, ['show-ref', '--exists', ref]); return true; } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 2) return false;
    throw error;
  }
}

async function entryExists(file: string): Promise<boolean> {
  try { await lstat(file); return true; } catch (error) {
    if (isNodeErrorCode(error, 'ENOENT') || isNodeErrorCode(error, 'ENOTDIR')) return false;
    throw error;
  }
}

async function requireNoSubmodules(gitRoot: string): Promise<void> {
  const entries = await git(gitRoot, ['ls-files', '--stage', '-z']);
  if (entries.split('\0').some((entry) => entry.startsWith('160000 '))) {
    throw new Error('This operation does not support worktrees with submodules.');
  }
}

async function requireReachableWorktreeHead(gitRoot: string): Promise<void> {
  if ((await git(gitRoot, ['branch', '--show-current'])).trim()) return;
  const head = (await git(gitRoot, ['rev-parse', '--verify', 'HEAD'])).trim();
  const refs = await git(gitRoot, ['for-each-ref', `--contains=${head}`, '--count=1', '--format=%(refname)', 'refs/heads', 'refs/tags']);
  if (!refs.trim()) throw new Error('Save the worktree’s detached HEAD to a branch or tag before removing it.');
}

async function copyUntrackedFile(source: string, destination: string, relative: string): Promise<void> {
  const from = path.resolve(source, relative);
  const to = path.resolve(destination, relative);
  relativeWithin(source, from);
  relativeWithin(destination, to);
  relativeWithin(source, await realpath(path.dirname(from)));
  const metadata = await lstat(from);
  if (!metadata.isFile() && !metadata.isSymbolicLink()) throw new Error(`Cannot copy untracked entry: ${relative}`);
  await ensureWorktreeDirectory(destination, path.dirname(to));
  if (metadata.isSymbolicLink()) await symlink(await readlink(from), to);
  else await copyFile(from, to);
}

async function ensureWorktreeDirectory(root: string, directory: string): Promise<string> {
  relativeWithin(root, directory);
  // Check the nearest existing ancestor before mkdir, including Windows junctions.
  let ancestor = directory;
  for (;;) {
    const resolved = await realpath(ancestor).catch((error: unknown) => {
      if (!isNodeErrorCode(error, 'ENOENT')) throw error;
    });
    if (resolved) {
      relativeWithin(root, resolved);
      break;
    }
    ancestor = path.dirname(ancestor);
  }
  await mkdir(directory, { recursive: true });
  const resolved = await realpath(directory);
  relativeWithin(root, resolved);
  return resolved;
}
