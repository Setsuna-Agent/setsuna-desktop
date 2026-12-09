import { resolveWorkspaceConversationDefaults, type CreateThreadInput, type RuntimeThread } from '@setsuna-desktop/contracts';
import type { RuntimeContainer } from '../runtime-factory.js';
import type { ThreadStoreCreateInput } from '../../ports/thread-store.js';
import { RuntimeUseCaseError } from './errors.js';
import { assertProjectStillBound, withNewRuntimeWorktree } from './workspace-worktrees.js';

/** Resolve creation-only workspace choices before persisting the chat's binding. */
export async function createRuntimeThread(runtime: RuntimeContainer, input: CreateThreadInput, signal?: AbortSignal): Promise<RuntimeThread> {
  if (input.workspaceMode !== undefined && input.workspaceMode !== 'local' && input.workspaceMode !== 'worktree') {
    throw new RuntimeUseCaseError('invalid_input', 'workspaceMode must be local or worktree.');
  }
  if (input.existingWorktreeId !== undefined
    && (typeof input.existingWorktreeId !== 'string' || !input.existingWorktreeId || input.workspaceMode !== undefined)) {
    throw new RuntimeUseCaseError('invalid_input', 'Select either an existing worktree or a workspace mode.');
  }
  const settings = await runtime.agentLoop.memoryControl().readSettings().catch(() => null);
  const projects = input.projectId ? (await runtime.workspaceProjects.listProjects()).projects : [];
  const project = projects.find((candidate) => candidate.id === input.projectId && !candidate.archivedAt);
  const threadInput: ThreadStoreCreateInput = {
    title: input.title,
    projectId: input.projectId,
    forkedFromId: input.forkedFromId,
    parentThreadId: input.parentThreadId,
    memoryMode: input.memoryMode ?? (settings?.value.generateMemories ? 'enabled' : 'disabled'),
    // Resolve following projects once; later project edits must not change existing conversations.
    defaultSkillIds: resolveWorkspaceConversationDefaults(project, projects)?.skillIds,
  };
  if (input.existingWorktreeId !== undefined) {
    if (!project) throw new RuntimeUseCaseError('invalid_request', 'A project is required to select a worktree.');
    const thread = await runtime.workspaceFork.reuseWorktree(project, input.existingWorktreeId, async (workspaceId) => {
      await assertProjectStillBound(runtime, project);
      signal?.throwIfAborted();
      return runtime.threadStore.createThread({ ...threadInput, workspaceId });
    });
    if (!thread) throw new RuntimeUseCaseError('invalid_request', 'The selected worktree is unavailable for this project.');
    return thread;
  }
  if (input.workspaceMode !== 'worktree') return runtime.threadStore.createThread(threadInput);

  if (!project) throw new RuntimeUseCaseError('invalid_request', 'A Git project is required to create a worktree.');
  return withNewRuntimeWorktree(runtime, project.id, signal, (workspaceId) => runtime.threadStore.createThread({ ...threadInput, workspaceId }));
}
