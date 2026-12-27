import type { RuntimeMessage, RuntimeModelRequestStepSnapshot, RuntimeThread, RuntimeThreadTurn, RuntimeToolRun, StoredThreadEvent } from '@setsuna-desktop/contracts';
import type { DatabaseSync } from 'node:sqlite';
import { readFilteredThreadEvents } from '../sqlite-thread-event-reader.js';
import { numberColumn, stringColumn } from '../sqlite-thread-row.js';
import { assertThreadSnapshot, normalizeThreadAfterEventReplay, normalizeThreadSnapshot } from '../thread-store-state.js';
import { decodeSqliteJson, encodeSqliteJson } from './json.js';
import { checkpointRecoveryState } from './recovery-state.js';

type TurnCheckpoint = { turn: RuntimeThreadTurn; stepCount?: number };
type ThreadCheckpoint = { thread: RuntimeThread; messageCount: number; turnCount: number; recovery?: unknown };

/** The checkpoint header contains small thread state; ordered messages and turns live in rows. */
export function threadCheckpointHeader(thread: RuntimeThread): string {
  return JSON.stringify({
    thread: { ...thread, messages: [], turns: thread.turns ? [] : undefined },
    messageCount: thread.messages.length,
    turnCount: thread.turns?.length ?? 0,
    recovery: checkpointRecoveryState(thread),
  });
}

export function readThreadCheckpoint(
  database: DatabaseSync,
  threadId: string,
  json: string,
  format: number,
): RuntimeThread {
  return readCheckpoint(database, threadId, json, format, true);
}

/** Read message/activity state without restoring model request diagnostics or populating the full-thread cache. */
export function readCheckpointTranscript(database: DatabaseSync, threadId: string): RuntimeThread | null {
  const checkpoint = readCompleteCheckpointHeader(database, threadId);
  if (!checkpoint) return null;
  const thread = readCheckpoint(database, threadId, JSON.stringify(checkpoint), 2, false);
  return normalizeThreadAfterEventReplay(normalizeThreadSnapshot(thread).thread).thread;
}

/** Null requires the normal migration/replay path; a header is usable only at the current watermark. */
export function readCompleteCheckpointHeader(database: DatabaseSync, threadId: string): ThreadCheckpoint | null {
  const row = database.prepare(`
    SELECT snapshot_json, snapshot_seq, last_seq, message_index_seq, snapshot_format
    FROM threads WHERE id = ?
  `).get(threadId);
  if (!row) return null;
  const snapshotSeq = numberColumn(row, 'snapshot_seq');
  // Legacy snapshots still need migration; an uncheckpointed tail must use normal event replay.
  if (numberColumn(row, 'snapshot_format') !== 2 || snapshotSeq !== numberColumn(row, 'last_seq')) return null;
  if (numberColumn(row, 'message_index_seq') !== snapshotSeq) throw new Error(`Invalid SQLite message checkpoint: ${threadId}`);
  const checkpoint = JSON.parse(stringColumn(row, 'snapshot_json')) as ThreadCheckpoint;
  assertThreadSnapshot(checkpoint.thread, threadId);
  if (checkpoint.thread.lastSeq !== snapshotSeq) throw new Error(`Invalid SQLite thread checkpoint sequence: ${threadId}`);
  if (!Number.isInteger(checkpoint.messageCount) || checkpoint.messageCount < 0
    || !Number.isInteger(checkpoint.turnCount) || checkpoint.turnCount < 0) throw new Error(`Invalid SQLite checkpoint counts: ${threadId}`);
  return checkpoint;
}

function readCheckpoint(
  database: DatabaseSync,
  threadId: string,
  json: string,
  format: number,
  includeStepSnapshots: boolean,
): RuntimeThread {
  if (format === 1) {
    const thread = JSON.parse(json) as RuntimeThread;
    restoreCheckpointApprovalPreviews(database, threadId, thread.messages, thread.lastSeq);
    return thread;
  }
  if (format !== 2) throw new Error(`Unsupported SQLite checkpoint format: ${format}`);
  const { thread, messageCount, turnCount } = JSON.parse(json) as {
    thread: RuntimeThread; messageCount: number; turnCount: number;
  };
  thread.messages = database.prepare(`
    SELECT message_json FROM thread_messages WHERE thread_id = ? ORDER BY message_index
  `).all(threadId).map((row) => decodeSqliteJson<RuntimeThread['messages'][number]>(row.message_json));
  if (thread.turns) {
    // Without the step index SQLite can scan the entire thread's event range once per old turn.
    const readSteps = includeStepSnapshots ? database.prepare(`
      SELECT event_json FROM runtime_events INDEXED BY runtime_events_steps_idx
      WHERE thread_id = ? AND type = 'turn.step_snapshot' AND turn_id = ? AND seq <= ?
      ORDER BY seq
    `) : null;
    let messageIds: Map<string, string> | undefined;
    thread.turns = database.prepare(`
      SELECT turn_json FROM thread_turn_checkpoints WHERE thread_id = ? ORDER BY turn_index
    `).all(threadId).map((row) => {
      const { turn, stepCount } = decodeSqliteJson<TurnCheckpoint>(row.turn_json);
      if (readSteps && stepCount !== undefined) {
        turn.stepSnapshots = [];
        for (const eventRow of readSteps.iterate(threadId, turn.id, thread.lastSeq)) {
          const event = decodeSqliteJson<StoredThreadEvent>(eventRow.event_json);
          if (event.type !== 'turn.step_snapshot') throw new Error('Invalid SQLite step snapshot event.');
          messageIds ??= new Map(thread.messages.map(message => [message.id, message.id]));
          reuseMessageIds(event.payload.snapshot, messageIds);
          turn.stepSnapshots.push({ createdAt: event.createdAt, snapshot: event.payload.snapshot });
        }
        if (turn.stepSnapshots.length !== stepCount) throw new Error(`Incomplete SQLite step history for ${threadId}:${turn.id}`);
      }
      return turn;
    });
  }
  if (thread.messages.length !== messageCount || (thread.turns?.length ?? 0) !== turnCount) {
    throw new Error(`Incomplete SQLite checkpoint for ${threadId}`);
  }
  restoreCheckpointApprovalPreviews(database, threadId, thread.messages, thread.lastSeq);
  return thread;
}

/** JSON decodes every reference separately. Share immutable IDs with the transcript, keeping synthetic and deleted IDs intact. */
function reuseMessageIds(snapshot: RuntimeModelRequestStepSnapshot, ids: ReadonlyMap<string, string>): void {
  for (const list of [snapshot.conversationMessageIds, snapshot.messageIds, snapshot.inputMessageIds]) {
    if (!list) continue;
    for (let index = 0; index < list.length; index++) {
      const id = list[index]!;
      list[index] = ids.get(id) ?? id;
    }
  }
}

/** Older checkpoints kept only the last tool preview. Recover the original request for affected turns on read. */
export function restoreCheckpointApprovalPreviews(
  database: DatabaseSync, threadId: string, messages: RuntimeMessage[], throughSeq: number,
): void {
  const missing = new Map<string, Map<string, RuntimeToolRun>>();
  for (const message of messages) {
    if (!message.turnId || !message.toolRuns) continue;
    for (const run of message.toolRuns) {
      if (!run.approvalId || run.approvalArgumentsPreview !== undefined) continue;
      let requests = missing.get(message.turnId);
      if (!requests) {
        requests = new Map();
        missing.set(message.turnId, requests);
      }
      requests.set(run.approvalId, run);
    }
  }
  for (const [turnId, requests] of missing) {
    for (const event of readFilteredThreadEvents(database, threadId, 0, { turnId, types: ['approval.requested'] })) {
      if (event.type !== 'approval.requested' || event.seq > throughSeq) continue;
      const approval = event.payload.approval;
      const run = requests.get(approval.id);
      if (run?.id === approval.toolCallId) run.approvalArgumentsPreview = approval.argumentsPreview;
    }
  }
}

/** Copy-on-write identities let a checkpoint leave all unchanged historical turns untouched. */
export function syncTurnCheckpoints(
  database: DatabaseSync,
  previous: RuntimeThread | undefined,
  next: RuntimeThread,
): void {
  const previousTurns = previous?.turns ?? [];
  const turns = next.turns ?? [];
  const samePrefix = previous !== undefined && previousTurns.length <= turns.length
    && previousTurns.every((turn, index) => turn.id === turns[index]?.id);
  if (!samePrefix) database.prepare('DELETE FROM thread_turn_checkpoints WHERE thread_id = ?').run(next.id);
  const upsert = database.prepare(`
    INSERT INTO thread_turn_checkpoints(thread_id, turn_index, turn_id, turn_json) VALUES (?, ?, ?, ?)
    ON CONFLICT(thread_id, turn_index) DO UPDATE SET turn_id = excluded.turn_id, turn_json = excluded.turn_json
  `);
  for (const [index, turn] of turns.entries()) {
    if (samePrefix && turn === previousTurns[index]) continue;
    const checkpoint: TurnCheckpoint = { turn };
    if (turn.stepSnapshots?.length) {
      const row = database.prepare(`
        SELECT COUNT(*) AS count FROM runtime_events INDEXED BY runtime_events_steps_idx
        WHERE thread_id = ? AND type = 'turn.step_snapshot' AND turn_id = ? AND seq <= ?
      `).get(next.id, turn.id, next.lastSeq);
      // Some legacy snapshots predate their event log. Keep those inline until a lossless
      // event reference is available; ordinary steps have only one durable payload.
      if (Number(row?.count) === turn.stepSnapshots.length) {
        checkpoint.turn = { ...turn, stepSnapshots: undefined };
        checkpoint.stepCount = turn.stepSnapshots.length;
      }
    }
    upsert.run(next.id, index, turn.id, encodeSqliteJson(checkpoint));
  }
}
