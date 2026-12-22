import { canFollowWorkspaceConversationDefaults, normalizeWorkspaceConversationDefaults } from '@setsuna-desktop/contracts';
import {
  MAX_WORKSPACE_IMAGE_BYTES,
  isIgnoredWorkspaceEntryName,
  normalizeWorkspaceProjectName,
  normalizeWorkspaceProjectIcon,
  normalizeWorkspaceSearchExtensions,
  workspaceProjectForRoot,
  workspaceProjectRoots,
  workspaceTargetProjectId,
  workspaceTargetRootId,
  type WorkspaceProjectTarget,
  parseTemporaryWorkspaceProjectId,
  TEMPORARY_WORKSPACE_PROJECT_ID,
  temporaryWorkspaceProjectId,
  workspaceProjectNameKey,
  type AddWorkspaceProjectInput,
  type UpdateWorkspaceProjectInput,
  type WorkspaceEntry,
  type WorkspaceEntryCreateInput,
  type WorkspaceEntryRenameInput,
  type WorkspaceEntryMoveInput,
  type WorkspaceEntryList,
  type WorkspaceEntrySearchResponse,
  type WorkspaceEntrySearchOptions,
  type WorkspaceFileRead,
  type WorkspaceFileChange,
  type WorkspaceFileChangeAction,
  type WorkspaceFileWrite,
  type WorkspaceProject,
  type WorkspaceProjectList,
  type WorkspaceSearchResponse,
  type WorkspaceStatus,
} from '@setsuna-desktop/contracts';
import { createHash, randomUUID } from 'node:crypto';
import {
  lstat,
  mkdir,
  opendir,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  unlink,
  writeFile as writeFileFs,
} from 'node:fs/promises';
import path from 'node:path';
import type { Clock } from '../../ports/clock.js';
import type {
  TemporaryWorkspaceInput,
  WorkspaceFileMetadata,
  WorkspaceImageRead,
  WorkspaceFileReadOptions,
  WorkspaceProjectSearchOptions,
  WorkspaceProjectStore,
} from '../../ports/workspace-project-store.js';
import type { WorkspaceSearchEngine } from '../../ports/workspace-search-engine.js';
import type { WorkspaceFork } from '../../ports/workspace-fork.js';
import { assertSafeRuntimeId } from '../../security/runtime-id.js';
import { detectSafeImageMimeType } from '../../utils/safe-image.js';
import { JavaScriptWorkspaceSearchEngine } from '../search/javascript-workspace-search-engine.js';
import { isPathWithin } from '../search/workspace-search-policy.js';
import { withFileStateUpdate } from '../store/file-state-coordinator.js';
import { readJsonFile, writeJsonFile } from '../store/json-file.js';
import { createDesignWorkspaceEntryRelocation } from './design-workspace-resource-root.js';
import type { DesignConversationRelocation } from './design-conversation-relocation.js';
import { createWorkspaceEntry, deleteWorkspaceEntry, moveWorkspaceEntry, renameWorkspaceEntry } from './workspace-entry-mutations.js';
import { applyWorkspaceFileChanges, saveEditedWorkspaceFile } from './workspace-file-changes.js';
import { recordFileWriter, withWorkspaceFiles } from './workspace-file-coordinator.js';
import { canonicalFilesystemPath } from '../../security/workspace-path-policy.js';
import { readWorkspaceFilePreview } from './workspace-file-preview-reader.js';
import { walkWorkspaceFiles } from './workspace-file-walk.js';

import { assertProjectRootsAvailable, findGitRoot, isWorkspaceDirectoryUnavailable, normalizeProjectPath,
  normalizeProjectRoots, projectWithRoots, WorkspaceDirectoryUnavailableError } from './workspace-project-roots.js';

const MAX_LIST_ENTRIES = 200;
export { MAX_WORKSPACE_IMAGE_BYTES } from '@setsuna-desktop/contracts';
const MAX_ENTRY_SEARCH_RESULTS = 80;
const MAX_ENTRY_SEARCH_SCAN = 12000;
const MAX_SEARCH_RESULTS = 100;
const TEMPORARY_WORKSPACE_DATE = /^\d{4}-\d{2}-\d{2}$/u;

type ProjectIndex = {
  version: 1;
  projects: WorkspaceProject[];
};

type FileWorkspaceProjectStoreOptions = {
  relocateDesignChats?: DesignConversationRelocation;
  worktrees?: Pick<WorkspaceFork, 'getWorkspace'>;
  searchEngine?: WorkspaceSearchEngine;
  temporaryWorkspacePath?: string;
};

export class FileWorkspaceProjectStore implements WorkspaceProjectStore {
  private readonly indexPath: string;
  private readonly searchEngine: WorkspaceSearchEngine;
  private readonly temporaryWorkspacePath: string;
  private readonly temporaryWorkspaceDates = new Map<string, string>();

  constructor(
    private readonly dataDir: string,
    private readonly clock: Clock,
    private readonly options: FileWorkspaceProjectStoreOptions = {},
  ) {
    this.indexPath = path.join(dataDir, 'projects.json');
    this.searchEngine = options.searchEngine ?? new JavaScriptWorkspaceSearchEngine();
    this.temporaryWorkspacePath = path.resolve(options.temporaryWorkspacePath ?? path.join(dataDir, 'temporary-workspace'));
  }

  async listProjects(options: { includeArchived?: boolean } = {}): Promise<WorkspaceProjectList> {
    const index = await this.readIndex();
    return {
      projects: index.projects
        .filter((project) => options.includeArchived || !project.archivedAt)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    };
  }

  async listUnavailableProjectRootIds(projectId: string): Promise<string[]> {
    const project = (await this.readIndex()).projects.find(({ id }) => id === projectId);
    const results = await Promise.all(workspaceProjectRoots(project).map(async ({ id, path }) => {
      try {
        const directory = await opendir(path);
        await directory.close();
      } catch (error) {
        if (!isWorkspaceDirectoryUnavailable(error)) throw error;
        return id;
      }
    }));
    return results.filter((id) => id !== undefined);
  }

  async addProject(input: AddWorkspaceProjectInput): Promise<WorkspaceProject> {
    const requestedIcon = normalizeWorkspaceProjectIcon(input.icon);
    const requestedRoots = input.roots === undefined ? undefined : await normalizeProjectRoots(input.roots);
    const projectPath = requestedRoots ? requestedRoots[0]?.path : input.path === undefined ? undefined : await normalizeProjectPath(input.path);
    if (projectPath) await assertProjectDirectory(projectPath);
    const requestedName = input.name === undefined
      ? projectPath ? path.basename(projectPath) || projectPath : undefined
      : input.name;
    const fallbackName = normalizeWorkspaceProjectName(requestedName);
    return withFileStateUpdate(this.indexPath, async () => {
      const now = this.clock.now().toISOString();
      const index = await this.readIndex();
      const existingByPath = projectPath
        ? index.projects.find((project) => project.path === projectPath)
        : undefined;
      const projectName = input.name === undefined && existingByPath
        ? existingByPath.name
        : fallbackName;
      const existingByName = index.projects.find((project) => (
        workspaceProjectNameKey(project.name) === workspaceProjectNameKey(projectName)
      ));
      if (existingByName && existingByName.id !== existingByPath?.id) {
        if (existingByPath) throw new Error(`A project named "${projectName}" already exists.`);
        // A restored placeholder is completed when the user adds its matching folder.
        if (!projectPath || existingByName.path) {
          throw new Error(`A project named "${projectName}" already exists.`);
        }
      }
      const existing = existingByPath ?? (existingByName?.path ? undefined : existingByName);
      const icon = input.icon === undefined ? existing?.icon : requestedIcon;
      let project: WorkspaceProject = {
        id: existing?.id ?? `project_${randomUUID().replaceAll('-', '').slice(0, 20)}`,
        name: projectName,
        ...(icon ? { icon } : {}),
        conversationDefaults: input.conversationDefaults === undefined ? existing?.conversationDefaults : normalizeWorkspaceConversationDefaults(input.conversationDefaults),
        ...(projectPath ? { path: projectPath, gitRoot: requestedRoots ? requestedRoots[0]?.gitRoot : await findGitRoot(projectPath) } : {}),
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      if (requestedRoots) project = projectWithRoots(project, requestedRoots);
      else if (existing?.roots?.length) project = projectWithRoots(project, existing.roots);
      if (input.conversationDefaults !== undefined && project.conversationDefaults?.sourceProjectId !== undefined
        && !canFollowWorkspaceConversationDefaults(project.id, project.conversationDefaults.sourceProjectId, index.projects)) {
        throw new Error('Conversation defaults source is unavailable or creates a cycle.');
      }
      assertProjectRootsAvailable(project, index.projects);
      await this.writeIndex({
        version: 1,
        projects: [project, ...index.projects.filter((item) => (
          item.id !== project.id && (!project.path || item.path !== project.path)
        ))],
      });
      return project;
    });
  }

  async updateProject(projectId: string, input: UpdateWorkspaceProjectInput): Promise<WorkspaceProject> {
    const requestedIcon = normalizeWorkspaceProjectIcon(input.icon);
    const projectPath = input.path === undefined
      ? undefined
      : input.path === null
        ? null
        : await normalizeProjectPath(input.path);
    if (projectPath) await assertProjectDirectory(projectPath);
    return withFileStateUpdate(this.indexPath, async () => {
      const index = await this.readIndex();
      const existing = index.projects.find((project) => project.id === projectId);
      if (!existing) throw new Error(`Project not found: ${projectId}`);
      const name = input.name === undefined
        ? existing.name
        : normalizeWorkspaceProjectName(input.name);
      const roots = input.roots === undefined ? undefined : await normalizeProjectRoots(input.roots, existing);
      const nextPath = roots ? roots[0]?.path : projectPath === undefined ? existing.path : projectPath ?? undefined;
      const nameKey = workspaceProjectNameKey(name);
      if (index.projects.some((project) => (
        project.id !== projectId && workspaceProjectNameKey(project.name) === nameKey
      ))) {
        throw new Error(`A project named "${name}" already exists.`);
      }
      let updated: WorkspaceProject = {
        ...existing,
        name,
        ...(nextPath ? { path: nextPath, gitRoot: roots ? roots[0]?.gitRoot
          : projectPath === undefined ? existing.gitRoot : await findGitRoot(nextPath) } : {}),
        updatedAt: this.clock.now().toISOString(),
      };
      if (input.conversationDefaults !== undefined) {
        updated.conversationDefaults = normalizeWorkspaceConversationDefaults(input.conversationDefaults);
        if (updated.conversationDefaults?.sourceProjectId !== undefined
          && !canFollowWorkspaceConversationDefaults(projectId, updated.conversationDefaults.sourceProjectId, index.projects)) {
          throw new Error('Conversation defaults source is unavailable or creates a cycle.');
        }
      }
      if (input.icon !== undefined) {
        if (requestedIcon) updated.icon = requestedIcon;
        else delete updated.icon;
      }
      if (roots) updated = projectWithRoots(updated, roots);
      else if (existing.roots && projectPath !== undefined) {
        const previous = workspaceProjectRoots(existing);
        updated = projectWithRoots(updated, nextPath
          ? [{ id: previous[0]?.id ?? 'primary', path: nextPath, gitRoot: updated.gitRoot }, ...previous.slice(1).filter((root) => root.path !== nextPath)]
          : []);
      }
      if (!nextPath) {
        delete updated.path;
        delete updated.gitRoot;
      }
      assertProjectRootsAvailable(updated, index.projects);
      await this.writeIndex({
        version: 1,
        projects: index.projects.map((project) => project.id === projectId ? updated : project),
      });
      return updated;
    });
  }

  async archiveProject(projectId: string): Promise<void> {
    await withFileStateUpdate(this.indexPath, async () => {
      const index = await this.readIndex();
      const now = this.clock.now().toISOString();
      await this.writeIndex({
        version: 1,
        projects: index.projects.map((project) => project.id === projectId
          ? { ...project, archivedAt: now, updatedAt: now }
          : project),
      });
    });
  }

  async restoreProject(projectId: string): Promise<WorkspaceProject | null> {
    return withFileStateUpdate(this.indexPath, async () => {
      const index = await this.readIndex();
      const existing = index.projects.find((project) => project.id === projectId);
      if (!existing) return null;
      if (!existing.archivedAt) return existing;
      // Restoring navigation must also work when a linked directory is offline.
      const restored = { ...existing, updatedAt: this.clock.now().toISOString() };
      delete restored.archivedAt;
      await this.writeIndex({
        version: 1,
        projects: index.projects.map((project) => project.id === projectId ? restored : project),
      });
      return restored;
    });
  }

  async removeProject(projectId: string): Promise<void> {
    await withFileStateUpdate(this.indexPath, async () => {
      const index = await this.readIndex();
      await this.writeIndex({
        version: 1,
        projects: index.projects.filter((project) => project.id !== projectId),
      });
    });
  }

  async ensureTemporaryWorkspace(input: TemporaryWorkspaceInput): Promise<WorkspaceProject> {
    const threadId = assertSafeRuntimeId(input.threadId, 'Thread id');
    const cachedDate = this.temporaryWorkspaceDates.get(threadId);
    if (cachedDate) return this.threadTemporaryWorkspace(cachedDate, threadId);

    const requestedDate = localDateSegment(input.createdAt, this.clock.now());
    const existingDate = await this.findTemporaryWorkspaceDate(threadId, requestedDate);
    const date = existingDate ?? requestedDate;
    this.temporaryWorkspaceDates.set(threadId, date);
    return this.threadTemporaryWorkspace(date, threadId);
  }

  async removeTemporaryWorkspace(input: TemporaryWorkspaceInput): Promise<void> {
    const threadId = assertSafeRuntimeId(input.threadId, 'Thread id');
    try {
      const rootStat = await lstatIfExists(this.temporaryWorkspacePath);
      if (!rootStat) return;
      // The root is a configured trust boundary. Following a junction here would make an external
      // directory look self-contained after realpath and could turn scoped cleanup into data loss.
      if (rootStat.isSymbolicLink()) {
        throw new Error('Temporary workspace root must not be a symbolic link or junction.');
      }
      if (!rootStat.isDirectory()) throw new Error('Temporary workspace root is not a directory.');
      const temporaryWorkspaceRoot = await realpath(this.temporaryWorkspacePath);
      const requestedDate = localDateSegment(input.createdAt, this.clock.now());
      const cachedDate = this.temporaryWorkspaceDates.get(threadId);
      const date = cachedDate ?? await this.findTemporaryWorkspaceDate(threadId, requestedDate);
      if (!date || !TEMPORARY_WORKSPACE_DATE.test(date)) return;

      const dateDirectory = path.resolve(this.temporaryWorkspacePath, date);
      assertPathWithin(this.temporaryWorkspacePath, dateDirectory);
      const dateStat = await lstatIfExists(dateDirectory);
      if (!dateStat) return;
      if (dateStat.isSymbolicLink()) {
        throw new Error('Temporary workspace date directory must not be a symbolic link or junction.');
      }
      if (!dateStat.isDirectory()) throw new Error('Temporary workspace date path is not a directory.');
      const canonicalDateDirectory = await realpath(dateDirectory);
      const expectedCanonicalDateDirectory = path.resolve(temporaryWorkspaceRoot, date);
      if (!sameResolvedPath(canonicalDateDirectory, expectedCanonicalDateDirectory)) {
        throw new Error('Temporary workspace date directory does not match its canonical path.');
      }

      const target = path.resolve(dateDirectory, threadId);
      assertPathWithin(this.temporaryWorkspacePath, target);
      const targetStat = await lstatIfExists(target);
      if (!targetStat) return;
      // A scoped workspace may have been replaced by a symlink/junction. Remove only that link;
      // recursive deletion must never follow it into a location outside the runtime data root.
      if (targetStat.isSymbolicLink()) {
        await unlink(target);
        return;
      }
      if (!targetStat.isDirectory()) throw new Error('Temporary workspace path is not a directory.');

      const workspacePath = await realpath(target);
      assertPathWithin(canonicalDateDirectory, workspacePath);
      const currentRootStat = await lstat(this.temporaryWorkspacePath);
      if (currentRootStat.isSymbolicLink() || !currentRootStat.isDirectory()) {
        throw new Error('Temporary workspace root changed during cleanup.');
      }
      const currentDateStat = await lstat(dateDirectory);
      if (currentDateStat.isSymbolicLink() || !currentDateStat.isDirectory()) {
        throw new Error('Temporary workspace date directory changed during cleanup.');
      }
      if (!sameResolvedPath(await realpath(dateDirectory), canonicalDateDirectory)) {
        throw new Error('Temporary workspace date directory changed during cleanup.');
      }
      await rm(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    } finally {
      this.temporaryWorkspaceDates.delete(threadId);
    }
  }

  async getStatus(projectId?: WorkspaceProjectTarget, sourceProjectId?: string): Promise<WorkspaceStatus> {
    const original = await this.findProject(projectId === undefined ? undefined : workspaceTargetProjectId(projectId), sourceProjectId);
    const project = original && workspaceProjectForRoot(original, projectId === undefined ? undefined : workspaceTargetRootId(projectId));
    if (!project) return { exists: false, readable: false };
    if (!project.path) return { project, exists: false, readable: false };
    try {
      const projectStat = await stat(project.path);
      const fileCount = projectStat.isDirectory() ? await countEntries(project.path) : 0;
      return {
        project,
        exists: true,
        readable: projectStat.isDirectory(),
        fileCount,
        gitRoot: await findGitRoot(project.path),
      };
    } catch {
      return { project, exists: false, readable: false };
    }
  }

  async listEntries(projectId: WorkspaceProjectTarget, relativePath = '.'): Promise<WorkspaceEntryList> {
    const project = await this.requireProject(projectId);
    const target = await safeResolve(project.path, relativePath);
    const targetStat = await stat(target);
    if (!targetStat.isDirectory()) throw new Error('Path is not a directory.');
    const entries = await readdir(target, { withFileTypes: true });
    const visible = entries
      .filter((entry) => !isIgnoredWorkspaceEntryName(entry.name) && !entry.isSymbolicLink())
      .slice(0, MAX_LIST_ENTRIES);
    const mapped = await Promise.all(
      visible.map(async (entry): Promise<WorkspaceEntry> => {
        const absolutePath = path.join(target, entry.name);
        const entryStat = await stat(absolutePath);
        const relative = toProjectRelative(project.path, absolutePath);
        return {
          name: entry.name,
          path: relative,
          type: entry.isDirectory() ? 'directory' : 'file',
          size: entry.isFile() ? entryStat.size : undefined,
          modifiedAt: entryStat.mtime.toISOString(),
        };
      }),
    );
    return {
      basePath: normalizeRelativePath(relativePath),
      entries: mapped.sort((a, b) => `${a.type === 'file' ? 1 : 0}:${a.name}`.localeCompare(`${b.type === 'file' ? 1 : 0}:${b.name}`)),
    };
  }

  async applyFileChanges(projectId: WorkspaceProjectTarget, changes: WorkspaceFileChange[], action: WorkspaceFileChangeAction, persist?: () => Promise<void>): Promise<void> {
    const project = await this.requireProject(projectId);
    await applyWorkspaceFileChanges(project.path, changes, action, persist);
  }

  async searchEntries(projectId: WorkspaceProjectTarget, query = '', parent?: string | null, options: WorkspaceEntrySearchOptions = {}): Promise<WorkspaceEntrySearchResponse> {
    const project = await this.requireProject(projectId);
    const search = normalizeEntrySearchText(query);
    const suffixes = normalizeWorkspaceSearchExtensions(options.fileExtensions).map((extension) => `.${extension}`);
    const parentScoped = parent !== undefined && parent !== null;
    const emptyResult: WorkspaceEntrySearchResponse = {
      entries: [], query: search, scanned: 0, truncated: false, workspaceRoot: project.path,
    };
    let startDirectory: string;
    try {
      startDirectory = parentScoped ? await safeResolve(project.path, parent || '.') : project.path;
      const startStat = await stat(startDirectory);
      if (!startStat.isDirectory()) {
        if (parentScoped && startDirectory !== project.path) return emptyResult;
        throw new Error('Path is not a directory.');
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (!parentScoped || (code !== 'ENOENT' && code !== 'ENOTDIR')) throw error;
      // Markdown references and stale file-picker paths may name missing parents.
      // An absent search scope is empty; an unavailable workspace is still an error.
      await assertProjectDirectory(project.path);
      return emptyResult;
    }

    const entries: WorkspaceEntrySearchResponse['entries'] = [];
    const stack = [startDirectory];
    const maxResults = parentScoped && !search ? Number.POSITIVE_INFINITY : MAX_ENTRY_SEARCH_RESULTS;
    let stackIndex = 0;
    let scanned = 0;
    let truncated = false;

    traversal: while (stackIndex < stack.length) {
      const current = stack[stackIndex];
      stackIndex += 1;
      const directoryEntries = await sortedDirectoryEntries(current);

      for (const entry of directoryEntries) {
        if (isIgnoredWorkspaceEntryName(entry.name) || entry.isSymbolicLink()) continue;
        if (scanned >= MAX_ENTRY_SEARCH_SCAN) {
          truncated = true;
          break traversal;
        }

        const absolutePath = path.join(current, entry.name);
        const relativePath = toProjectRelative(project.path, absolutePath);
        scanned += 1;

        if (entry.isDirectory()) {
          if (!parentScoped) stack.push(absolutePath);
        } else if (!entry.isFile()) {
          continue;
        }

        if ((options.filesOnly || suffixes.length) && !entry.isFile()) continue;
        const name = entry.name.toLowerCase();
        if (suffixes.length && !suffixes.some((suffix) => name.endsWith(suffix))) continue;
        if (search && !`${relativePath.toLowerCase()} ${name}`.includes(search)) continue;
        if (entries.length >= maxResults) {
          truncated = true;
          break traversal;
        }

        entries.push({
          kind: entry.isDirectory() ? 'directory' : 'file',
          name: entry.name,
          parent: parentForRelativePath(relativePath),
          path: relativePath,
        });
      }
    }

    return {
      entries,
      query: search,
      scanned,
      truncated,
      workspaceRoot: project.path,
    };
  }

  async inspectFile(projectId: WorkspaceProjectTarget, relativePath: string): Promise<WorkspaceFileMetadata> {
    const project = await this.requireProject(projectId);
    const target = await safeResolve(project.path, relativePath);
    const targetStat = await stat(target);
    if (!targetStat.isFile()) throw new Error('Path is not a file.');
    return {
      ...workspaceFileIdentity(projectId),
      path: toProjectRelative(project.path, target),
      size: targetStat.size,
      modifiedAt: targetStat.mtime.toISOString(),
    };
  }

  async readFile(
    projectId: WorkspaceProjectTarget,
    relativePath: string,
    options: WorkspaceFileReadOptions = {},
  ): Promise<WorkspaceFileRead> {
    const project = await this.requireProject(projectId);
    const target = workspaceFileTarget(project.path, relativePath);
    return withWorkspaceFiles([target], async () => {
      if (workspaceFileTarget(project.path, relativePath) !== target) throw new Error('File location changed.');
      const filePath = toProjectRelative(project.path, target);
      const preview = await readWorkspaceFilePreview(target, filePath, options.maxTextBytes);
      return { ...workspaceFileIdentity(projectId), path: filePath, ...preview };
    });
  }

  async readImage(projectId: WorkspaceProjectTarget, relativePath: string): Promise<WorkspaceImageRead> {
    const project = await this.requireProject(projectId);
    const target = await safeResolve(project.path, relativePath);
    const targetStat = await stat(target);
    if (!targetStat.isFile()) throw new Error('Path is not a file.');
    if (!targetStat.size) throw new Error('Image file is empty.');
    if (targetStat.size > MAX_WORKSPACE_IMAGE_BYTES) {
      throw new Error(`Image exceeds the ${MAX_WORKSPACE_IMAGE_BYTES} byte workspace limit.`);
    }
    const buffer = await readFile(target);
    const mimeType = detectSafeImageMimeType(buffer);
    if (!mimeType) throw new Error('Unsupported image format. Use PNG, JPEG, GIF, or WebP.');
    return {
      ...workspaceFileIdentity(projectId),
      path: toProjectRelative(project.path, target),
      mimeType,
      size: buffer.byteLength,
      modifiedAt: targetStat.mtime.toISOString(),
      base64: buffer.toString('base64'),
    };
  }

  async writeFile(projectId: WorkspaceProjectTarget, relativePath: string, content: string, expectedRevision?: string): Promise<WorkspaceFileWrite> {
    return this.writeWorkspaceFile(projectId, relativePath, content, expectedRevision);
  }

  async createEntry(projectId: WorkspaceProjectTarget, input: WorkspaceEntryCreateInput,
    initial?: { content: Uint8Array; expectedRoot: string; signal: AbortSignal }): Promise<WorkspaceEntry> {
    const project = await this.requireProject(projectId);
    if (initial && !sameResolvedPath(await realpath(project.path), initial.expectedRoot)) throw new Error('Workspace changed during export.');
    return createWorkspaceEntry(project.path, input, initial);
  }

  async resolveWorkspaceRoot(projectId: WorkspaceProjectTarget): Promise<string> {
    const project = await this.requireProject(projectId);
    try {
      return await realpath(project.path);
    } catch (error) {
      if (isWorkspaceDirectoryUnavailable(error)) throw new WorkspaceDirectoryUnavailableError(error);
      throw error;
    }
  }

  async listBoundWorkspaceRoots() {
    const { projects } = await this.readIndex();
    const all = new Set<string>();
    const active = new Set<string>();
    for (const project of projects) {
      for (const root of workspaceProjectRoots(project)) {
        all.add(root.path);
        if (!project.archivedAt) active.add(root.path);
      }
    }
    return { all: [...all], active };
  }

  private async entryMutationContext(target: WorkspaceProjectTarget) {
    const [root, bindings] = await Promise.all([this.resolveWorkspaceRoot(target), this.listBoundWorkspaceRoots()]);
    const actingProjectId = workspaceTargetProjectId(target);
    const ownerRoots = new Map<string, readonly string[]>();
    const relocate = createDesignWorkspaceEntryRelocation(this.dataDir, this.options.relocateDesignChats, async (ownerId, destinationFile) => {
      if (ownerId === actingProjectId) return ownerId;
      let roots = ownerRoots.get(ownerId);
      if (!roots) {
        roots = workspaceProjectRoots(await this.findProject(ownerId)).map((directory) => directory.path);
        ownerRoots.set(ownerId, roots);
      }
      return roots.some((directory) => isPathWithin(directory, destinationFile)) ? ownerId : actingProjectId;
    });
    return { root, boundRoots: bindings.all, relocate };
  }

  async renameEntry(projectId: WorkspaceProjectTarget, relativePath: string, input: WorkspaceEntryRenameInput): Promise<WorkspaceEntry> {
    const context = await this.entryMutationContext(projectId);
    return renameWorkspaceEntry(context.root, relativePath, input, context);
  }

  async deleteEntry(projectId: WorkspaceProjectTarget, relativePath: string): Promise<void> {
    const context = await this.entryMutationContext(projectId);
    return deleteWorkspaceEntry(context.root, relativePath, context);
  }

  async moveEntry(projectId: WorkspaceProjectTarget, relativePath: string, input: WorkspaceEntryMoveInput): Promise<WorkspaceEntry> {
    const context = await this.entryMutationContext(projectId);
    return moveWorkspaceEntry(context.root, relativePath, input, context);
  }

  async writeBinaryFile(projectId: WorkspaceProjectTarget, relativePath: string, content: Uint8Array): Promise<WorkspaceFileWrite> {
    return this.writeWorkspaceFile(projectId, relativePath, content);
  }

  async deleteFile(projectId: WorkspaceProjectTarget, relativePath: string): Promise<void> {
    const project = await this.requireProject(projectId);
    const target = await safeResolve(project.path, relativePath);
    await withWorkspaceFiles([target], async () => {
      if (await safeResolve(project.path, relativePath) !== target) throw new Error('File location changed.');
      const targetStat = await stat(target);
      if (!targetStat.isFile()) throw new Error('Path is not a file.');
      await rm(target, { force: true });
      recordFileWriter(target, null);
    });
  }

  private async writeWorkspaceFile(
    projectId: WorkspaceProjectTarget,
    relativePath: string,
    content: string | Uint8Array,
    expectedRevision?: string,
  ): Promise<WorkspaceFileWrite> {
    const project = await this.requireProject(projectId);
    const target = workspaceFileTarget(project.path, relativePath);
    return withWorkspaceFiles([target], async () => {
      if (workspaceFileTarget(project.path, relativePath) !== target) throw new Error('File location changed.');
      const revision = workspaceFileRevision(content);
      let created = false;
      if (typeof content === 'string' && expectedRevision !== undefined) {
        await saveEditedWorkspaceFile(project.path, target, content, expectedRevision);
      } else {
        created = !(await stat(target).then((value) => value.isFile()).catch(() => false));
        await mkdir(path.dirname(target), { recursive: true });
        await writeFileFs(target, content);
        recordFileWriter(target, revision);
      }
      const targetStat = await stat(target);
      return {
        ...workspaceFileIdentity(projectId),
        path: toProjectRelative(project.path, target),
        size: targetStat.size,
        modifiedAt: targetStat.mtime.toISOString(),
        revision,
        created,
      };
    });
  }

  async search(
    projectId: WorkspaceProjectTarget,
    query: string,
    options: WorkspaceProjectSearchOptions = {},
  ): Promise<WorkspaceSearchResponse> {
    const project = await this.requireProject(projectId);
    const needle = query.trim();
    if (!needle) return { query, results: [], truncated: false };
    const response = await this.searchEngine.search({
      root: project.path,
      supersedeKey: options.supersedeKey,
      query: needle,
      regex: false,
      caseSensitive: false,
      contextLines: 0,
      maxResults: MAX_SEARCH_RESULTS,
      signal: options.signal,
      fileExtensions: options.fileExtensions,
    });
    return {
      query,
      results: response.matches.map((match) => ({
        path: match.path,
        line: match.lineNumber,
        preview: match.line.trim().slice(0, 240),
      })),
      truncated: response.truncated,
    };
  }

  private async findProject(projectId?: string, sourceProjectId?: string): Promise<WorkspaceProject | undefined> {
    if (!projectId || projectId === TEMPORARY_WORKSPACE_PROJECT_ID) return this.legacyTemporaryWorkspace();
    const sourceHint = sourceProjectId ? (await this.readIndex()).projects.find((item) => item.id === sourceProjectId) : undefined;
    const worktree = await this.options.worktrees?.getWorkspace(projectId, sourceHint);
    if (worktree) {
      const { sourceProjectId, ...workspace } = worktree;
      const source = sourceHint?.id === sourceProjectId ? sourceHint
        : sourceProjectId ? (await this.readIndex()).projects.find((item) => item.id === sourceProjectId) : undefined;
      // Only the original primary repository is isolated. Other bindings remain live,
      // including additions/removals made after this worktree conversation was created.
      const primary = workspaceProjectRoots(workspace)[0];
      return source && primary ? {
        ...workspace, updatedAt: source.updatedAt,
        roots: [primary, ...workspaceProjectRoots(source).filter((root) => root.id !== primary.id)],
      } : workspace;
    }
    const temporaryReference = parseTemporaryWorkspaceProjectId(projectId);
    if (temporaryReference) {
      const threadId = assertSafeRuntimeId(temporaryReference.threadId, 'Thread id');
      const workspaceDirectory = path.join(this.temporaryWorkspacePath, temporaryReference.date, threadId);
      // Scoped ids are references, not authority to create a conversation workspace.
      // Only ensureTemporaryWorkspace may materialize one and bind its creation date.
      if (!(await directoryExists(workspaceDirectory))) return undefined;
      return this.threadTemporaryWorkspace(temporaryReference.date, threadId);
    }
    const index = await this.readIndex();
    return index.projects.find((project) => project.id === projectId);
  }

  private async legacyTemporaryWorkspace(): Promise<WorkspaceProject> {
    return this.temporaryWorkspaceProject(TEMPORARY_WORKSPACE_PROJECT_ID, this.temporaryWorkspacePath);
  }

  private async threadTemporaryWorkspace(date: string, threadId: string): Promise<WorkspaceProject> {
    if (!TEMPORARY_WORKSPACE_DATE.test(date)) throw new Error('Temporary workspace date is invalid.');
    const projectId = temporaryWorkspaceProjectId({ date, threadId });
    return this.temporaryWorkspaceProject(projectId, path.join(this.temporaryWorkspacePath, date, threadId));
  }

  private async temporaryWorkspaceProject(projectId: string, workspaceDirectory: string): Promise<WorkspaceProject> {
    await mkdir(workspaceDirectory, { recursive: true });
    const temporaryWorkspaceRoot = await realpath(this.temporaryWorkspacePath);
    const workspacePath = await realpath(workspaceDirectory);
    assertPathWithin(temporaryWorkspaceRoot, workspacePath);
    const workspaceStat = await stat(workspacePath);
    return {
      id: projectId,
      name: '临时目录',
      path: workspacePath,
      gitRoot: await findGitRoot(workspacePath),
      createdAt: workspaceStat.birthtime.toISOString(),
      updatedAt: workspaceStat.mtime.toISOString(),
    };
  }

  private async findTemporaryWorkspaceDate(threadId: string, requestedDate: string): Promise<string | null> {
    await mkdir(this.temporaryWorkspacePath, { recursive: true });
    if (await directoryExists(path.join(this.temporaryWorkspacePath, requestedDate, threadId))) return requestedDate;
    const entries = await readdir(this.temporaryWorkspacePath, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || !TEMPORARY_WORKSPACE_DATE.test(entry.name) || entry.name === requestedDate) continue;
      if (await directoryExists(path.join(this.temporaryWorkspacePath, entry.name, threadId))) return entry.name;
    }
    return null;
  }

  private async requireProject(projectId: WorkspaceProjectTarget): Promise<WorkspaceProject & { path: string }> {
    const original = await this.findProject(workspaceTargetProjectId(projectId));
    const project = original && workspaceProjectForRoot(original, workspaceTargetRootId(projectId));
    if (!project) throw new Error(`Project not found: ${projectId}`);
    if (!project.path) throw new Error(`Project directory is not associated: ${projectId}`);
    return project as WorkspaceProject & { path: string };
  }

  private async readIndex(): Promise<ProjectIndex> {
    return readJsonFile<ProjectIndex>(this.indexPath, { version: 1, projects: [] });
  }

  private async writeIndex(index: ProjectIndex): Promise<void> {
    await writeJsonFile(this.indexPath, index);
  }
}

function workspaceFileRevision(content: string | Uint8Array): string {
  return createHash('sha256').update(content).digest('hex');
}

async function assertProjectDirectory(projectPath: string): Promise<void> {
  const projectStat = await stat(projectPath);
  if (!projectStat.isDirectory()) throw new Error('Project path must be a directory.');
}

function localDateSegment(createdAt: string | undefined, fallback: Date): string {
  const parsed = createdAt ? new Date(createdAt) : fallback;
  const date = Number.isNaN(parsed.getTime()) ? fallback : parsed;
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

async function directoryExists(directory: string): Promise<boolean> {
  return stat(directory).then((value) => value.isDirectory()).catch(() => false);
}

async function lstatIfExists(target: string) {
  try {
    return await lstat(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function assertPathWithin(root: string, target: string): void {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('Temporary workspace escapes its storage root.');
  }
}

function sameResolvedPath(left: string, right: string): boolean {
  return path.relative(path.resolve(left), path.resolve(right)) === '';
}

async function safeResolve(projectRoot: string, relativePath: string): Promise<string> {
  const candidate = path.resolve(projectRoot, normalizeRelativePath(relativePath));
  // Validate before realpath too, so a missing escaped path is never treated as
  // an ordinary empty search result. The second check still rejects symlink escapes.
  if (!isPathWithin(projectRoot, candidate)) {
    throw new Error('Path escapes the project workspace.');
  }
  const target = await realpath(candidate);
  if (!isPathWithin(projectRoot, target)) {
    throw new Error('Path escapes the project workspace.');
  }
  return target;
}

function workspaceFileTarget(projectRoot: string, relativePath: string): string {
  const candidate = path.resolve(projectRoot, normalizeRelativePath(relativePath));
  if (!isPathWithin(projectRoot, candidate)) throw new Error('Path escapes the project workspace.');
  const target = canonicalFilesystemPath(candidate);
  if (!isPathWithin(projectRoot, target)) throw new Error('Path escapes the project workspace.');
  return target;
}

function normalizeRelativePath(relativePath: string): string {
  return relativePath.replace(/^\/+/, '') || '.';
}

function toProjectRelative(projectRoot: string, absolutePath: string): string {
  return (path.relative(projectRoot, absolutePath) || '.').split(path.sep).join('/');
}

async function sortedDirectoryEntries(directory: string) {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  return entries.sort((left, right) => Number(right.isDirectory()) - Number(left.isDirectory()) || left.name.localeCompare(right.name));
}

function normalizeEntrySearchText(value: string): string {
  return value.trim().split(path.sep).join('/').toLowerCase();
}

function parentForRelativePath(relativePath: string): string {
  const index = relativePath.lastIndexOf('/');
  return index >= 0 ? relativePath.slice(0, index) : '';
}



async function countEntries(root: string): Promise<number> {
  let count = 0;
  await walkWorkspaceFiles(root, async () => {
    count += 1;
    return count < 10000;
  });
  return count;
}

function workspaceFileIdentity(target: WorkspaceProjectTarget): { projectId: string; rootId?: string } {
  const rootId = workspaceTargetRootId(target);
  return { projectId: workspaceTargetProjectId(target), ...(rootId ? { rootId } : {}) };
}
