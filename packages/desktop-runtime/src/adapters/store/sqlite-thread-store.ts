import type {
  MessageDeleteInput,
  PendingStoredThreadEvent,
  RuntimeMessagePageQuery,
  RuntimeFileChangePreviewInput,
  RuntimeThread,
  RuntimeThreadMemoryMode,
  RuntimeThreadSummary,
  StoredThreadEvent,
} from '@setsuna-desktop/contracts';
import { applyRuntimeEventToThread, DEFAULT_THREAD_TITLE, projectThreadFilePreviews, resolveMessageDeletionIds } from '@setsuna-desktop/contracts';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Clock } from '../../ports/clock.js';
import type { IdGenerator } from '../../ports/id-generator.js';
import type {
  StoredMessagePatch,
  ThreadEventPageQuery,
  ThreadEventFilter,
  ThreadStore,
  ThreadStoreCreateInput,
  ThreadEventBatchGuard,
  ThreadStorePatch,
  ThreadStoreQuery,
  ContextWindowSnapshot,
  PendingContextCompactionEvent,
  ContextCompactionCommitOptions,
} from '../../ports/thread-store.js';
import { contextWindowMatches } from '../../utils/context-window-snapshot.js';
import { assertSafeRuntimeId } from '../../security/runtime-id.js';
import { readLegacyJsonThreads } from './legacy-json-thread-reader.js';
import {
  archiveTransientEvents,
  readEventArchiveState,
} from './sqlite-thread-event-archive.js';
import {
  compressLegacyThreadEvents,
  readAllThreadEvents,
  readHotThreadEvents,
  readThreadEventPage,
  readFilteredThreadEvents,
} from './sqlite-thread-event-reader.js';
import { normalizeRuntimeMessagePatch } from './runtime-message-patch.js';
import {
  assertThreadEventTargets,
  insertRuntimeEvent,
  insertThreadProjection,
  replaceMessageIndex,
  syncMessageIndex,
  updateThreadProjection,
} from './sqlite-thread-projections.js';
import { readThreadCheckpoint, syncTurnCheckpoints } from './sqlite/checkpoints.js';
import { SqliteThreadReader } from './sqlite/thread-reader.js';
import { ensureSqliteThreadSchema } from './sqlite-thread-schema.js';
import { SqliteFeatureProjectionCheckpoints } from './sqlite-feature-projection-checkpoints.js';
import {
  changedRows,
  numberColumn,
  stringColumn,
  summaryFromRow,
} from './sqlite-thread-row.js';
import {
  assertThreadSnapshot,
  cloneThread,
  eventCanUseDelayedCheckpoint,
  hydrateMessageCompletionTimesFromEvents,
  normalizeThreadAfterEventReplay,
  normalizeThreadMemoryMode,
  normalizeThreadSnapshot,
  normalizeThreadSummary,
  optionalSafeRuntimeId,
  threadHasAncestor,
} from './thread-store-state.js';
import {
  buildThreadSearchPreview,
  normalizedThreadSearch,
  threadSearchResult,
  type ThreadMessageMatch,
} from './thread-search.js';
import { registerSqliteThreadSearch, searchSqliteThreadMessagePreviews } from './sqlite-thread-search.js';

const DEFAULT_CHECKPOINT_DELAY_MS = 1000;
const DEFAULT_EVENT_RETENTION_LIMIT = 4_096;
const DEFAULT_LEASE_TTL_MS = 15_000;
const DEFAULT_LEASE_HEARTBEAT_MS = 5_000;
const DEFAULT_OWNERSHIP_WAIT_MS = 20_000;
const LEGACY_IMPORT_KEY = 'legacy_json_import';
type SqliteThreadStoreOptions = {
  checkpointDelayMs?: number;
  eventRetentionLimit?: number;
  leaseHeartbeatMs?: number;
  leaseTtlMs?: number;
  ownershipWaitMs?: number;
  ownerId?: string;
};

export class RuntimeStorageInUseError extends Error {
  readonly code = 'runtime_storage_in_use';

  constructor(databasePath: string, readonly leaseExpiresAt: number) {
    super(`Runtime storage is already owned by another process until ${new Date(leaseExpiresAt).toISOString()}: ${databasePath}`);
    this.name = 'RuntimeStorageInUseError';
  }
}

/**
 * Exact events remain the source of truth; transient deltas move to compressed archives while snapshots bound hot replay.
 * A fenced runtime lease prevents a second process from projecting or executing the same thread concurrently.
 */
export class SqliteThreadStore implements ThreadStore {
  readonly databasePath: string;
  readonly projectionCheckpoints = new SqliteFeatureProjectionCheckpoints(async (operation) => {
    await this.ensureReady();
    this.assertOwnership();
    return operation(this.requireDatabase());
  });
  private readonly reader = new SqliteThreadReader({
    withDatabase: async (operation) => {
      await this.ensureReady();
      this.assertOwnership();
      return operation(this.requireDatabase());
    },
    cached: (threadId) => this.threadCache.get(threadId),
    load: (threadId) => this.loadThread(threadId),
    write: (operation) => this.withWriteTransaction(operation),
  });

  private readonly ownerId: string;
  private readonly checkpointDelayMs: number;
  private readonly eventRetentionLimit: number;
  private readonly leaseHeartbeatMs: number;
  private readonly leaseTtlMs: number;
  private readonly ownershipWaitMs: number;
  private readonly threadWriteQueues = new Map<string, Promise<void>>();
  private readonly threadCache = new Map<string, RuntimeThread>();
  private readonly checkpointCache = new Map<string, RuntimeThread>();
  private readonly checkpointTimers = new Map<string, NodeJS.Timeout>();
  private readonly checkpointTasks = new Set<Promise<void>>();

  private database: DatabaseSync | null = null;
  private readyPromise: Promise<void> | null = null;
  private leaseTimer: NodeJS.Timeout | null = null;
  private fenceToken: number | null = null;
  private checkpointFailure: Error | null = null;
  private ownershipFailure: Error | null = null;
  private closed = false;

  constructor(
    private readonly dataDir: string,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
    options: SqliteThreadStoreOptions = {},
  ) {
    this.databasePath = path.join(dataDir, 'threads.sqlite');
    this.ownerId = options.ownerId ?? randomUUID();
    this.checkpointDelayMs = Math.max(0, options.checkpointDelayMs ?? DEFAULT_CHECKPOINT_DELAY_MS);
    this.eventRetentionLimit = Math.max(
      1,
      Math.floor(options.eventRetentionLimit ?? DEFAULT_EVENT_RETENTION_LIMIT),
    );
    this.leaseTtlMs = Math.max(1_000, options.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS);
    this.leaseHeartbeatMs = Math.max(
      250,
      Math.min(options.leaseHeartbeatMs ?? DEFAULT_LEASE_HEARTBEAT_MS, Math.floor(this.leaseTtlMs / 2)),
    );
    this.ownershipWaitMs = Math.max(0, options.ownershipWaitMs ?? DEFAULT_OWNERSHIP_WAIT_MS);
  }

  async recover(): Promise<void> {
    if (this.closed) throw new Error('SQLite thread store is closed.');
    this.readyPromise ??= this.initialize();
    await this.readyPromise;
  }

  async flush(): Promise<void> {
    await this.ensureReady();
    await this.flushCheckpoints();
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.stopLeaseHeartbeat();
    let failure: Error | null = null;
    try {
      if (this.readyPromise) {
        await this.readyPromise;
        await this.flushCheckpoints();
      }
    } catch (error) {
      failure = toError(error);
    } finally {
      // initialize() may have acquired the lease while close() was awaiting readyPromise.
      this.stopLeaseHeartbeat();
      this.releaseOwnership();
      try {
        this.database?.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      } catch (error) {
        failure ??= toError(error);
      }
      try {
        this.database?.close();
      } catch (error) {
        failure ??= toError(error);
      }
      this.database = null;
      this.threadCache.clear();
      this.checkpointCache.clear();
      this.closed = true;
    }
    if (failure) throw failure;
  }

  async listThreads(query: ThreadStoreQuery = {}): Promise<RuntimeThreadSummary[]> {
    await this.ensureReady();
    this.assertOwnership();
    const rows = this.requireDatabase().prepare(`
      SELECT id, kind, feature_id, origin_json, active_turn_id, forked_from_id, parent_thread_id, project_id, workspace_id, title,
             created_at, updated_at, archived, memory_mode, git_info_json, goal_json,
             message_count, last_message_preview, has_interrupted_user_input
      FROM threads ${query.featureId ? 'WHERE feature_id = ?' : ''}
      ORDER BY created_at DESC, id ASC -- 创建时间稳定排序；按 updated_at 排序会被并行对话活动跳乱；依赖活跃顺序的消费方自行显式排序
    `).all(...(query.featureId ? [query.featureId] : []));
    const summaries = rows.map((row) => normalizeThreadSummary(summaryFromRow(row)));
    const search = normalizedThreadSearch(query.search);
    const messagePreviews = search
      ? searchSqliteThreadMessagePreviews(this.requireDatabase(), search)
      : new Map<string, ThreadMessageMatch>();
    if (search) {
      for (const thread of this.threadCache.values()) {
        messagePreviews.delete(thread.id);
        for (let index = thread.messages.length - 1; index >= 0; index -= 1) {
          const message = thread.messages[index]!;
          const preview = buildThreadSearchPreview(message.content, search);
          if (preview) {
            messagePreviews.set(thread.id, { messageId: message.id, preview });
            break;
          }
        }
      }
    }
    const parentMap = new Map(summaries.map((thread) => [thread.id, thread.parentThreadId]));
    return summaries
      .filter((thread) => (query.includeSide || thread.kind !== 'side') && (query.includeArchived || !thread.archived))
      .filter((thread) => query.includeFeatures || !thread.featureId)
      .filter((thread) => !query.parentThreadId || thread.parentThreadId === query.parentThreadId)
      .filter((thread) => !query.ancestorThreadId || threadHasAncestor(thread.id, query.ancestorThreadId, parentMap))
      .filter((thread) => {
        if (query.projectId) return thread.projectId === query.projectId;
        if (query.scope === 'global') return !thread.projectId;
        if (query.scope === 'project') return Boolean(thread.projectId);
        return true;
      })
      .flatMap((thread) => threadSearchResult(thread, search, messagePreviews.get(thread.id)));
  }

  getThread(threadId: string) { return this.reader.getThread(threadId); }

  getThreadMetadata(threadId: string) { return this.reader.getThreadMetadata(threadId); }

  async getSamplingState(threadId: string) {
    return this.reader.getSamplingState(threadId);
  }

  async getActiveTurnIds(threadId: string): Promise<string[]> {
    return this.reader.getActiveTurnIds(threadId);
  }

  getGeneratedImageAssetIds(threadId: string): Promise<string[]> {
    return this.reader.getGeneratedImageAssetIds(threadId);
  }

  async getThreadLastSeq(threadId: string): Promise<number> {
    const metadata = await this.reader.getThreadMetadata(threadId);
    if (!metadata) throw new Error(`Thread not found: ${threadId}`);
    return metadata.lastSeq;
  }

  projectThread<T>(threadId: string, select: (thread: Readonly<RuntimeThread>) => T) {
    return this.reader.projectThread(threadId, select);
  }

  async getTurnActivity(threadId: string, turnId: string) {
    return this.reader.getTurnActivity(threadId, turnId);
  }

  async listMessages(
    threadId: string,
    query: RuntimeMessagePageQuery = {},
  ) {
    return this.reader.listMessages(threadId, query);
  }

  getFileChangePreview(threadId: string, input: RuntimeFileChangePreviewInput) {
    return this.reader.getFileChangePreview(threadId, input);
  }

  async getThreadPage(
    threadId: string,
    query: RuntimeMessagePageQuery = {},
  ): Promise<RuntimeThread | null> {
    return this.reader.getThreadPage(threadId, query);
  }

  async createThread(input: ThreadStoreCreateInput = {}): Promise<RuntimeThread> {
    await this.ensureReady();
    const now = this.clock.now().toISOString();
    const threadId = assertSafeRuntimeId(this.ids.id('thread'), 'Thread id');
    const initial: RuntimeThread = {
      id: threadId,
      ...(input.kind === 'side' ? { kind: 'side' as const } : {}),
      forkedFromId: optionalSafeRuntimeId(input.forkedFromId, 'Forked thread id'),
      parentThreadId: optionalSafeRuntimeId(input.parentThreadId, 'Parent thread id'),
      projectId: input.projectId?.trim() || undefined,
      title: input.title?.trim() || DEFAULT_THREAD_TITLE,
      createdAt: now,
      updatedAt: now,
      archived: false,
      memoryMode: normalizeThreadMemoryMode(input.memoryMode),
      messageCount: 0,
      lastMessagePreview: '',
      messages: [],
      lastSeq: 0,
    };
    const event = {
      id: this.ids.id('event'),
      threadId,
      type: 'thread.created',
      createdAt: now,
      payload: {
        title: initial.title,
        featureId: optionalSafeRuntimeId(input.featureId, 'Feature id'),
        origin: input.origin ? { ...input.origin } : undefined,
        workspaceId: optionalSafeRuntimeId(input.workspaceId, 'Workspace id'),
        modelBinding: input.modelBinding ? { ...input.modelBinding } : undefined,
        defaultSkillIds: input.defaultSkillIds?.length ? [...new Set(input.defaultSkillIds)] : undefined,
      },
      seq: 1,
    } satisfies StoredThreadEvent;
    const thread = applyRuntimeEventToThread(initial, event);

    this.withWriteTransaction(() => {
      insertThreadProjection(this.requireDatabase(), thread, thread.lastSeq);
      insertRuntimeEvent(this.requireDatabase(), event);
    });
    this.threadCache.set(threadId, thread);
    return cloneThread(thread);
  }

  async deleteThread(threadId: string): Promise<void> {
    const safeThreadId = assertSafeRuntimeId(threadId, 'Thread id');
    await this.ensureReady();
    return this.enqueueThreadWrite(safeThreadId, async () => {
      this.cancelCheckpoint(safeThreadId);
      if (!await this.getThread(safeThreadId)) throw new Error(`Thread not found: ${safeThreadId}`);
      this.withWriteTransaction(() => {
        const result = this.requireDatabase().prepare('DELETE FROM threads WHERE id = ?').run(safeThreadId);
        if (changedRows(result) !== 1) throw new Error(`Thread not found: ${safeThreadId}`);
      });
      this.threadCache.delete(safeThreadId);
      this.checkpointCache.delete(safeThreadId);
    });
  }

  async updateThread(threadId: string, patch: ThreadStorePatch): Promise<RuntimeThread> {
    return this.enqueueThreadMutation(threadId, {
      id: this.ids.id('event'),
      threadId,
      type: 'thread.updated',
      createdAt: this.clock.now().toISOString(),
      payload: {
        title: patch.title?.trim() || undefined,
        featureId: patch.featureId === null ? null : optionalSafeRuntimeId(patch.featureId, 'Feature id'),
        origin: patch.origin ? { ...patch.origin } : undefined,
        projectId: patch.projectId === null ? null : optionalSafeRuntimeId(patch.projectId, 'Project id'),
        archived: patch.archived,
        workspaceId: patch.workspaceId,
        modelBinding: patch.modelBinding ? { ...patch.modelBinding } : undefined,
      },
    });
  }

  async updateThreadMemoryMode(
    threadId: string,
    mode: RuntimeThreadMemoryMode,
    reason?: string,
  ): Promise<RuntimeThread> {
    return this.enqueueThreadMutation(threadId, {
      id: this.ids.id('event'),
      threadId,
      type: 'thread.memory_mode_updated',
      createdAt: this.clock.now().toISOString(),
      payload: {
        mode: normalizeThreadMemoryMode(mode),
        reason: reason?.trim() || undefined,
      },
    });
  }

  async updateMessage(threadId: string, messageId: string, patch: StoredMessagePatch): Promise<RuntimeThread> {
    const thread = await this.requireThread(threadId);
    const message = thread.messages.find((item) => item.id === messageId);
    if (!message) throw new Error(`Message not found: ${messageId}`);
    if (message.role !== 'user' || message.contextCompaction) throw new Error('Only user messages can be edited.');
    const normalizedPatch = normalizeRuntimeMessagePatch(message, patch);
    return this.enqueueThreadMutation(threadId, {
      id: this.ids.id('event'),
      threadId,
      type: 'message.updated',
      createdAt: this.clock.now().toISOString(),
      payload: { messageId, ...normalizedPatch },
    });
  }

  async deleteMessages(threadId: string, input: MessageDeleteInput): Promise<RuntimeThread> {
    const thread = await this.requireThread(threadId);
    const deletableIds = resolveMessageDeletionIds(thread.messages, input);
    if (!deletableIds.length) return thread;
    return this.enqueueThreadMutation(threadId, {
      id: this.ids.id('event'),
      threadId,
      type: 'messages.deleted',
      createdAt: this.clock.now().toISOString(),
      payload: { messageIds: deletableIds },
    });
  }

  async truncateMessagesAfter(threadId: string, messageId: string, includeSelf = false): Promise<RuntimeThread> {
    const thread = await this.requireThread(threadId);
    const index = thread.messages.findIndex((message) => message.id === messageId);
    if (index < 0) throw new Error(`Message not found: ${messageId}`);
    const removed = thread.messages.slice(includeSelf ? index : index + 1);
    if (!removed.length) return thread;
    return this.enqueueThreadMutation(threadId, {
      id: this.ids.id('event'),
      threadId,
      type: 'messages.truncated',
      createdAt: this.clock.now().toISOString(),
      payload: {
        messageId,
        includeSelf,
        removedMessageIds: removed.map((message) => message.id),
      },
    });
  }

  async clearThreadMessages(threadId: string): Promise<RuntimeThread> {
    const thread = await this.requireThread(threadId);
    return this.enqueueThreadMutation(threadId, {
      id: this.ids.id('event'),
      threadId,
      type: 'thread.context_cleared',
      createdAt: this.clock.now().toISOString(),
      payload: { clearedMessageCount: thread.messages.length },
    });
  }

  async appendEvent(threadId: string, eventWithoutSeq: PendingStoredThreadEvent): Promise<StoredThreadEvent> {
    const safeThreadId = assertThreadEventTargets(threadId, [eventWithoutSeq]);
    await this.ensureReady();
    return this.enqueueThreadWrite(safeThreadId, () => this.appendEventUnlocked(safeThreadId, eventWithoutSeq));
  }

  async appendEvents(
    threadId: string,
    eventsWithoutSeq: readonly PendingStoredThreadEvent[],
    acceptsThread?: ThreadEventBatchGuard,
  ): Promise<StoredThreadEvent[]> {
    const safeThreadId = assertThreadEventTargets(threadId, eventsWithoutSeq);
    await this.ensureReady();
    return this.enqueueThreadWrite(
      safeThreadId,
      () => this.appendEventsUnlocked(safeThreadId, eventsWithoutSeq, acceptsThread),
    );
  }

  async commitContextCompaction(threadId: string, expected: ContextWindowSnapshot, event: PendingContextCompactionEvent, options?: ContextCompactionCommitOptions): Promise<StoredThreadEvent | null> {
    const id = assertSafeRuntimeId(threadId, 'Thread id');
    if (event.threadId !== id) throw new Error('Runtime event thread id does not match its storage thread.');
    await this.ensureReady();
    return this.enqueueThreadWrite(id, async () => {
      const current = this.threadCache.get(id) ?? this.loadThread(id);
      if (options?.signal?.aborted || !current || (expected.mutationSeq !== undefined && expected.mutationSeq !== (current.contextBudgetInvalidatedAtSeq ?? 0))
        || !contextWindowMatches(current.messages, expected) || options?.acceptsWindow?.(current.messages) === false) return null;
      // No await between validation and the transaction's projection read. All mutations share this queue.
      return this.appendEventUnlocked(id, { ...event, payload: { ...event.payload, sourceMessageIds: expected.messageIds } });
    });
  }

  async listEvents(threadId: string, sinceSeq = 0, filter?: ThreadEventFilter): Promise<StoredThreadEvent[]> {
    const safeThreadId = assertSafeRuntimeId(threadId, 'Thread id');
    await this.ensureReady();
    this.assertOwnership();
    const afterSeq = Math.max(0, Math.floor(sinceSeq));
    return filter
      ? readFilteredThreadEvents(this.requireDatabase(), safeThreadId, afterSeq, filter)
      : readAllThreadEvents(this.requireDatabase(), safeThreadId, afterSeq);
  }

  async readEventPage(threadId: string, query: ThreadEventPageQuery): Promise<StoredThreadEvent[]> {
    const safeThreadId = assertSafeRuntimeId(threadId, 'Thread id');
    await this.ensureReady();
    this.assertOwnership();
    return readThreadEventPage(this.requireDatabase(), safeThreadId, query);
  }

  async replayEvents(threadId: string, sinceSeq = 0) {
    const safeThreadId = assertSafeRuntimeId(threadId, 'Thread id');
    await this.ensureReady();
    this.assertOwnership();
    const requestedSinceSeq = Math.max(0, Math.floor(sinceSeq));
    const state = readEventArchiveState(this.requireDatabase(), safeThreadId);
    const retainedFromSeq = state.archivedThroughSeq + 1;
    const requiresResync = requestedSinceSeq < retainedFromSeq - 1;
    return {
      events: requiresResync ? [] : readHotThreadEvents(this.requireDatabase(), safeThreadId, requestedSinceSeq),
      latestSeq: state.lastSeq,
      retainedFromSeq,
      requiresResync,
    };
  }

  private async initialize(): Promise<void> {
    await mkdir(this.dataDir, { recursive: true });
    // Resolve node:sqlite from Node so Vitest and bundled CJS do not treat it as an npm package.
    const { DatabaseSync: SqliteDatabase } = loadNodeSqlite();
    const database = new SqliteDatabase(this.databasePath, {
      enableForeignKeyConstraints: true,
      enableDoubleQuotedStringLiterals: false,
    });
    this.database = database;
    try {
      database.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA busy_timeout = 5000;
        PRAGMA foreign_keys = ON;
        PRAGMA temp_store = MEMORY;
      `);
      registerSqliteThreadSearch(database);
      const existing = numberColumn(database.prepare('PRAGMA user_version').get(), 'user_version') > 0;
      if (existing) await this.acquireOwnership();
      ensureSqliteThreadSchema(database);
      if (!existing) await this.acquireOwnership();
      this.startLeaseHeartbeat();
      await this.importLegacyJsonStore();
    } catch (error) {
      this.stopLeaseHeartbeat();
      this.releaseOwnership();
      database.close();
      this.database = null;
      throw error;
    }
  }

  private async importLegacyJsonStore(): Promise<void> {
    const database = this.requireDatabase();
    const imported = database.prepare('SELECT value FROM store_metadata WHERE key = ?').get(LEGACY_IMPORT_KEY);
    if (imported) return;
    const count = numberColumn(database.prepare('SELECT COUNT(*) AS count FROM threads').get(), 'count');
    if (count !== 0) {
      throw new Error('SQLite thread store contains data but has no completed legacy import marker.');
    }

    // Read and validate everything before the transaction so a malformed legacy thread cannot create a partial database.
    const records = await readLegacyJsonThreads(this.dataDir);
    const duplicateSequenceRecoveries = records.flatMap((record) =>
      record.duplicateSequenceRecoveries.map((recovery) => ({ threadId: record.thread.id, ...recovery })),
    );
    this.withWriteTransaction(() => {
      for (const record of records) {
        insertThreadProjection(this.requireDatabase(), record.thread, record.thread.lastSeq);
        for (const event of record.events) insertRuntimeEvent(this.requireDatabase(), event);
      }
      database.prepare('INSERT INTO store_metadata(key, value) VALUES (?, ?)').run(
        LEGACY_IMPORT_KEY,
        JSON.stringify({
          completedAt: this.clock.now().toISOString(),
          duplicateSequenceRecoveries,
          threadCount: records.length,
        }),
      );
    });
    if (duplicateSequenceRecoveries.length) {
      console.warn(
        `[runtime storage] Recovered ${duplicateSequenceRecoveries.length} duplicate legacy event sequence(s) `
        + 'using the last writer confirmed by a later checkpoint; source JSONL files were preserved.',
      );
    }
  }

  private async enqueueThreadMutation(
    threadId: string,
    event: PendingStoredThreadEvent,
  ): Promise<RuntimeThread> {
    await this.appendEvent(threadId, event);
    const thread = await this.getThread(threadId);
    if (!thread) throw new Error(`Thread not found: ${threadId}`);
    return thread;
  }

  private async appendEventUnlocked(
    threadId: string,
    eventWithoutSeq: PendingStoredThreadEvent,
  ): Promise<StoredThreadEvent> {
    const events = await this.appendEventsUnlocked(threadId, [eventWithoutSeq]);
    const event = events[0];
    if (!event) throw new Error(`Unable to persist runtime event for thread: ${threadId}`);
    return event;
  }

  private async appendEventsUnlocked(
    threadId: string,
    eventsWithoutSeq: readonly PendingStoredThreadEvent[],
    acceptsThread?: ThreadEventBatchGuard,
  ): Promise<StoredThreadEvent[]> {
    this.throwIfFailed();
    if (!eventsWithoutSeq.length) return [];
    // Event reducers use copy-on-write. Keep the internal projection here; public reads still clone.
    const current = this.threadCache.get(threadId) ?? this.loadThread(threadId);
    if (!current) throw new Error(`Thread not found: ${threadId}`);
    if (acceptsThread && !acceptsThread(current)) return [];
    const delayedCheckpoint = eventsWithoutSeq.every((event) => eventCanUseDelayedCheckpoint(
      { ...event, seq: current.lastSeq + 1 } as StoredThreadEvent,
    ));
    let events: StoredThreadEvent[] = [];
    let nextThread: RuntimeThread | null = null;

    this.withWriteTransaction(() => {
      const row = this.requireDatabase().prepare('SELECT last_seq FROM threads WHERE id = ?').get(threadId);
      if (!row) throw new Error(`Thread not found: ${threadId}`);
      const persistedLastSeq = numberColumn(row, 'last_seq');
      if (persistedLastSeq !== current.lastSeq) {
        throw new Error(`Thread cache is stale for ${threadId}: cached ${current.lastSeq}, persisted ${persistedLastSeq}.`);
      }
      let projected = current;
      events = eventsWithoutSeq.map((eventWithoutSeq, index) => {
        const event = {
          ...eventWithoutSeq,
          seq: persistedLastSeq + index + 1,
        } as StoredThreadEvent;
        projected = applyRuntimeEventToThread(projected, event);
        insertRuntimeEvent(this.requireDatabase(), event);
        return event;
      });
      nextThread = projected;
      updateThreadProjection(
        this.requireDatabase(),
        nextThread,
        delayedCheckpoint ? null : nextThread.lastSeq,
        persistedLastSeq,
      );
      if (!delayedCheckpoint) this.syncCheckpointParts(nextThread);
    });

    if (!events.length || !nextThread) throw new Error(`Unable to persist runtime events for thread: ${threadId}`);
    this.threadCache.set(threadId, nextThread);
    if (!delayedCheckpoint) {
      this.checkpointCache.set(threadId, nextThread);
      this.cancelCheckpoint(threadId);
    }
    // Archiving is maintenance, not part of the event commit. Keeping it on the
    // checkpoint queue prevents compression work from delaying lifecycle publication.
    this.scheduleCheckpoint(threadId);
    return events;
  }

  private loadThread(threadId: string): RuntimeThread | null {
    const row = this.requireDatabase().prepare(`
      SELECT snapshot_json, snapshot_seq, last_seq, message_index_seq, snapshot_format
      FROM threads
      WHERE id = ?
    `).get(threadId);
    if (!row) return null;

    const snapshotSeq = numberColumn(row, 'snapshot_seq');
    const lastSeq = numberColumn(row, 'last_seq');
    let snapshot: RuntimeThread;
    try {
      snapshot = readThreadCheckpoint(
        this.requireDatabase(), threadId, stringColumn(row, 'snapshot_json'), numberColumn(row, 'snapshot_format'),
      );
    } catch (error) {
      throw new Error(`Invalid SQLite thread snapshot JSON: ${threadId}`, { cause: error });
    }
    assertThreadSnapshot(snapshot, threadId);
    if (snapshot.lastSeq !== snapshotSeq || snapshotSeq > lastSeq) {
      throw new Error(`Invalid SQLite thread checkpoint sequence: ${threadId}`);
    }

    const partitioned = numberColumn(row, 'snapshot_format') === 2;
    if (partitioned) {
      if (numberColumn(row, 'message_index_seq') !== snapshotSeq) throw new Error(`Invalid SQLite message checkpoint: ${threadId}`);
      this.checkpointCache.set(threadId, snapshot);
    }
    const normalized = normalizeThreadSnapshot(snapshot);
    let thread = normalized.thread;
    const events = readAllThreadEvents(this.requireDatabase(), threadId, snapshotSeq);
    let expectedSeq = snapshotSeq + 1;
    for (const event of events) {
      if (event.seq !== expectedSeq) throw new Error(`Invalid SQLite runtime event sequence for ${threadId}: ${event.seq}`);
      thread = applyRuntimeEventToThread(thread, event);
      expectedSeq += 1;
    }
    if (thread.lastSeq !== lastSeq) throw new Error(`SQLite thread snapshot/event tail does not reach last_seq for ${threadId}.`);
    const replayNormalized = normalizeThreadAfterEventReplay(thread);
    // Compact display-only legacy fields on demand. Do not force a database rewrite on open;
    // the ordinary checkpoint path can persist changed message rows after a later mutation.
    thread = projectThreadFilePreviews(hydrateMessageCompletionTimesFromEvents(replayNormalized.thread, events), 'storage');
    this.threadCache.set(threadId, thread);
    if (!partitioned || normalized.changed || replayNormalized.changed || events.length) {
      if (normalized.changed || replayNormalized.changed) this.checkpointCache.delete(threadId);
      this.withWriteTransaction(() => {
        if (!partitioned) compressLegacyThreadEvents(this.requireDatabase(), threadId);
        this.syncCheckpointParts(thread);
        updateThreadProjection(this.requireDatabase(), thread, thread.lastSeq, thread.lastSeq);
        this.archiveTransientEvents(thread);
      });
      this.checkpointCache.set(threadId, thread);
    }
    return thread;
  }

  private syncCheckpointParts(thread: RuntimeThread): void {
    const previous = this.checkpointCache.get(thread.id);
    if (previous) syncMessageIndex(this.requireDatabase(), previous, thread);
    else {
      replaceMessageIndex(this.requireDatabase(), thread);
      this.requireDatabase().prepare('UPDATE threads SET message_index_seq = ? WHERE id = ?')
        .run(thread.lastSeq, thread.id);
    }
    syncTurnCheckpoints(this.requireDatabase(), previous, thread);
  }

  private archiveTransientEvents(thread: RuntimeThread): void {
    archiveTransientEvents(
      this.requireDatabase(),
      thread.id,
      thread.lastSeq,
      this.eventRetentionLimit,
    );
  }

  private persistCachedThreadUnlocked(threadId: string): void {
    const thread = this.threadCache.get(threadId);
    if (!thread) return;
    this.withWriteTransaction(() => {
      if (this.checkpointCache.get(threadId)?.lastSeq !== thread.lastSeq) {
        this.syncCheckpointParts(thread);
        updateThreadProjection(this.requireDatabase(), thread, thread.lastSeq, thread.lastSeq);
      }
      this.archiveTransientEvents(thread);
    });
    this.checkpointCache.set(threadId, thread);
  }

  private scheduleCheckpoint(threadId: string): void {
    if (this.checkpointTimers.has(threadId)) return;
    const timer = setTimeout(() => {
      this.checkpointTimers.delete(threadId);
      const task = this.enqueueThreadWrite(threadId, async () => this.persistCachedThreadUnlocked(threadId));
      this.checkpointTasks.add(task);
      void task.then(
        () => this.checkpointTasks.delete(task),
        (error) => {
          this.checkpointTasks.delete(task);
          this.checkpointFailure = toError(error);
        },
      );
    }, this.checkpointDelayMs);
    timer.unref();
    this.checkpointTimers.set(threadId, timer);
  }

  private cancelCheckpoint(threadId: string): void {
    const timer = this.checkpointTimers.get(threadId);
    if (timer) clearTimeout(timer);
    this.checkpointTimers.delete(threadId);
  }

  private async flushCheckpoints(): Promise<void> {
    const pendingThreadIds = [...this.checkpointTimers.keys()];
    for (const timer of this.checkpointTimers.values()) clearTimeout(timer);
    this.checkpointTimers.clear();
    const flushes = pendingThreadIds.map((threadId) =>
      this.enqueueThreadWrite(threadId, async () => this.persistCachedThreadUnlocked(threadId)),
    );
    await Promise.all([...this.checkpointTasks, ...flushes]);
    this.throwIfFailed();
  }

  private async requireThread(threadId: string): Promise<RuntimeThread> {
    const thread = await this.getThread(threadId);
    if (!thread) throw new Error(`Thread not found: ${threadId}`);
    return thread;
  }

  private async enqueueThreadWrite<T>(threadId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.threadWriteQueues.get(threadId) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(task);
    const queue = run.then(() => undefined, () => undefined);
    this.threadWriteQueues.set(threadId, queue);
    try {
      return await run;
    } finally {
      if (this.threadWriteQueues.get(threadId) === queue) this.threadWriteQueues.delete(threadId);
    }
  }

  private async acquireOwnership(): Promise<void> {
    const waitDeadline = Date.now() + this.ownershipWaitMs;
    for (;;) {
      try {
        this.acquireOwnershipOnce();
        return;
      } catch (error) {
        if (!(error instanceof RuntimeStorageInUseError) || this.ownershipWaitMs === 0) throw error;

        const remainingWaitMs = waitDeadline - Date.now();
        if (remainingWaitMs <= 0) throw error;
        const remainingLeaseMs = error.leaseExpiresAt - this.clock.now().getTime();
        await delay(Math.min(remainingWaitMs, Math.max(25, remainingLeaseMs + 25)));
      }
    }
  }

  private acquireOwnershipOnce(): void {
    const database = this.requireDatabase();
    const now = this.clock.now().getTime();
    let acquiredFenceToken = 1;
    withTransaction(database, () => {
      const row = database.prepare(`
        SELECT owner_id, fence_token, lease_expires_at
        FROM runtime_owner
        WHERE slot = 1
      `).get();
      if (!row) {
        database.prepare(`
          INSERT INTO runtime_owner(slot, owner_id, fence_token, lease_expires_at)
          VALUES (1, ?, 1, ?)
        `).run(this.ownerId, now + this.leaseTtlMs);
        return;
      }
      const leaseExpiresAt = numberColumn(row, 'lease_expires_at');
      if (leaseExpiresAt > now) throw new RuntimeStorageInUseError(this.databasePath, leaseExpiresAt);
      acquiredFenceToken = numberColumn(row, 'fence_token') + 1;
      database.prepare(`
        UPDATE runtime_owner
        SET owner_id = ?, fence_token = ?, lease_expires_at = ?
        WHERE slot = 1
      `).run(this.ownerId, acquiredFenceToken, now + this.leaseTtlMs);
    });
    this.fenceToken = acquiredFenceToken;
  }

  private startLeaseHeartbeat(): void {
    const timer = setInterval(() => {
      try {
        this.withWriteTransaction(() => undefined);
      } catch (error) {
        this.ownershipFailure = toError(error);
        this.stopLeaseHeartbeat();
      }
    }, this.leaseHeartbeatMs);
    timer.unref();
    this.leaseTimer = timer;
  }

  private stopLeaseHeartbeat(): void {
    if (this.leaseTimer) clearInterval(this.leaseTimer);
    this.leaseTimer = null;
  }

  private releaseOwnership(): void {
    const database = this.database;
    const fenceToken = this.fenceToken;
    if (!database || fenceToken === null) return;
    try {
      withTransaction(database, () => {
        database.prepare(`
          DELETE FROM runtime_owner
          WHERE slot = 1 AND owner_id = ? AND fence_token = ?
        `).run(this.ownerId, fenceToken);
      });
    } catch {
      // Expiry still allows a new owner to fence this process after an unclean close.
    } finally {
      this.fenceToken = null;
    }
  }

  private assertOwnership(): void {
    this.throwIfFailed();
    const fenceToken = this.fenceToken;
    if (fenceToken === null) throw new Error('Runtime storage ownership has not been acquired.');
    const row = this.requireDatabase().prepare(`
      SELECT owner_id, fence_token
      FROM runtime_owner
      WHERE slot = 1
    `).get();
    if (!row || stringColumn(row, 'owner_id') !== this.ownerId || numberColumn(row, 'fence_token') !== fenceToken) {
      const error = new Error('Runtime storage ownership was lost to another process.');
      this.ownershipFailure = error;
      throw error;
    }
  }

  private withWriteTransaction<T>(operation: () => T): T {
    this.throwIfFailed();
    const database = this.requireDatabase();
    const fenceToken = this.fenceToken;
    if (fenceToken === null) throw new Error('Runtime storage ownership has not been acquired.');
    return withTransaction(database, () => {
      const refreshed = database.prepare(`
        UPDATE runtime_owner
        SET lease_expires_at = ?
        WHERE slot = 1 AND owner_id = ? AND fence_token = ?
      `).run(this.clock.now().getTime() + this.leaseTtlMs, this.ownerId, fenceToken);
      if (changedRows(refreshed) !== 1) {
        const error = new Error('Runtime storage ownership was lost to another process.');
        this.ownershipFailure = error;
        throw error;
      }
      return operation();
    });
  }

  private async ensureReady(): Promise<void> {
    await this.recover();
    this.throwIfFailed();
  }

  private throwIfFailed(): void {
    if (this.closed) throw new Error('SQLite thread store is closed.');
    if (this.ownershipFailure) throw this.ownershipFailure;
    if (this.checkpointFailure) throw this.checkpointFailure;
  }

  private requireDatabase(): DatabaseSync {
    if (!this.database) throw new Error('SQLite thread store is not initialized.');
    return this.database;
  }
}

function withTransaction<T>(database: DatabaseSync, operation: () => T): T {
  database.exec('BEGIN IMMEDIATE');
  try {
    const result = operation();
    database.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      database.exec('ROLLBACK');
    } catch {
      // Preserve the original transaction failure.
    }
    throw error;
  }
}

function delay(delayMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function loadNodeSqlite(): typeof import('node:sqlite') {
  const sqlite = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite') | undefined;
  if (!sqlite) throw new Error('This runtime does not provide the required node:sqlite module.');
  return sqlite;
}
