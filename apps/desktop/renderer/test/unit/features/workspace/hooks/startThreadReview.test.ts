import type { RuntimeThread } from '@setsuna-desktop/contracts';
import { describe, expect, it, vi } from 'vitest';
import { startThreadReview } from '../../../../../src/features/workspace/hooks/startThreadReview.js';

describe('startThreadReview', () => {
  it.each([undefined, 'worktree'] as const)('creates and selects a project thread before starting a first-turn review: %s', async (workspaceMode) => {
    const calls: string[] = [];
    const createdThread = thread('thread_new', 'project_a');
    const client = {
      createThread: vi.fn(async ({ projectId }: { projectId?: string }) => {
        calls.push(`create:${projectId}`);
        return createdThread;
      }),
    };
    const review = {
      start: vi.fn(async ({ threadId }: { threadId: string }) => {
        calls.push(`review:${threadId}`);
        return { accepted: true as const, turnId: 'turn_review' };
      }),
    };

    const started = await startThreadReview({
      activeProjectId: 'project_a',
      client,
      currentThread: null,
      language: 'zh-CN',
      modelSelection: { providerId: 'provider-new', modelId: 'model-new' },
      workspace: workspaceMode ? { workspaceMode } : undefined,
      onThreadCreated: async (created) => {
        calls.push(`select:${created.id}`);
      },
      review,
      target: { type: 'uncommittedChanges' },
    });

    expect(started).toEqual({ accepted: true, turnId: 'turn_review' });
    expect(calls).toEqual(['create:project_a', 'select:thread_new', 'review:thread_new']);
    expect(client.createThread).toHaveBeenCalledWith({ projectId: 'project_a', ...(workspaceMode ? { workspaceMode } : {}) });
    expect(review.start).toHaveBeenCalledWith({
      threadId: 'thread_new',
      language: 'zh-CN',
      modelSelection: { providerId: 'provider-new', modelId: 'model-new' },
      target: { type: 'uncommittedChanges' },
    });
  });

  it('starts review in the existing thread without creating another one', async () => {
    const currentThread = thread('thread_existing', 'project_a');
    const client = {
      createThread: vi.fn(async () => thread('unexpected')),
    };
    const review = {
      start: vi.fn(async () => ({ accepted: true as const, turnId: 'turn_review' })),
    };
    const onThreadCreated = vi.fn();

    await startThreadReview({
      activeProjectId: 'project_a',
      client,
      currentThread,
      language: 'en-US',
      onThreadCreated,
      review,
      target: { type: 'uncommittedChanges' },
    });

    expect(client.createThread).not.toHaveBeenCalled();
    expect(onThreadCreated).not.toHaveBeenCalled();
    expect(review.start).toHaveBeenCalledWith({
      threadId: 'thread_existing',
      language: 'en-US',
      target: { type: 'uncommittedChanges' },
    });
  });
});

function thread(id: string, projectId?: string): RuntimeThread {
  return {
    id,
    projectId,
    title: '新对话',
    createdAt: '2026-07-15T00:00:00.000Z',
    updatedAt: '2026-07-15T00:00:00.000Z',
    archived: false,
    messageCount: 0,
    lastMessagePreview: '',
    messages: [],
    lastSeq: 0,
  };
}
