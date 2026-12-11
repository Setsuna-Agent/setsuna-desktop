import {
  WORKTREE_SETUP_COMMAND_MAX_LENGTH,
  workspaceProjectRoots,
  type WorkspaceProject,
  type WorkspaceWorktree,
  type WorkspaceWorktreeSetup,
} from '@setsuna-desktop/contracts';
import path from 'node:path';
import type { RuntimeContainer } from '../runtime-factory.js';
import { pathWithinRoot } from '../../security/workspace-path-policy.js';
import { errorMessage } from '../../shared/node-errors.js';
import { RuntimeUseCaseError } from './errors.js';

type WorkspaceWorktreeRuntime = Pick<RuntimeContainer, 'workspaceProjects' | 'workspaceFork'>;
type WorktreeRemovalRuntime = WorkspaceWorktreeRuntime & Pick<RuntimeContainer, 'agentLoop' | 'threadStore' | 'backgroundShellProcesses' | 'nativeBridge'>;
export type WorktreeSettingsRuntime = WorktreeRemovalRuntime & Pick<RuntimeContainer, 'worktreeMaintenance'>;

export async function requireWorktreeProject(runtime: WorkspaceWorktreeRuntime, projectId: string): Promise<WorkspaceProject> {
  const { projects } = await runtime.workspaceProjects.listProjects();
  const project = projects.find(({ id }) => id === projectId);
  if (!project) throw new RuntimeUseCaseError('invalid_request', 'Project is unavailable.');
  return project;
}

export async function listRuntimeProjectWorktrees(runtime: WorkspaceWorktreeRuntime, projectId: string): Promise<WorkspaceWorktree[]> {
  return runtime.workspaceFork.listWorktrees(await requireWorktreeProject(runtime, projectId));
}

export async function restoreRuntimeProjectWorktree(runtime: WorkspaceWorktreeRuntime, projectId: string, worktreeId: string): Promise<void> {
  const project = await requireWorktreeProject(runtime, projectId);
  if (!await runtime.workspaceFork.restoreArchive(project, worktreeId)) {
    throw new RuntimeUseCaseError('invalid_request', 'The worktree snapshot is unavailable for this project.');
  }
}

export async function createRuntimeProjectWorktree(runtime: WorktreeSettingsRuntime, projectId: string, signal: AbortSignal): Promise<{ id: string }> {
  const project = await requireWorktreeProject(runtime, projectId);
  return withNewRuntimeWorktree(runtime, project.id, signal, (id) => ({ id }));
}

export async function withNewRuntimeWorktree<T>(
  runtime: WorktreeSettingsRuntime, projectId: string, signal: AbortSignal | undefined, use: (workspaceId: string) => T | Promise<T>,
): Promise<T> {
  const status = await runtime.workspaceProjects.getStatus(projectId);
  if (!status.project?.path || status.project.archivedAt || !status.gitRoot || !status.exists || !status.readable) {
    throw new RuntimeUseCaseError('invalid_request', 'An available Git project is required to create a worktree.');
  }
  const worktree = await runtime.workspaceFork.createWorktree(status.project.path, status.project, signal);
  try {
    await assertProjectStillBound(runtime, status.project);
    signal?.throwIfAborted();
    const result = await use(worktree.workspaceId);
    worktree.publish();
    scheduleWorktreeCleanup(runtime, projectId, worktree.workspaceId);
    return result;
  } catch (error) {
    try { await worktree.rollback(); } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], `Worktree creation failed and cleanup also failed at ${worktree.path}.`);
    }
    throw error;
  }
}

export async function assertProjectStillBound(runtime: WorkspaceWorktreeRuntime, project: WorkspaceProject): Promise<void> {
  // Setup may outlive a project move or archive in another window.
  assertSameProjectBinding(project, (await runtime.workspaceProjects.listProjects()).projects);
}

function assertSameProjectBinding(project: WorkspaceProject, projects: WorkspaceProject[]): void {
  const current = projects.find(({ id }) => id === project.id);
  const samePath = current?.path && project.path ? path.relative(current.path, project.path) === '' : current?.path === project.path;
  if (!current || current.archivedAt || !samePath) {
    throw new RuntimeUseCaseError('conflict', 'The project changed while preparing the worktree.');
  }
}

export async function removeRuntimeProjectWorktree(
  runtime: WorktreeRemovalRuntime, projectId: string, worktreeId: string,
  options: { archive?: boolean; signal?: AbortSignal } = {},
): Promise<void> {
  const project = await requireWorktreeProject(runtime, projectId);
  try {
    const removed = await runtime.workspaceFork.removeWorktree(project, worktreeId, async (worktree, remove) => {
      const threads = await threadsUsingWorktree(runtime, worktree);
      if (options.archive && threads.some((thread) => !thread.archived)) {
        throw new RuntimeUseCaseError('conflict', 'A conversation is still using this worktree.');
      }
      const assertUnoccupied = async () => {
        options.signal?.throwIfAborted();
        if (options.archive && threads.length) {
          const threadIds = new Set(threads.map(({ id }) => id));
          const active = await runtime.threadStore.listThreads({ includeFeatures: true, includeSide: true });
          if (active.some(({ id }) => threadIds.has(id))) {
            throw new RuntimeUseCaseError('conflict', 'A conversation is still using this worktree.');
          }
        }
        const { projects } = await runtime.workspaceProjects.listProjects({ includeArchived: true });
        assertSameProjectBinding(project, projects);
        if (projects.some((entry) => workspaceProjectRoots(entry).some((root) => pathWithinRoot(root.path, worktree.gitRoot)))) {
          throw new RuntimeUseCaseError('conflict', 'This worktree contains a directory registered to a project.');
        }
        if (runtime.backgroundShellProcesses.hasRunningShellInDirectory(worktree.gitRoot)) {
          throw new RuntimeUseCaseError('conflict', 'Stop the background shell commands using this worktree before removing it.');
        }
      };
      const removeIfUnoccupied = () => runtime.nativeBridge.withWorktreeRemovalGuard(worktree.gitRoot, () => remove(assertUnoccupied));
      // The idle gate also keeps queued turn admissions from racing the filesystem removal.
      if (!threads.length) await removeIfUnoccupied();
      else if (!await runtime.agentLoop.withIdleThreadMutation(threads.map(({ id }) => id), removeIfUnoccupied)) {
        throw new RuntimeUseCaseError('conflict', 'Wait for the worktree’s conversations to finish before removing it.');
      }
    }, options);
    if (!removed) throw new RuntimeUseCaseError('invalid_request', 'The selected worktree is unavailable for this project.');
  } catch (error) {
    if (error instanceof RuntimeUseCaseError) throw error;
    throw new RuntimeUseCaseError('conflict', errorMessage(error));
  }
}

async function threadsUsingWorktree(runtime: WorktreeRemovalRuntime, worktree: WorkspaceWorktree) {
  const threads = await runtime.threadStore.listThreads({ includeFeatures: true, includeSide: true, includeArchived: true });
  const matches = new Map([[worktree.id, true]]);
  const result: typeof threads = [];
  for (const thread of threads) {
    const workspaceId = thread.workspaceId;
    if (!workspaceId) continue;
    if (!matches.has(workspaceId)) {
      const root = (await runtime.workspaceFork.getWorkspace(workspaceId))?.gitRoot;
      matches.set(workspaceId, Boolean(root && path.relative(worktree.gitRoot, root) === ''));
    }
    if (matches.get(workspaceId)) result.push(thread);
  }
  return result;
}

export function scheduleWorktreeCleanup(runtime: WorktreeSettingsRuntime, projectId: string, keepId?: string): void {
  runtime.worktreeMaintenance.schedule(projectId, async (signal) => {
    const { value } = await runtime.workspaceFork.readSettings(projectId);
    if (!value.autoCleanup) return;
    const managed = (await listRuntimeProjectWorktrees(runtime, projectId))
      .flatMap((worktree) => worktree.createdAt ? [{ id: worktree.id, createdAt: worktree.createdAt }] : [])
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    let remaining = managed.length;
    for (const { id } of managed) {
      signal.throwIfAborted();
      const { value: settings } = await runtime.workspaceFork.readSettings(projectId);
      if (!settings.autoCleanup || remaining <= settings.retainedWorktrees) return;
      if (id === keepId) continue;
      try {
        await removeRuntimeProjectWorktree(runtime, projectId, id, { archive: true, signal });
        remaining -= 1;
      } catch {
        // Git state, local files, or conversation activity can change during cleanup.
      }
    }
  });
}

export async function readRuntimeWorktreeSetup(runtime: WorkspaceWorktreeRuntime, projectId: string): Promise<WorkspaceWorktreeSetup> {
  const project = await requireWorktreeProject(runtime, projectId);
  return { command: await runtime.workspaceFork.getSetupCommand(project.id) };
}

export async function updateRuntimeWorktreeSetup(
  runtime: WorkspaceWorktreeRuntime, projectId: string, input: unknown,
): Promise<WorkspaceWorktreeSetup> {
  const project = await requireWorktreeProject(runtime, projectId);
  if (!input || typeof input !== 'object' || !('command' in input) || !('previousCommand' in input)) {
    throw new RuntimeUseCaseError('invalid_input', 'A worktree setup command and its previous value are required.');
  }
  const saved = await runtime.workspaceFork.setSetupCommand(project.id, {
    command: setupCommand(input.command),
    previousCommand: setupCommand(input.previousCommand),
  });
  if (saved === undefined) throw new RuntimeUseCaseError('conflict', 'The setup command changed. Reopen the editor to load the latest command.');
  return { command: saved };
}

export function setupCommand(value: unknown): string {
  if (typeof value !== 'string' || value.length > WORKTREE_SETUP_COMMAND_MAX_LENGTH || value.includes('\0')) {
    throw new RuntimeUseCaseError('invalid_input', 'The worktree setup command is invalid.');
  }
  return value.trim() ? value.replace(/\r\n?/gu, '\n') : '';
}
