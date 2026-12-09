import type {
  RuntimeApprovalDecision,
  RuntimeApprovalRequest,
  RuntimeApprovalResolutionSource,
  RuntimeApprovalReviewAssessment,
} from './approvals.js';
import type { RuntimePluginReference } from './plugins.js';
import type {
  RuntimeModelRequestStepSnapshot,
  RuntimeModelVerification,
  RuntimeSafetyBuffering,
  RuntimeStreamItem,
  RuntimeThreadModelBinding,
} from './provider.js';
import type {
  RuntimeGitInfo,
  RuntimeHookRun,
  RuntimeMessage,
  RuntimeQueuedTurnInput,
  RuntimeSkillReference,
  RuntimeThread,
  RuntimeThreadGoal,
  RuntimeThreadMemoryMode,
  RuntimeThreadOrigin,
} from './threads.js';
import type { RuntimeUsage } from './usage.js';
import type { WorkspaceFileChangeAction } from './workspace.js';
import type { RuntimeContextUsageBaseline } from './thread-context.js';
import type { RuntimeMailboxDelivery } from './threads/mailbox.js';

export type RuntimeTaskKind = 'regular' | 'compact' | 'review' | 'goal' | 'user_shell' | 'subagent';

export type { RuntimeMailboxDelivery } from './threads/mailbox.js';

export const RUNTIME_EVENT_TYPES = [
  'thread.created',
  'thread.updated',
  'thread.deleted',
  'thread.metadata_updated',
  'thread.memory_mode_updated',
  'thread.file_changes_applied',
  'thread.context_cleared',
  'thread.context_compacting',
  'thread.context_compacted',
  'thread.context_usage_calibrated',
  'turn.input_queued',
  'turn.input_updated',
  'turn.inputs_reordered',
  'turn.input_deleted',
  'turn.started',
  'turn.step_snapshot',
  'mailbox.delivered',
  'message.created',
  'message.delta',
  'message.updated',
  'message.plan_mode_updated',
  'message.completed',
  'item.started',
  'item.delta',
  'item.completed',
  'plan.delta',
  'reasoning.summary_delta',
  'reasoning.summary_part_added',
  'reasoning.raw_delta',
  'safety.buffering',
  'model.verification',
  'token.count',
  'turn.diff',
  'messages.deleted',
  'messages.truncated',
  'tool.preview',
  'tool.started',
  'tool.output_delta',
  'tool.completed',
  'hook.started',
  'hook.completed',
  'approval.requested',
  'approval.resolved',
  'turn.completed',
  'turn.cancelled',
  'runtime.warning',
  'runtime.error',
] as const;

export type CoreRuntimeEventType = (typeof RUNTIME_EVENT_TYPES)[number];
/** @deprecated Use CoreRuntimeEventType. */
export type RuntimeEventType = CoreRuntimeEventType;

export type RuntimeEventBase<TType extends string, TPayload> = {
  id: string;
  seq: number;
  threadId: string;
  turnId?: string;
  type: TType;
  createdAt: string;
  payload: TPayload;
};

/** Structural transport shape; the contracts package stays independent of the Feature kernel. */
export type StoredFeatureEventEnvelope = Readonly<{
  id: string;
  seq: number;
  threadId: string;
  turnId?: string;
  type: 'feature.event';
  createdAt: string;
  featureId: string;
  eventType: string;
  schemaVersion: number;
  payload: unknown;
}>;

export type CoreRuntimeEvent =
  | RuntimeEventBase<'thread.created', {
    title: string;
    featureId?: string;
    origin?: RuntimeThreadOrigin;
    workspaceId?: string;
    modelBinding?: RuntimeThreadModelBinding;
    defaultSkillIds?: string[];
  }>
  | RuntimeEventBase<'thread.updated', {
      title?: string;
      featureId?: string | null;
      origin?: RuntimeThreadOrigin;
      projectId?: string | null;
      archived?: boolean;
      workspaceId?: null;
      modelBinding?: RuntimeThreadModelBinding;
    }>
  | RuntimeEventBase<'thread.deleted', Record<string, never>>
  | RuntimeEventBase<'thread.metadata_updated', { gitInfo: RuntimeGitInfo | null }>
  | RuntimeEventBase<'thread.memory_mode_updated', { mode: RuntimeThreadMemoryMode; reason?: string }>
  | RuntimeEventBase<'thread.file_changes_applied', { toolCallIds: string[]; action: WorkspaceFileChangeAction }>
  | RuntimeEventBase<'thread.context_cleared', { clearedMessageCount: number }>
  | RuntimeEventBase<
      'thread.context_compacting',
      {
        forced?: boolean;
        maxContextTokens?: number;
        maxContextTokensK: number;
        percent?: number;
        usedTokens?: number;
      }
    >
  | RuntimeEventBase<'thread.context_compacted', {
      messages: RuntimeMessage[];
      notice: NonNullable<RuntimeMessage['contextCompaction']>;
      /** New events replace only captured messages. Omitted for legacy whole-window events. */
      sourceMessageIds?: string[];
    }>
  | RuntimeEventBase<'thread.context_usage_calibrated', { baseline: RuntimeContextUsageBaseline }>
  | RuntimeEventBase<'turn.input_queued', { input: RuntimeQueuedTurnInput }>
  | RuntimeEventBase<'turn.input_updated', { input: RuntimeQueuedTurnInput }>
  | RuntimeEventBase<'turn.inputs_reordered', { inputIds: string[] }>
  | RuntimeEventBase<'turn.input_deleted', { inputId: string }>
  | RuntimeEventBase<'turn.started', { input: string; taskKind?: RuntimeTaskKind; modelBinding?: RuntimeThreadModelBinding }>
  | RuntimeEventBase<'turn.step_snapshot', { snapshot: RuntimeModelRequestStepSnapshot }>
  | RuntimeEventBase<'mailbox.delivered', RuntimeMailboxDelivery>
  | RuntimeEventBase<'message.created', { message: RuntimeMessage; queuedInputId?: string }>
  | RuntimeEventBase<'message.delta', { messageId: string; text: string; channel?: 'content' | 'reasoning' }>
  | RuntimeEventBase<
      'message.updated',
      {
        messageId: string;
        content: string;
        attachments?: RuntimeMessage['attachments'];
        skillIds?: string[];
        inheritedSkillIds?: string[];
        skillReferences?: RuntimeSkillReference[];
        /** Runtime-owned result of applying turn-start hooks to a resumed form. */
        userInputReply?: RuntimeMessage['userInputReply'];
      }
    >
  | RuntimeEventBase<'message.plan_mode_updated', { messageId: string; content?: string; planMode: NonNullable<RuntimeMessage['planMode']> }>
  | RuntimeEventBase<'message.completed', { messageId: string; content?: string; phase?: RuntimeMessage['phase']; usage?: RuntimeUsage; toolCalls?: RuntimeMessage['toolCalls']; memoryCitation?: RuntimeMessage['memoryCitation']; planMode?: RuntimeMessage['planMode']; providerMetadata?: RuntimeMessage['providerMetadata'] }>
  | RuntimeEventBase<'item.started', { item: RuntimeStreamItem }>
  | RuntimeEventBase<'item.delta', { itemId: string; delta: string }>
  | RuntimeEventBase<'item.completed', { item: RuntimeStreamItem; content?: string; data?: unknown }>
  | RuntimeEventBase<'plan.delta', { itemId: string; delta: string }>
  | RuntimeEventBase<'reasoning.summary_delta', { itemId: string; delta: string; summaryIndex?: number }>
  | RuntimeEventBase<'reasoning.summary_part_added', { itemId: string; summaryIndex?: number }>
  | RuntimeEventBase<'reasoning.raw_delta', { itemId: string; delta: string; contentIndex?: number }>
  | RuntimeEventBase<'safety.buffering', { buffering: RuntimeSafetyBuffering }>
  | RuntimeEventBase<'model.verification', { verification: RuntimeModelVerification }>
  | RuntimeEventBase<'token.count', { usage: RuntimeUsage; modelContextWindow?: number; tokensUntilCompaction?: number }>
  | RuntimeEventBase<'turn.diff', { unifiedDiff: string }>
  | RuntimeEventBase<'messages.deleted', { messageIds: string[] }>
  | RuntimeEventBase<'messages.truncated', { messageId: string; includeSelf?: boolean; removedMessageIds: string[] }>
  | RuntimeEventBase<'tool.preview', { toolCallId: string; toolName: string; argumentsPreview: string; argumentsLength: number; resultPreview?: string; source?: 'agent' | 'userShell' }>
  | RuntimeEventBase<'tool.started', { toolCallId: string; toolName: string; argumentsPreview: string; resultPreview?: string; source?: 'agent' | 'userShell'; plugin?: RuntimePluginReference }>
  | RuntimeEventBase<'tool.output_delta', { toolCallId: string; toolName: string; delta: string; stream?: 'stdout' | 'stderr'; processId?: string; source?: 'agent' | 'userShell' }>
  | RuntimeEventBase<
      'tool.completed',
      {
        messageId?: string;
        toolCallId: string;
        toolName: string;
        source?: 'agent' | 'userShell';
        status: 'success' | 'error' | 'rejected';
        content: string;
        argumentsPreview?: string;
        resultPreview?: string;
        data?: unknown;
        durationMs?: number;
      }
    >
  | RuntimeEventBase<'hook.started', RuntimeHookRun>
  | RuntimeEventBase<'hook.completed', RuntimeHookRun>
  | RuntimeEventBase<'approval.requested', { approval: RuntimeApprovalRequest; userInputToolArguments?: string }>
  | RuntimeEventBase<
      'approval.resolved',
      {
        approvalId: string;
        messageId?: string;
        decision: RuntimeApprovalDecision;
        message?: string;
        source?: RuntimeApprovalResolutionSource;
        assessment?: RuntimeApprovalReviewAssessment;
      }
    >
  | RuntimeEventBase<'turn.completed', { usage?: RuntimeUsage; taskKind?: RuntimeTaskKind }>
  | RuntimeEventBase<'turn.cancelled', { reason?: string; taskKind?: RuntimeTaskKind; interruptedByRuntime?: true }>
  | RuntimeEventBase<'runtime.warning', { message: string; code?: string }>
  | RuntimeEventBase<'runtime.error', { message: string; code?: string }>;

/**
 * Read-only compatibility records written before Goal became a Feature. New
 * append APIs must use the Feature envelope instead.
 */
export type LegacyRuntimeGoalEvent =
  | RuntimeEventBase<'thread.goal_updated', {
      goal: RuntimeThreadGoal;
      queuedInputId?: string;
      sourceMessage?: RuntimeMessage;
      lifecycleMessage?: RuntimeMessage;
      preserveExecution?: boolean;
    }>
  | RuntimeEventBase<'thread.goal_cleared', {
      cleared: boolean;
      lifecycleMessage?: RuntimeMessage;
    }>;

/** Read-only compatibility records written before Collaboration became a Feature. */
export type LegacyRuntimeCollaborationEvent =
  | RuntimeEventBase<'collaboration.task_created', { task: unknown }>
  | RuntimeEventBase<
      'collaboration.task_status_changed',
      {
        taskId: unknown;
        status: unknown;
        activeTurnId?: unknown;
        resultPreview?: unknown;
        error?: unknown;
      }
    >;

/** @deprecated Core-only code should use CoreRuntimeEvent. */
export type RuntimeEvent = CoreRuntimeEvent;
export type PendingRuntimeEvent = RuntimeEvent extends infer TEvent
  ? TEvent extends RuntimeEvent
    ? Omit<TEvent, 'seq'>
    : never
  : never;

export type StoredThreadEvent =
  | CoreRuntimeEvent
  | StoredFeatureEventEnvelope
  | LegacyRuntimeGoalEvent
  | LegacyRuntimeCollaborationEvent;
type WritableStoredThreadEvent = CoreRuntimeEvent | StoredFeatureEventEnvelope;
export type PendingStoredThreadEvent = WritableStoredThreadEvent extends infer TEvent
  ? TEvent extends WritableStoredThreadEvent
    ? Omit<TEvent, 'seq'>
    : never
  : never;

/** Ordered delivery unit used across the Electron bridge. */
export type RuntimeEventBatch = {
  events: StoredThreadEvent[];
  resync?: RuntimeEventResync;
};

export type RuntimeEventResync = {
  reason: 'retention_gap' | 'replay_limit';
  requestedSinceSeq: number;
  retainedFromSeq: number;
  thread: RuntimeThread;
};

export type RuntimeSseEnvelope = {
  event: StoredThreadEvent;
};
