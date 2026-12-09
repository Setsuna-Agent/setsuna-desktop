import type {
  StoredThreadEvent,
  RuntimeThread,
  RuntimeThreadMemoryMode,
  RuntimeThreadSummary,
} from '@setsuna-desktop/contracts';
import {
  normalizeLegacyAssistantPhases,
  normalizeRuntimeMessageProviderMetadata,
  projectThreadFilePreviews,
} from '@setsuna-desktop/contracts';
import type { RuntimeThreadSamplingState, RuntimeTurnActivityProjection } from '../../ports/thread-store.js';
import { assertSafeRuntimeId } from '../../security/runtime-id.js';

export const DEFAULT_THREAD_MEMORY_MODE: RuntimeThreadMemoryMode = 'enabled';
export const DEFAULT_THREAD_KIND: NonNullable<RuntimeThreadSummary['kind']> = 'regular';

export function optionalSafeRuntimeId(value: string | undefined, label: string): string | undefined {
  const normalized = value?.trim();
  return normalized ? assertSafeRuntimeId(normalized, label) : undefined;
}

export function assertThreadSnapshot(thread: RuntimeThread, expectedThreadId: string): void {
  if (
    !thread
    || thread.id !== expectedThreadId
    || !Array.isArray(thread.messages)
    || !Number.isInteger(thread.lastSeq)
    || thread.lastSeq < 0
  ) {
    throw new Error(`Invalid thread snapshot: ${expectedThreadId}`);
  }
}

export function cloneThread(thread: RuntimeThread): RuntimeThread {
  return structuredClone(thread);
}

/** Model request diagnostics belong to full thread reads, not sampling input. */
export function projectRuntimeThreadSamplingState(thread: RuntimeThread | null): RuntimeThreadSamplingState | null {
  if (!thread) return null;
  const { messages, kind, contextBudgetInvalidatedAtSeq, lastSeq, messageCount, updatedAt } = projectThreadFilePreviews(thread);
  return structuredClone({ messages, kind, contextBudgetInvalidatedAtSeq, lastSeq, messageCount, updatedAt });
}

/** Read only the fields needed by activity polling without cloning the full thread. */
export function projectRuntimeTurnActivity(
  thread: RuntimeThread,
  turnId: string,
): RuntimeTurnActivityProjection {
  let activeTurn: NonNullable<RuntimeThread['turns']>[number] | undefined;
  for (let index = (thread.turns?.length ?? 0) - 1; index >= 0; index -= 1) {
    const turn = thread.turns?.[index];
    if (turn?.id === turnId) {
      activeTurn = turn;
      break;
    }
  }
  return {
    queuedInputCount: thread.queuedTurnInputs?.length ?? 0,
    startedAt: activeTurn?.startedAt ?? null,
    taskKind: activeTurn?.taskKind ?? 'regular',
    updatedAt: thread.updatedAt,
  };
}

export function eventCanUseDelayedCheckpoint(event: StoredThreadEvent): boolean {
  // Calibration is recoverable model telemetry, not a history/lifecycle boundary.
  if (event.type === 'thread.context_usage_calibrated') return true;
  // Every event is committed immediately. Only the rebuildable full snapshot is batched;
  // lifecycle boundaries and history mutations still establish an immediate checkpoint.
  return !event.type.startsWith('thread.')
    && !event.type.startsWith('messages.')
    && event.type !== 'message.updated'
    && event.type !== 'turn.started'
    && event.type !== 'turn.completed'
    && event.type !== 'turn.cancelled'
    && event.type !== 'runtime.error';
}

export function toSummary(thread: RuntimeThread): RuntimeThreadSummary {
  const kind = normalizeThreadKind(thread.kind);
  return {
    id: thread.id,
    ...(kind === 'side' ? { kind } : {}),
    featureId: thread.featureId,
    origin: thread.origin ? { ...thread.origin } : undefined,
    activeTurnId: thread.activeTurnId,
    ...(thread.hasInterruptedUserInput ? { hasInterruptedUserInput: true } : {}),
    forkedFromId: thread.forkedFromId,
    parentThreadId: thread.parentThreadId,
    projectId: thread.projectId,
    workspaceId: thread.workspaceId,
    title: thread.title,
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
    archived: thread.archived,
    memoryMode: normalizeThreadMemoryMode(thread.memoryMode),
    gitInfo: thread.gitInfo ? { ...thread.gitInfo } : thread.gitInfo,
    messageCount: thread.messageCount,
    lastMessagePreview: thread.lastMessagePreview,
  };
}

export function normalizeThreadSnapshot(thread: RuntimeThread): { changed: boolean; thread: RuntimeThread } {
  const parentThreadId = typeof (thread as { parentThreadId?: unknown }).parentThreadId === 'string'
    ? (thread as { parentThreadId: string }).parentThreadId
    : undefined;
  const memoryMode = normalizeThreadMemoryMode((thread as { memoryMode?: unknown }).memoryMode);
  const kind = normalizeThreadKind((thread as { kind?: unknown }).kind);
  const persistedKind = kind === 'side' ? kind : undefined;
  let changed = parentThreadId !== thread.parentThreadId
    || memoryMode !== thread.memoryMode
    || persistedKind !== thread.kind
    || Object.prototype.hasOwnProperty.call(thread, 'goal')
    || Object.prototype.hasOwnProperty.call(thread, 'collaborationTasks');
  let normalized: RuntimeThread = changed ? {
    ...thread,
    kind: persistedKind,
    parentThreadId,
    memoryMode,
  } : thread;
  // Old snapshots may embed Goal state. Keep the event history for the Goal
  // legacy decoder, but never expose that stale second projection to Core consumers.
  delete (normalized as RuntimeThread & { goal?: unknown }).goal;
  // Collaboration state follows the same single-projection rule as Goal.
  delete (normalized as RuntimeThread & { collaborationTasks?: unknown }).collaborationTasks;
  if (normalized.contextCompaction?.status === 'running') {
    // Model requests cannot survive a storage rebuild, so a persisted running compaction is stale.
    normalized = { ...normalized, contextCompaction: undefined };
    changed = true;
  }
  const metadataNormalized = normalizeThreadMessageProviderMetadata(normalized);
  normalized = metadataNormalized.thread;
  changed ||= metadataNormalized.changed;
  return { changed, thread: normalized };
}

/** Applies migrations whose result depends on the terminal state reconstructed from the event tail. */
export function normalizeThreadAfterEventReplay(thread: RuntimeThread): { changed: boolean; thread: RuntimeThread } {
  const phaseNormalized = normalizeLegacyAssistantPhases(thread);
  const migrated = normalizeLegacyCancelledToolRuns(phaseNormalized.thread);
  return {
    changed: phaseNormalized.changed || migrated !== phaseNormalized.thread,
    thread: migrated,
  };
}

function normalizeThreadMessageProviderMetadata(
  thread: RuntimeThread,
): { changed: boolean; thread: RuntimeThread } {
  let changed = false;
  const messages = thread.messages.map((message) => {
    if (!message.providerMetadata) return message;
    const providerMetadata = normalizeRuntimeMessageProviderMetadata(message.providerMetadata);
    if (providerMetadata && JSON.stringify(providerMetadata) === JSON.stringify(message.providerMetadata)) {
      return message;
    }
    changed = true;
    if (providerMetadata) return { ...message, providerMetadata };
    const normalizedMessage = { ...message };
    delete normalizedMessage.providerMetadata;
    return normalizedMessage;
  });
  return changed ? { changed, thread: { ...thread, messages } } : { changed, thread };
}

/** Migrates legacy snapshots where turn cancellation was projected as a rejected tool run. */
function normalizeLegacyCancelledToolRuns(thread: RuntimeThread): RuntimeThread {
  const cancelledAtByTurn = new Map(
    (thread.turns ?? [])
      .filter((turn) => turn.status === 'cancelled' && turn.completedAt)
      .map((turn) => [turn.id, { completedAt: turn.completedAt, reason: turn.error }]),
  );
  if (!cancelledAtByTurn.size) return thread;
  let changed = false;
  const messages = thread.messages.map((message) => {
    const cancellation = message.turnId ? cancelledAtByTurn.get(message.turnId) : undefined;
    if (!cancellation || !message.toolRuns?.length) return message;
    let messageChanged = false;
    const toolRuns = message.toolRuns.map((run) => {
      if (run.status !== 'rejected' || run.completedAt !== cancellation.completedAt) return run;
      messageChanged = true;
      changed = true;
      const approvalWasCancelled = run.approvalStatus === 'rejected'
        && Boolean(cancellation.reason)
        && run.approvalMessage === cancellation.reason;
      return {
        ...run,
        status: 'cancelled' as const,
        approvalStatus: approvalWasCancelled ? 'cancelled' as const : run.approvalStatus,
      };
    });
    return messageChanged ? { ...message, toolRuns } : message;
  });
  return changed ? { ...thread, messages } : thread;
}

export function normalizeThreadSummary(thread: RuntimeThreadSummary): RuntimeThreadSummary {
  const kind = normalizeThreadKind((thread as { kind?: unknown }).kind);
  return {
    ...thread,
    kind: kind === 'side' ? kind : undefined,
    parentThreadId: typeof (thread as { parentThreadId?: unknown }).parentThreadId === 'string'
      ? (thread as { parentThreadId: string }).parentThreadId
      : undefined,
    memoryMode: normalizeThreadMemoryMode((thread as { memoryMode?: unknown }).memoryMode),
  };
}

export function normalizeThreadKind(kind: unknown): NonNullable<RuntimeThreadSummary['kind']> {
  return kind === 'side' ? 'side' : DEFAULT_THREAD_KIND;
}

export function threadHasAncestor(
  threadId: string,
  ancestorThreadId: string,
  parentMap: Map<string, string | undefined>,
): boolean {
  const seen = new Set<string>();
  let current = parentMap.get(threadId);
  while (current && !seen.has(current)) {
    if (current === ancestorThreadId) return true;
    seen.add(current);
    current = parentMap.get(current);
  }
  return false;
}

export function normalizeThreadMemoryMode(mode: unknown): RuntimeThreadMemoryMode {
  if (mode === 'enabled' || mode === 'disabled' || mode === 'polluted') return mode;
  return DEFAULT_THREAD_MEMORY_MODE;
}

export function hydrateMessageCompletionTimesFromEvents(
  thread: RuntimeThread,
  events: StoredThreadEvent[],
): RuntimeThread {
  const completedAtByMessageId = new Map<string, string>();
  for (const event of events) {
    if (event.type === 'message.completed') {
      completedAtByMessageId.set(event.payload.messageId, event.createdAt);
    }
  }
  let changed = false;
  const messages = thread.messages.map((message) => {
    if (message.completedAt || message.status !== 'complete') return message;
    const completedAt = completedAtByMessageId.get(message.id);
    if (!completedAt) return message;
    changed = true;
    return { ...message, completedAt };
  });
  return changed ? { ...thread, messages } : thread;
}
