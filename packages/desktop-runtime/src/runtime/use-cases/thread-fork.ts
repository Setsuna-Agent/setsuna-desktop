import type { ForkThreadInput, RuntimeMessage, RuntimeThread } from '@setsuna-desktop/contracts';
import type { CreatedWorkspaceFork } from '../../ports/workspace-fork.js';
import type { RuntimeContainer } from '../runtime-factory.js';
import { RuntimeUseCaseError } from './errors.js';
import { assertProjectStillBound, requireWorktreeProject, scheduleWorktreeCleanup } from './workspace-worktrees.js';
import { copyRuntimeMessagesToThread } from './thread-copy.js';
import type { ForkFileChangeRelocation } from './thread-fork-file-changes.js';
import { runtimeMessagesThroughMessage } from './thread-fork-history.js';
import { requireRuntimeThread } from './thread-operations.js';

export async function forkRuntimeThread(
  runtime: RuntimeContainer,
  threadId: string,
  input: ForkThreadInput,
  signal?: AbortSignal,
): Promise<RuntimeThread> {
  if (!input || typeof input.messageId !== 'string' || !input.messageId.trim()
    || (input.target !== 'workspace' && input.target !== 'worktree')) {
    throw new RuntimeUseCaseError('invalid_input', 'A messageId and a workspace or worktree target are required.');
  }
  // Keep attachments alive if deletion of the source is requested during the fork.
  return runtime.agentLoop.withThreadMutation(threadId, async () => {
    const source = await requireRuntimeThread(runtime, threadId);
    if (runtime.agentLoop.activeTurnId(threadId) || source.contextCompaction?.status === 'running') {
      throw new RuntimeUseCaseError('conflict', 'Wait for the current turn to finish before creating a branch.');
    }
    const messages = await runtimeMessagesThroughMessage(runtime.threadStore, source, input.messageId);
    let worktree: CreatedWorkspaceFork | undefined;
    let fileChangeRelocation: ForkFileChangeRelocation | undefined;
    try {
      if (input.target === 'worktree') {
        const owner = source.projectId ? await requireWorktreeProject(runtime, source.projectId) : undefined;
        const environment = await runtime.environmentResolver.resolve({
          projectId: source.projectId, workspaceId: source.workspaceId, threadId, threadCreatedAt: source.createdAt,
        });
        if (!environment.repository) throw new RuntimeUseCaseError('invalid_request', 'A Git workspace is required to create a worktree.');
        const project = source.workspaceId || !owner
          ? (await runtime.workspaceProjects.getStatus(source.workspaceId, source.projectId)).project : owner;
        worktree = await runtime.workspaceFork.createWorktree(environment.cwd,
          project && owner ? { ...project, id: owner.id } : project, signal);
        if (owner) await assertProjectStillBound(runtime, owner);
        signal?.throwIfAborted();
        fileChangeRelocation = { sourceRoot: environment.cwd, destinationRoot: worktree.path,
          sharedRoots: (environment.workspaceRoots ?? []).filter((root) => root !== environment.workspaceRoot),
        };
      }
      const thread = await copyRuntimeThread(runtime, source, messages, { workspaceId: worktree?.workspaceId, fileChangeRelocation });
      worktree?.publish();
      if (worktree && source.projectId) scheduleWorktreeCleanup(runtime, source.projectId, worktree.workspaceId);
      return thread;
    } catch (error) {
      // The new workspace has never been handed to the user, so only its own resources
      // may be removed. Successful worktrees keep their files independently of chats.
      const cleanup = await Promise.allSettled([
        ...(worktree ? [worktree.rollback()] : []),
      ]);
      const failures = cleanup.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
      if (failures.length) {
        throw new AggregateError([error, ...failures.map((failure) => failure.reason)],
          `Fork failed; cleanup was incomplete for ${worktree?.path ?? threadId}.`);
      }
      throw error;
    }
  });
}

export async function copyRuntimeThread(
  runtime: RuntimeContainer,
  source: RuntimeThread,
  messages: RuntimeMessage[],
  options: { workspaceId?: string; title?: string; fileChangeRelocation?: ForkFileChangeRelocation } = {},
): Promise<RuntimeThread> {
  const thread = await runtime.threadStore.createThread({
    title: options.title ?? source.title,
    projectId: source.projectId,
    workspaceId: options.workspaceId ?? source.workspaceId,
    forkedFromId: source.id,
    memoryMode: source.memoryMode,
    modelBinding: source.modelBinding ? { ...source.modelBinding } : undefined,
    defaultSkillIds: source.defaultSkillIds,
  });
  try {
    await runtime.attachmentStore.retainForThread(thread.id, messages.flatMap((message) => message.attachments ?? []));
    await copyRuntimeMessagesToThread(runtime, source.id, thread.id, messages, {
      preserveForkHistory: true, fileChangeRelocation: options.fileChangeRelocation,
    });
    return await requireRuntimeThread(runtime, thread.id);
  } catch (error) {
    await Promise.allSettled([
      runtime.attachmentStore.releaseThread(thread.id),
      runtime.toolResultStore.releaseThread(thread.id),
      runtime.threadStore.deleteThread(thread.id),
    ]);
    throw error;
  }
}
