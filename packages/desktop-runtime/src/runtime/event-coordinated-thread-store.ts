import {
  type MessageDeleteInput,
  type MessagePatch,
  type RuntimeMessagePageQuery,
  type PendingStoredThreadEvent,
  type RuntimeThread,
  type RuntimeThreadMemoryMode,
  type RuntimeFileChangePreviewInput,
  projectFileChangePreview,
} from '@setsuna-desktop/contracts';
import { RuntimeEventWriter } from '../loop/lifecycle/runtime-event-writer.js';
import { activeTurnIdsInThread } from '../utils/runtime-turn-state.js';
import { readRuntimeThreadMetadata } from './thread-metadata.js';
import type { GeneratedImageStore } from '../ports/generated-image-store.js';
import type {
  ThreadStore,
  ThreadStoreCreateInput,
  ThreadEventPageQuery,
  ThreadEventBatchGuard,
  ThreadStorePatch,
  ThreadStoreQuery,
  ContextWindowSnapshot,
  PendingContextCompactionEvent,
  ContextCompactionCommitOptions,
} from '../ports/thread-store.js';
import {
  managedGeneratedImageAssetIds,
  managedGeneratedImageAssetIdsFromStore,
} from '../utils/generated-image-assets.js';

export type RecoverableThreadStore = ThreadStore & {
  recover(): Promise<void>;
  flush(): Promise<void>;
  close?(): Promise<void>;
};

/**
 * 协调直接线程修改与事件写入器的短增量批处理窗口。这样既能让 seq 按调用顺序分配，
 * 又不会让持久化适配器与事件总线耦合。
 */
export class EventCoordinatedThreadStore implements ThreadStore {
  constructor(
    private readonly inner: RecoverableThreadStore,
    private readonly eventWriter: RuntimeEventWriter,
    private readonly generatedImageStore?: GeneratedImageStore,
  ) {}

  listThreads(query?: ThreadStoreQuery) {
    return this.inner.listThreads(query);
  }

  getThread(threadId: string) {
    return this.inner.getThread(threadId);
  }

  async projectThread<T>(threadId: string, select: (thread: Readonly<RuntimeThread>) => T) {
    if (this.inner.projectThread) return this.inner.projectThread(threadId, select);
    const thread = await this.inner.getThread(threadId);
    return thread ? select(thread) : null;
  }

  getThreadMetadata(threadId: string) {
    return readRuntimeThreadMetadata(this.inner, threadId);
  }

  async getSamplingState(threadId: string) {
    if (this.inner.getSamplingState) return this.inner.getSamplingState(threadId);
    return this.inner.getThread(threadId);
  }

  async getActiveTurnIds(threadId: string) {
    if (this.inner.getActiveTurnIds) return this.inner.getActiveTurnIds(threadId);
    return activeTurnIdsInThread(await this.inner.getThread(threadId));
  }

  async getGeneratedImageAssetIds(threadId: string) {
    if (this.inner.getGeneratedImageAssetIds) return this.inner.getGeneratedImageAssetIds(threadId);
    return [...managedGeneratedImageAssetIds(await this.getSamplingState(threadId))];
  }

  getTurnActivity(threadId: string, turnId: string) {
    return this.inner.getTurnActivity(threadId, turnId);
  }

  getThreadPage(threadId: string, query?: RuntimeMessagePageQuery) {
    return this.inner.getThreadPage(threadId, query);
  }

  async getFileChangePreview(threadId: string, input: RuntimeFileChangePreviewInput) {
    if (this.inner.getFileChangePreview) return this.inner.getFileChangePreview(threadId, input);
    const thread = await this.inner.getThread(threadId);
    return thread ? projectFileChangePreview(thread.messages, input) : null;
  }

  listMessages(threadId: string, query?: RuntimeMessagePageQuery) {
    return this.inner.listMessages(threadId, query);
  }

  createThread(input?: ThreadStoreCreateInput) {
    return this.inner.createThread(input);
  }

  deleteThread(threadId: string) {
    return this.afterPendingEventsWithImageCleanup(threadId, () => this.inner.deleteThread(threadId));
  }

  updateThread(threadId: string, patch: ThreadStorePatch) {
    return this.afterPendingEvents(threadId, () => this.inner.updateThread(threadId, patch));
  }

  updateThreadMemoryMode(threadId: string, mode: RuntimeThreadMemoryMode, reason?: string) {
    return this.afterPendingEvents(threadId, () => this.inner.updateThreadMemoryMode(threadId, mode, reason));
  }

  updateMessage(threadId: string, messageId: string, patch: MessagePatch) {
    return this.afterPendingEvents(threadId, () => this.inner.updateMessage(threadId, messageId, patch));
  }

  deleteMessages(threadId: string, input: MessageDeleteInput) {
    return this.afterPendingEventsWithImageCleanup(threadId, () => this.inner.deleteMessages(threadId, input));
  }

  truncateMessagesAfter(threadId: string, messageId: string, includeSelf?: boolean) {
    return this.afterPendingEventsWithImageCleanup(
      threadId,
      () => this.inner.truncateMessagesAfter(threadId, messageId, includeSelf),
    );
  }

  clearThreadMessages(threadId: string) {
    return this.afterPendingEventsWithImageCleanup(threadId, () => this.inner.clearThreadMessages(threadId));
  }

  appendEvent(threadId: string, event: PendingStoredThreadEvent) {
    return this.afterPendingEvents(threadId, () => this.inner.appendEvent(threadId, event));
  }

  commitContextCompaction(threadId: string, expected: ContextWindowSnapshot, event: PendingContextCompactionEvent, options?: ContextCompactionCommitOptions) {
    return this.afterPendingEvents(threadId, () => this.inner.commitContextCompaction?.(threadId, expected, event, options) ?? Promise.resolve(null));
  }

  appendEvents(threadId: string, events: readonly PendingStoredThreadEvent[], acceptsThread?: ThreadEventBatchGuard) {
    return this.afterPendingEvents(threadId, async () => {
      if (this.inner.appendEvents) return this.inner.appendEvents(threadId, events, acceptsThread);
      if (acceptsThread) throw new Error('Guarded event batches require atomic thread writes.');
      const saved = [];
      for (const event of events) saved.push(await this.inner.appendEvent(threadId, event));
      return saved;
    });
  }

  listEvents(threadId: string, sinceSeq?: number, filter?: Parameters<ThreadStore['listEvents']>[2]) {
    return this.inner.listEvents(threadId, sinceSeq, filter);
  }

  readEventPage(threadId: string, query: ThreadEventPageQuery) {
    return this.inner.readEventPage(threadId, query);
  }

  replayEvents(threadId: string, sinceSeq?: number) {
    return this.inner.replayEvents(threadId, sinceSeq);
  }

  recover(): Promise<void> {
    return this.inner.recover();
  }

  async flush(): Promise<void> {
    await this.eventWriter.flushAll();
    await this.inner.flush();
  }

  async close(): Promise<void> {
    try {
      await this.eventWriter.flushAll();
    } finally {
      if (this.inner.close) {
        await this.inner.close();
      } else {
        await this.inner.flush();
      }
    }
  }

  private async afterPendingEvents<T>(threadId: string, operation: () => Promise<T>): Promise<T> {
    await this.eventWriter.flushThread(threadId);
    return operation();
  }

  private async afterPendingEventsWithImageCleanup<T>(threadId: string, operation: () => Promise<T>): Promise<T> {
    await this.eventWriter.flushThread(threadId);
    const generatedImageStore = this.generatedImageStore;
    if (!generatedImageStore) return operation();

    const before = await this.inner.getThread(threadId).catch(() => null);
    const result = await operation();
    try {
      const after = await this.inner.getThread(threadId);
      const remainingAssetIds = managedGeneratedImageAssetIds(after);
      const removedAssetIds = [...managedGeneratedImageAssetIds(before)]
        .filter((assetId) => !remainingAssetIds.has(assetId));
      if (!removedAssetIds.length) return result;

      const referencedAssetIds = await managedGeneratedImageAssetIdsFromStore(
        this.inner,
        new Set(removedAssetIds),
      );
      const unreferencedAssetIds = removedAssetIds.filter((assetId) => !referencedAssetIds.has(assetId));

      // The thread mutation has already committed. Cleanup is best-effort so callers never retry a
      // destructive mutation that actually succeeded. Startup recovery sweeps anything retained here.
      await Promise.allSettled(unreferencedAssetIds.map((assetId) => generatedImageStore.delete(assetId)));
    } catch {
      // Keep assets when reference scanning fails; deleting a still-referenced image is worse than an orphan.
    }
    return result;
  }
}
