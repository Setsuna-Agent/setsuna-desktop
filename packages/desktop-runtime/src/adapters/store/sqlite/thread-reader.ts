import type { RuntimeFileChangePreviewInput, RuntimeMessage, RuntimeMessagePage, RuntimeMessagePageQuery, RuntimeThread } from '@setsuna-desktop/contracts';
import { projectFileChangePreview } from '@setsuna-desktop/contracts';
import type { DatabaseSync } from 'node:sqlite';
import { assertSafeRuntimeId } from '../../../security/runtime-id.js';
import { projectThreadPage, threadMessagePage, threadMessagePageBounds } from '../sqlite-thread-projections.js';
import {
  cloneThread, normalizeThreadAfterEventReplay, normalizeThreadSnapshot,
  projectRuntimeThreadSamplingState, projectRuntimeTurnActivity,
} from '../thread-store-state.js';
import { readCheckpointTranscript, readCompleteCheckpointHeader, restoreCheckpointApprovalPreviews } from './checkpoints.js';
import { decodeSqliteJson } from './json.js';
import { numberColumn, stringColumn } from '../sqlite-thread-row.js';
import type { RuntimeThreadMetadata } from '../../../ports/thread-store.js';
import { checkpointRecoveryState, isCheckpointRecoveryState } from './recovery-state.js';

/** Read projections share the store's lease and full-thread cache, but never cache partial threads. */
export class SqliteThreadReader {
  constructor(private readonly host: {
    withDatabase<T>(operation: (database: DatabaseSync) => T): Promise<T>;
    cached(threadId: string): RuntimeThread | undefined;
    load(threadId: string): RuntimeThread | null;
    write(operation: () => void): void;
  }) {}

  getThread(threadId: string) {
    return this.read(threadId, () => {
      const thread = this.fullThread(threadId);
      return thread ? cloneThread(thread) : null;
    });
  }

  projectThread<T>(threadId: string, select: (thread: Readonly<RuntimeThread>) => T) {
    return this.read(threadId, () => {
      const thread = this.fullThread(threadId);
      return thread ? structuredClone(select(thread)) : null;
    });
  }

  getFileChangePreview(threadId: string, input: RuntimeFileChangePreviewInput) {
    return this.read(threadId, () => {
      const thread = this.fullThread(threadId);
      return thread ? structuredClone(projectFileChangePreview(thread.messages, input)) : null;
    });
  }

  getThreadMetadata(threadId: string): Promise<RuntimeThreadMetadata | null> {
    return this.read(threadId, (database) => {
      const cached = this.host.cached(threadId);
      if (cached) return {
        id: cached.id, createdAt: cached.createdAt, projectId: cached.projectId,
        workspaceId: cached.workspaceId, lastSeq: cached.lastSeq, featureId: cached.featureId, origin: cached.origin,
      };
      const row = database.prepare('SELECT id, created_at, project_id, workspace_id, last_seq, feature_id, origin_json FROM threads WHERE id = ?').get(threadId);
      return row ? {
        id: stringColumn(row, 'id'), createdAt: stringColumn(row, 'created_at'),
        featureId: row.feature_id === null ? undefined : stringColumn(row, 'feature_id'),
        origin: row.origin_json === null ? undefined : decodeSqliteJson<RuntimeThread['origin']>(row.origin_json),
        projectId: row.project_id === null ? undefined : stringColumn(row, 'project_id'),
        workspaceId: row.workspace_id === null ? undefined : stringColumn(row, 'workspace_id'),
        lastSeq: numberColumn(row, 'last_seq'),
      } : null;
    });
  }

  getSamplingState(threadId: string) {
    return this.read(threadId, (database) => projectRuntimeThreadSamplingState(this.transcript(database, threadId)));
  }

  getActiveTurnIds(threadId: string) {
    return this.read(threadId, (database) => this.recovery(database, threadId).activeTurnIds);
  }

  getGeneratedImageAssetIds(threadId: string) {
    return this.read(threadId, (database) => this.recovery(database, threadId).generatedImageAssetIds);
  }

  getTurnActivity(threadId: string, turnId: string) {
    return this.read(threadId, () => {
      const thread = this.fullThread(threadId);
      return thread ? projectRuntimeTurnActivity(thread, turnId) : null;
    });
  }

  getThreadPage(threadId: string, query: RuntimeMessagePageQuery = {}) {
    return this.read(threadId, () => {
      const thread = this.fullThread(threadId);
      return thread ? cloneThread(projectThreadPage(thread, query)) : null;
    });
  }

  listMessages(threadId: string, query: RuntimeMessagePageQuery = {}): Promise<RuntimeMessagePage> {
    return this.read(threadId, (database) => {
      const cached = this.host.cached(threadId);
      if (cached) return threadMessagePage(cached.messages, query);
      const page = readCheckpointMessagePage(database, threadId, query);
      if (page) return page;
      const thread = this.transcript(database, threadId);
      if (!thread) throw new Error(`Thread not found: ${threadId}`);
      return threadMessagePage(thread.messages, query);
    });
  }

  private async read<T>(threadId: string, operation: (database: DatabaseSync) => T): Promise<T> {
    assertSafeRuntimeId(threadId, 'Thread id');
    return this.host.withDatabase(operation);
  }

  private fullThread(threadId: string) { return this.host.cached(threadId) ?? this.host.load(threadId); }

  private transcript(database: DatabaseSync, threadId: string) {
    return this.host.cached(threadId) ?? readCheckpointTranscript(database, threadId) ?? this.host.load(threadId);
  }

  private recovery(database: DatabaseSync, threadId: string) {
    const cached = this.host.cached(threadId);
    if (cached) return checkpointRecoveryState(cached);
    const checkpoint = readCompleteCheckpointHeader(database, threadId);
    if (isCheckpointRecoveryState(checkpoint?.recovery)) return checkpoint.recovery;
    const thread = this.transcript(database, threadId);
    const recovery = checkpointRecoveryState(thread);
    if (thread) this.host.write(() => {
      // Backfill only this derived summary. Preserve legacy message rows and never advance a stale checkpoint.
      database.prepare(`
        UPDATE threads SET snapshot_json = json_set(snapshot_json, '$.recovery', json(?))
        WHERE id = ? AND snapshot_format = 2 AND snapshot_seq = ? AND last_seq = ?
      `).run(JSON.stringify(recovery), threadId, thread.lastSeq, thread.lastSeq);
    });
    return recovery;
  }
}

function readCheckpointMessagePage(database: DatabaseSync, threadId: string, query: RuntimeMessagePageQuery): RuntimeMessagePage | null {
  const checkpoint = readCompleteCheckpointHeader(database, threadId);
  if (!checkpoint) return null;
  const total = checkpoint.messageCount;
  const anchor = query.beforeMessageId && database.prepare(
    'SELECT message_index FROM thread_messages WHERE thread_id = ? AND message_id = ?',
  ).get(threadId, query.beforeMessageId)?.message_index;
  const { before, start } = threadMessagePageBounds(total, query, typeof anchor === 'number' ? anchor : undefined);
  const messages = database.prepare(`
    SELECT message_json FROM thread_messages
    WHERE thread_id = ? AND message_index >= ? AND message_index < ? ORDER BY message_index
  `).all(threadId, start, before).map((row) => decodeSqliteJson<RuntimeMessage>(row.message_json));
  if (messages.length !== before - start) throw new Error(`Incomplete SQLite message checkpoint: ${threadId}`);
  // Legacy phase inference may need messages outside this page; rejected tools may belong
  // to a cancelled turn. Use the complete transcript for those migrations, never infer locally.
  const pageThread = { ...checkpoint.thread, messages, turns: [] };
  if (messages.some((message) => message.toolRuns?.some((run) => run.status === 'rejected'))
    || normalizeThreadSnapshot(pageThread).changed || normalizeThreadAfterEventReplay(pageThread).changed) return null;
  restoreCheckpointApprovalPreviews(database, threadId, messages, checkpoint.thread.lastSeq);
  return { messages, nextBefore: start > 0 ? start : null, total };
}
