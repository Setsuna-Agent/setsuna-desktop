import type { StoredThreadEvent } from './events.js';
import { mailboxMessageId, threadMessageReceiptId, threadMessageTranscriptId } from './threads/mailbox.js';
import { threadFileChangeKey } from './workspace.js';
import { removeMessagesWithNativeCompaction } from './event-projections/native-compaction.js';
import { normalizeLegacyAssistantPhasesForTurn } from './event-projections/assistant-phase.js';
import { isRuntimeThreadProjectionIgnoredEvent } from './event-projections/dispositions.js';
import {
  appendThreadTurnItemDelta,
  appendToolRunOutputDelta,
  appendTurnDiff,
  assistantMessageForTurn,
  attachPendingHookRunsToMessage,
  attachPendingHookRunsToMessages,
  clearRunningContextCompaction,
  cloneMemoryCitation,
  cloneMessage,
  cloneProviderMetadata,
  cloneStepSnapshot,
  completeActiveMessageHookRuns,
  completeActivePendingHookRuns,
  completeActiveToolRuns,
  completeActiveTurnItems,
  contextMessageForTurn,
  hasActiveToolRun,
  isActiveToolRun,
  isPendingToolApproval,
  isTerminalTurnStatus,
  isTranscriptVisibleMessage,
  mergeCompactedMessages,
  percentForNotice,
  pruneRemovedTurns,
  refreshThreadSummary,
  updatePreviewFromMessage,
  upsertMessageHookRun,
  upsertPendingHookRun,
  upsertThreadTurnItem,
  upsertToolHookRun,
  upsertToolRun,
  userMessageForTurn
} from './thread-event-projection.js';
import { RuntimeThreadEventDraft } from './event-projections/thread-event-draft.js';
import { DEFAULT_THREAD_TITLE, fallbackThreadTitle } from './thread-title.js';
import {
  cloneRuntimeSkillReferences,
  normalizeRuntimeQueuedTurnInputKind,
  type RuntimeMessage,
  type RuntimeThread,
} from './threads.js';

export { hasActiveToolRun, isActiveToolRun, isPendingToolApproval };

/**
 * 将一条 append-only runtime event 投影到线程快照上，供 renderer state 和持久化测试共用。
 *
 * @param thread 当前线程快照。
 * @param event 需要应用到线程上的 runtime event。
 */
export function applyRuntimeEventToThread(thread: RuntimeThread, event: StoredThreadEvent): RuntimeThread {
  const draft = new RuntimeThreadEventDraft(
    thread,
    Math.max(thread.lastSeq, event.seq),
    event.createdAt,
  );
  const next = draft.thread;

  // Core owns the global sequence gate but never inspects Feature payloads.
  if (event.type === 'feature.event') return next;
  // Legacy Collaboration ledger records are decoded by the Feature projection only.
  if (event.type === 'collaboration.task_created'
    || event.type === 'collaboration.task_status_changed') return next;

  if (event.type === 'thread.created') {
    next.title = event.payload.title;
    next.featureId = event.payload.featureId ?? next.featureId;
    next.origin = event.payload.origin ? { ...event.payload.origin } : next.origin;
    next.workspaceId = event.payload.workspaceId ?? next.workspaceId;
    next.modelBinding = event.payload.modelBinding ? { ...event.payload.modelBinding } : next.modelBinding;
    next.defaultSkillIds = event.payload.defaultSkillIds ? [...event.payload.defaultSkillIds] : next.defaultSkillIds;
    return next;
  }

  if (event.type === 'thread.updated') {
    next.title = event.payload.title ?? next.title;
    if (event.payload.featureId === null) delete next.featureId;
    else next.featureId = event.payload.featureId ?? next.featureId;
    next.origin = event.payload.origin ? { ...event.payload.origin } : next.origin;
    if (event.payload.projectId === null) delete next.projectId;
    else next.projectId = event.payload.projectId ?? next.projectId;
    next.archived = event.payload.archived ?? next.archived;
    if (event.payload.workspaceId === null) {
      delete next.workspaceId;
      next.gitInfo = null;
    }
    if (event.payload.modelBinding) {
      next.modelBinding = { ...event.payload.modelBinding };
    }
    return next;
  }

  if (event.type === 'thread.metadata_updated') {
    next.gitInfo = event.payload.gitInfo ? { ...event.payload.gitInfo } : null;
    return next;
  }

  if (event.type === 'thread.memory_mode_updated') {
    next.memoryMode = event.payload.mode;
    return next;
  }

  if (event.type === 'thread.file_changes_applied') {
    next.fileChangeStates = {
      ...next.fileChangeStates,
      [threadFileChangeKey(event.payload.toolCallIds)]: { action: event.payload.action, seq: event.seq },
    };
    return next;
  }

  if (event.type === 'thread.goal_updated') {
    // Legacy Goal records bundled Core queue/message effects with private Goal
    // state. Replay only those Core effects; Goal state belongs to its Feature projection.
    if (event.payload.queuedInputId) {
      next.queuedTurnInputs = next.queuedTurnInputs?.filter(
        (input) => input.id !== event.payload.queuedInputId,
      );
    }
    if (event.payload.sourceMessage) {
      draft.prepareMessageAppend();
      appendCreatedMessage(next, event.payload.sourceMessage, event.createdAt);
    }
    if (event.payload.lifecycleMessage) {
      draft.prepareMessageAppend();
      appendCreatedMessage(next, event.payload.lifecycleMessage, event.createdAt);
    }
    return next;
  }

  if (event.type === 'thread.goal_cleared') {
    if (event.payload.lifecycleMessage) {
      draft.prepareMessageAppend();
      appendCreatedMessage(next, event.payload.lifecycleMessage, event.createdAt);
    }
    return next;
  }

  if (event.type === 'thread.context_cleared') {
    delete next.contextUsageBaseline;
    delete next.fileChangeStates;
    delete next.fileChangeGroups;
    next.contextCompaction = undefined;
    next.contextBudgetInvalidatedAtSeq = event.seq;
    delete next.pendingHookRuns;
    delete next.hasInterruptedUserInput;
    next.turns = [];
    next.messages = [];
    if (next.queuedTurnInputs?.some((input) => input.userInputReply)) {
      next.queuedTurnInputs = next.queuedTurnInputs.filter((input) => !input.userInputReply);
    }
    next.messageCount = 0;
    next.lastMessagePreview = '';
    return next;
  }

  if (event.type === 'thread.context_compacting') {
    next.contextCompaction = {
      seq: event.seq,
      turnId: event.turnId,
      forced: event.payload.forced,
      maxContextTokens: event.payload.maxContextTokens,
      maxContextTokensK: event.payload.maxContextTokensK,
      percent: event.payload.percent,
      startedAt: event.createdAt,
      status: 'running',
      usedTokens: event.payload.usedTokens,
    };
    return next;
  }

  if (event.type === 'thread.context_compacted') {
    delete next.contextUsageBaseline;
    // Older checkpoints may only have a model receipt. Record it before replacing the window.
    recordThreadMessageReceipts(next, next.messages);
    const pendingHookRuns = next.pendingHookRuns;
    next.contextCompaction = {
      seq: event.seq,
      turnId: event.turnId,
      completedAt: event.createdAt,
      forced: event.payload.notice.forced,
      maxContextTokens: event.payload.notice.maxContextTokens,
      maxContextTokensK: event.payload.notice.maxContextTokensK,
      notice: { ...event.payload.notice },
      percent: percentForNotice(event.payload.notice),
      status: 'completed',
      tokensUntilCompaction: event.payload.notice.tokensUntilCompaction,
      usedTokens: event.payload.notice.compactedTokens,
    };
    // 压缩事件带的是新的模型窗口，reducer 负责把旧可见历史降级为 transcript。
    next.messages = mergeCompactedMessages(next.messages, event.payload.messages, event.payload.sourceMessageIds);
    clearInterruptedUserInputFlagIfEmpty(next);
    if (pendingHookRuns?.length) {
      next.pendingHookRuns = pendingHookRuns;
      attachPendingHookRunsToMessages(next, event.createdAt);
    }
    refreshThreadSummary(next);
    return next;
  }

  if (event.type === 'thread.context_usage_calibrated') {
    next.contextUsageBaseline = structuredClone(event.payload.baseline);
    return next;
  }

  if (event.type === 'turn.input_queued') {
    next.queuedTurnInputs = [
      ...(next.queuedTurnInputs ?? []),
      {
        ...event.payload.input,
        userInputReply: event.payload.input.userInputReply ? { ...event.payload.input.userInputReply } : undefined,
        kind: normalizeRuntimeQueuedTurnInputKind(event.payload.input.kind),
        attachments: event.payload.input.attachments?.map((attachment) => ({ ...attachment })),
        skillIds: event.payload.input.skillIds ? [...event.payload.input.skillIds] : undefined,
        skillReferences: cloneRuntimeSkillReferences(event.payload.input.skillReferences),
        modelSelection: event.payload.input.modelSelection ? { ...event.payload.input.modelSelection } : undefined,
      },
    ];
    return next;
  }

  if (event.type === 'turn.input_updated') {
    next.queuedTurnInputs = next.queuedTurnInputs?.map((input) => (
      input.id === event.payload.input.id
          ? {
            ...event.payload.input,
            kind: normalizeRuntimeQueuedTurnInputKind(event.payload.input.kind),
            attachments: event.payload.input.attachments?.map((attachment) => ({ ...attachment })),
            skillIds: event.payload.input.skillIds ? [...event.payload.input.skillIds] : undefined,
            skillReferences: cloneRuntimeSkillReferences(event.payload.input.skillReferences),
            modelSelection: event.payload.input.modelSelection ? { ...event.payload.input.modelSelection } : undefined,
          }
        : input
    ));
    return next;
  }

  if (event.type === 'turn.inputs_reordered') {
    const positions = new Map(event.payload.inputIds.map((id, index) => [id, index]));
    next.queuedTurnInputs = next.queuedTurnInputs?.slice().sort((left, right) => (
      (positions.get(left.id) ?? positions.size) - (positions.get(right.id) ?? positions.size)
    ));
    return next;
  }

  if (event.type === 'turn.input_deleted') {
    next.queuedTurnInputs = next.queuedTurnInputs?.filter((input) => input.id !== event.payload.inputId);
    return next;
  }

  if (event.type === 'message.created') {
    if (event.payload.queuedInputId) {
      next.queuedTurnInputs = next.queuedTurnInputs?.filter((input) => input.id !== event.payload.queuedInputId);
    }
    const message = event.payload.message;
    if (message.threadMessage && message.visibility === 'model') {
      recordThreadMessageReceipts(next, [message]);
    }
    draft.prepareMessageAppend();
    appendCreatedMessage(next, message, event.createdAt);
    return next;
  }

  if (event.type === 'turn.started') {
    if (!next.modelBinding && event.payload.modelBinding) {
      next.modelBinding = { ...event.payload.modelBinding };
    }
    const existingTurn = next.turns?.find((item) => item.id === event.turnId);
    const alreadyTerminal = Boolean(existingTurn && isTerminalTurnStatus(existingTurn.status));
    if (!alreadyTerminal) next.activeTurnId = event.turnId ?? next.activeTurnId ?? null;
    const turn = draft.mutableTurn(event.turnId, event.createdAt);
    if (turn) {
      turn.input = event.payload.input;
      turn.modelBinding = event.payload.modelBinding ? { ...event.payload.modelBinding } : turn.modelBinding;
      turn.taskKind = event.payload.taskKind;
      if (!alreadyTerminal) turn.status = 'in_progress';
      turn.startedAt = turn.startedAt ?? event.createdAt;
      if (!alreadyTerminal) {
        delete turn.completedAt;
        delete turn.error;
      }
    }
    return next;
  }

  if (event.type === 'turn.step_snapshot') {
    const turn = draft.mutableTurn(event.turnId, event.createdAt);
    if (turn) {
      turn.stepSnapshots = [...(turn.stepSnapshots ?? []), { createdAt: event.createdAt, snapshot: cloneStepSnapshot(event.payload.snapshot) }];
    }
    return next;
  }

  if (event.type === 'mailbox.delivered') {
    next.mailboxDeliveries = [
      ...(next.mailboxDeliveries ?? []),
      {
        ...event.payload,
        createdAt: event.createdAt,
        turnId: event.turnId,
      },
    ];
    const { id, content, threadMessage } = event.payload;
    if (threadMessage) {
      // Show delivery immediately, including mail queued behind a turn that cannot receive input.
      draft.prepareMessageAppend();
      appendCreatedMessage(next, {
        id: threadMessageTranscriptId(id), role: 'user', content, threadMessage,
        promptSource: 'collaboration', visibility: 'transcript', status: 'complete', createdAt: event.createdAt,
      }, event.createdAt);
    }
    return next;
  }

  if (event.type === 'message.delta') {
    const message = draft.mutableMessageById(event.payload.messageId);
    if (message) {
      // Reasoning and visible text share ordering but not storage: renderer state must never infer
      // their boundary from model-authored markup. Channel-less legacy events must stay legacy.
      if (message.streamParts !== undefined || event.payload.channel !== undefined) {
        appendMessageStreamPart(message, event.payload.channel ?? 'content', event.payload.text);
      }
      if (event.payload.channel !== 'reasoning') {
        message.content += event.payload.text;
      }
      message.status = 'streaming';
      if (event.payload.channel !== 'reasoning' && isTranscriptVisibleMessage(message)) {
        updatePreviewFromMessage(next, message);
      }
    }
    return next;
  }

  if (event.type === 'message.updated') {
    const message = draft.mutableMessageById(event.payload.messageId);
    if (message) {
      if (event.payload.userInputReply) {
        // A prepared compaction may still contain the previous prompt hook decision.
        next.contextBudgetInvalidatedAtSeq = event.seq;
        message.userInputReply = { ...event.payload.userInputReply };
        if (typeof message.userInputReply.modelInput === 'string' && message.visibility === 'transcript') {
          // Explicit regeneration makes this archived form the current model input again.
          delete message.visibility;
        }
      } else if (message.userInputReply && message.content !== event.payload.content) {
        // An edited continuation must pass the prompt hooks again before it can enter model history.
        next.contextBudgetInvalidatedAtSeq = event.seq;
        message.userInputReply = { ...message.userInputReply, modelInput: null };
      }
      message.content = event.payload.content;
      if (event.payload.attachments !== undefined) {
        message.attachments = event.payload.attachments.map((attachment) => ({ ...attachment }));
      }
      if (event.payload.skillIds !== undefined) {
        message.skillIds = event.payload.skillIds.length ? [...event.payload.skillIds] : undefined;
        // An explicit edit, including clearing all skills, replaces this input's inherited execution context.
        if (message.inheritedSkillIds) message.inheritedSkillIds = [];
      }
      if (event.payload.inheritedSkillIds !== undefined) message.inheritedSkillIds = [...event.payload.inheritedSkillIds];
      if (event.payload.skillReferences !== undefined) {
        const references = cloneRuntimeSkillReferences(event.payload.skillReferences);
        message.skillReferences = references?.length ? references : undefined;
      }
      message.status = 'complete';
      refreshThreadSummary(next);
      if (next.title === DEFAULT_THREAD_TITLE && message.role === 'user') {
        next.title = fallbackThreadTitle(message.content, message.attachments?.length) || next.title;
      }
    }
    return next;
  }

  if (event.type === 'message.plan_mode_updated') {
    const message = draft.mutableMessageById(event.payload.messageId);
    if (message) {
      message.planMode = { ...event.payload.planMode };
      if (isTranscriptVisibleMessage(message)) updatePreviewFromMessage(next, message);
    }
    return next;
  }

  if (event.type === 'message.completed') {
    const message = draft.mutableMessageById(event.payload.messageId);
    if (message) {
      if (event.payload.content !== undefined) message.content = event.payload.content;
      message.status = 'complete';
      message.completedAt = event.createdAt;
      if (event.payload.phase && message.role === 'assistant') message.phase = event.payload.phase;
      if (event.payload.toolCalls?.length) message.toolCalls = event.payload.toolCalls.map((toolCall) => ({ ...toolCall }));
      if (event.payload.memoryCitation) message.memoryCitation = cloneMemoryCitation(event.payload.memoryCitation);
      if (event.payload.planMode) message.planMode = { ...event.payload.planMode };
      if (event.payload.providerMetadata) {
        const providerMetadata = cloneProviderMetadata(event.payload.providerMetadata);
        if (providerMetadata) message.providerMetadata = providerMetadata;
        else delete message.providerMetadata;
      }
      if (isTranscriptVisibleMessage(message)) refreshThreadSummary(next);
    }
    return next;
  }

  if (event.type === 'item.started') {
    const turn = draft.mutableTurn(event.turnId, event.createdAt);
    if (turn) upsertThreadTurnItem(turn, { ...event.payload.item, status: event.payload.item.status ?? 'in_progress' });
    return next;
  }

  if (event.type === 'item.delta') {
    const turn = draft.mutableTurn(event.turnId, event.createdAt);
    if (turn) appendThreadTurnItemDelta(turn, event.payload.itemId, event.payload.delta);
    return next;
  }

  if (event.type === 'item.completed') {
    const turn = draft.mutableTurn(event.turnId, event.createdAt);
    if (turn) upsertThreadTurnItem(turn, { ...event.payload.item, status: event.payload.item.status ?? 'completed' });
    return next;
  }

  if (event.type === 'plan.delta') {
    const turn = draft.mutableTurn(event.turnId, event.createdAt);
    if (turn) appendThreadTurnItemDelta(turn, event.payload.itemId, event.payload.delta, 'plan');
    return next;
  }

  if (event.type === 'reasoning.summary_delta' || event.type === 'reasoning.raw_delta') {
    const turn = draft.mutableTurn(event.turnId, event.createdAt);
    if (turn) appendThreadTurnItemDelta(turn, event.payload.itemId, event.payload.delta, 'reasoning');
    return next;
  }

  if (event.type === 'safety.buffering') {
    const turn = draft.mutableTurn(event.turnId, event.createdAt);
    if (turn) turn.safetyBuffering = { ...event.payload.buffering };
    return next;
  }

  if (event.type === 'model.verification') {
    const turn = draft.mutableTurn(event.turnId, event.createdAt);
    if (turn) turn.modelVerifications = [...(turn.modelVerifications ?? []), { ...event.payload.verification }];
    return next;
  }

  if (event.type === 'token.count') {
    const turn = draft.mutableTurn(event.turnId, event.createdAt);
    if (turn) {
      turn.tokenCounts = [
        ...(turn.tokenCounts ?? []),
        {
          createdAt: event.createdAt,
          usage: { ...event.payload.usage },
          ...(event.payload.modelContextWindow !== undefined ? { modelContextWindow: event.payload.modelContextWindow } : {}),
          ...(event.payload.tokensUntilCompaction !== undefined ? { tokensUntilCompaction: event.payload.tokensUntilCompaction } : {}),
        },
      ];
    }
    return next;
  }

  if (event.type === 'turn.diff') {
    const turn = draft.mutableTurn(event.turnId, event.createdAt);
    if (turn) turn.diff = appendTurnDiff(turn.diff, event.payload.unifiedDiff);
    return next;
  }

  if (event.type === 'messages.deleted') {
    next.contextBudgetInvalidatedAtSeq = event.seq;
    const ids = new Set(event.payload.messageIds);
    removeThreadMessages(next, ids);
    return next;
  }

  if (event.type === 'messages.truncated') {
    next.contextBudgetInvalidatedAtSeq = event.seq;
    // The anchor may be outside a paged snapshot. The persisted removal list is
    // authoritative; keep anchor-based replay only for older events lacking it.
    if (Array.isArray(event.payload.removedMessageIds)) {
      removeThreadMessages(next, new Set(event.payload.removedMessageIds));
      return next;
    }
    const index = next.messages.findIndex((message) => message.id === event.payload.messageId);
    if (index >= 0) {
      const keepUntil = event.payload.includeSelf ? index : index + 1;
      removeThreadMessages(next, new Set(next.messages.slice(keepUntil).map((message) => message.id)));
    }
    return next;
  }

  if (event.type === 'approval.requested') {
    const approval = event.payload.approval;
    const message = draft.mutableMessage(assistantMessageForTurn(next.messages, event.turnId));
    if (message) {
      // approval 在 UI 上表现为一个 pending toolRun，因此挂到同 turn 的 assistant 消息下。
      upsertToolRun(message, {
        id: approval.toolCallId,
        name: approval.toolName,
        status: 'pending_approval',
        argumentsPreview: approval.argumentsPreview,
        // The failed sandbox attempt stays in the append-only event log for
        // diagnostics, but it is not output from the approved retry attempt.
        resultPreview: approval.retryKind !== undefined ? '' : undefined,
        approvalId: approval.id,
        approvalArgumentsPreview: approval.argumentsPreview,
        approvalReason: approval.reason,
        approvalReviewer: approval.reviewer ?? 'user',
        approvalRetryKind: approval.retryKind,
        approvalAdditionalPermissions: approval.additionalPermissions,
        approvalStatus: approval.status,
        availableApprovalDecisions: approval.availableDecisions,
        proposedExecPolicyAmendment: approval.proposedExecPolicyAmendment,
        networkApprovalContext: approval.networkApprovalContext,
        proposedNetworkPolicyAmendments: approval.proposedNetworkPolicyAmendments,
        permissionApprovalContext: approval.permissionApprovalContext,
        elicitation: approval.elicitation,
        userInput: approval.userInput,
        startedAt: approval.createdAt,
      });
      const pendingRun = message.toolRuns?.find((item) => item.id === approval.toolCallId);
      // A technical automatic-review failure is followed by a new user
      // approval for the same tool call. Preserve the failure assessment for
      // display, but the replacement pending request is no longer completed.
      if (pendingRun?.status === 'pending_approval') delete pendingRun.completedAt;
    }
    return next;
  }

  if (event.type === 'approval.resolved') {
    const message = event.payload.messageId
      ? draft.mutableMessageById(event.payload.messageId)
      : draft.mutableMessage(assistantMessageForTurn(next.messages, event.turnId));
    const run = message?.toolRuns?.find((item) => item.approvalId === event.payload.approvalId);
    if (run) {
      const interrupted = run.interruptedUserInput;
      const rejected = event.payload.decision === 'reject';
      const cancelled = event.payload.decision === 'cancel';
      run.approvalStatus = cancelled ? 'cancelled' : rejected ? 'rejected' : 'approved';
      run.approvalMessage = event.payload.message;
      run.approvalResolutionSource = event.payload.source;
      // A manual fallback resolves a new approval without producing another
      // assessment. Keep the automatic review so the final audit entry can
      // still explain the risk that led to the user decision.
      if (event.payload.assessment !== undefined) {
        run.approvalReviewAssessment = event.payload.assessment;
      }
      if (interrupted) {
        // The answer changes an existing message. An older compaction must not reinstall its pending form.
        next.contextBudgetInvalidatedAtSeq = event.seq;
        delete run.interruptedUserInput;
        run.status = cancelled ? 'cancelled' : rejected ? 'rejected' : 'success';
        run.completedAt = event.createdAt;
        clearInterruptedUserInputFlagIfEmpty(next);
      } else if (!rejected && !cancelled) {
        run.status = 'running';
      } else {
        run.status = cancelled ? 'cancelled' : 'rejected';
        run.completedAt = event.createdAt;
        // Approval messages describe why execution did not proceed; they are
        // audit metadata, not stdout/stderr from the tool itself.
      }
    }
    return next;
  }

  if (event.type === 'tool.preview') {
    const message = draft.mutableMessage(assistantMessageForTurn(next.messages, event.turnId));
    if (message) {
      upsertToolRun(message, {
        id: event.payload.toolCallId,
        name: event.payload.toolName,
        source: event.payload.source,
        status: 'running',
        phase: 'preparing',
        argumentsPreview: event.payload.argumentsPreview,
        argumentsLength: event.payload.argumentsLength,
        resultPreview: event.payload.resultPreview,
        preparedAt: event.createdAt,
      });
    }
    return next;
  }

  if (event.type === 'tool.started') {
    const message = draft.mutableMessage(assistantMessageForTurn(next.messages, event.turnId));
    if (message) {
      upsertToolRun(message, {
        id: event.payload.toolCallId,
        name: event.payload.toolName,
        ...(event.payload.plugin ? { plugin: { ...event.payload.plugin } } : {}),
        source: event.payload.source,
        status: 'running',
        phase: 'executing',
        argumentsPreview: event.payload.argumentsPreview,
        resultPreview: event.payload.resultPreview,
        startedAt: event.createdAt,
      });
    }
    return next;
  }

  if (event.type === 'tool.output_delta') {
    const message = draft.mutableMessage(assistantMessageForTurn(next.messages, event.turnId));
    if (message) {
      // 长命令输出持续合并到同一个 toolRun preview，而不是生成多条工具记录。
      appendToolRunOutputDelta(message, {
        id: event.payload.toolCallId,
        name: event.payload.toolName,
        source: event.payload.source,
        delta: event.payload.delta,
        createdAt: event.createdAt,
      });
    }
    return next;
  }

  if (event.type === 'tool.completed') {
    const message = event.payload.messageId
      ? draft.mutableMessageById(event.payload.messageId)
      : draft.mutableMessage(assistantMessageForTurn(next.messages, event.turnId));
    if (message) {
      upsertToolRun(message, {
        id: event.payload.toolCallId,
        name: event.payload.toolName,
        source: event.payload.source,
        status: event.payload.status,
        phase: 'executing',
        argumentsPreview: event.payload.argumentsPreview,
        // resultPreview 承载结构化界面数据（例如文件差异），content 则是面向模型的
        // 工具结果。保留回退逻辑，可让没有预览信息的 Shell 工具继续工作。
        resultPreview: event.payload.resultPreview ?? event.payload.content,
        data: event.payload.data,
        durationMs: event.payload.durationMs,
        completedAt: event.createdAt,
      });
    }
    return next;
  }

  if (event.type === 'hook.started' || event.type === 'hook.completed') {
    if (event.payload.toolCallId) {
      const message = draft.mutableMessage(assistantMessageForTurn(next.messages, event.turnId));
      if (message) {
        upsertToolHookRun(message, event.payload, event.createdAt);
      }
    } else {
      const message = draft.mutableMessage(
        userMessageForTurn(next.messages, event.turnId)
          ?? assistantMessageForTurn(next.messages, event.turnId)
          ?? contextMessageForTurn(next.messages, event.turnId),
      );
      if (message) {
        upsertMessageHookRun(message, event.payload, event.createdAt);
      } else {
        upsertPendingHookRun(next, event.payload, event.createdAt, event.turnId);
      }
    }
    return next;
  }

  if (event.type === 'runtime.error') {
    if (!event.turnId || next.activeTurnId === event.turnId) next.activeTurnId = null;
    clearRunningContextCompaction(next, event.turnId);
    const turn = draft.mutableTurn(event.turnId, event.createdAt);
    if (turn) {
      turn.status = 'failed';
      turn.completedAt = event.createdAt;
      turn.error = event.payload.message;
      completeActiveTurnItems(turn, 'failed');
    }
    completeActivePendingHookRuns(next, event.turnId, event.createdAt, event.payload.message);
    for (const item of draft.mutableMessagesForTurn(event.turnId)) {
      completeActiveToolRuns(item, event.createdAt, event.payload.message, { status: 'error' });
      completeActiveMessageHookRuns(item, event.createdAt, event.payload.message);
    }
    const message = draft.mutableMessage(assistantMessageForTurn(next.messages, event.turnId));
    if (message) {
      message.status = 'error';
      message.completedAt = event.createdAt;
      message.error = event.payload.message;
    }
    return normalizeLegacyAssistantPhasesForTurn(next, event.turnId);
  }

  if (event.type === 'turn.cancelled') {
    const reason = event.payload.reason || 'Turn cancelled.';
    if (!event.turnId || next.activeTurnId === event.turnId) next.activeTurnId = null;
    clearRunningContextCompaction(next, event.turnId);
    const turn = draft.mutableTurn(event.turnId, event.createdAt);
    if (turn) {
      turn.status = 'cancelled';
      turn.completedAt = event.createdAt;
      turn.error = reason;
      completeActiveTurnItems(turn);
    }
    for (const message of draft.mutableMessagesForTurn(event.turnId)) {
      const wasActive = message.status === 'streaming' || (message.role === 'assistant' && hasActiveToolRun(message));
      const preserved = completeActiveToolRuns(message, event.createdAt, reason, {
        preserveUserInput: event.payload.interruptedByRuntime === true,
      });
      if (preserved) next.hasInterruptedUserInput = true;
      if (wasActive) {
        message.status = 'complete';
        message.completedAt = event.createdAt;
        if (!preserved && message.role === 'assistant' && !message.content.trim()) message.error = reason;
      }
      completeActiveMessageHookRuns(message, event.createdAt, reason);
    }
    completeActivePendingHookRuns(next, event.turnId, event.createdAt, reason);
    return normalizeLegacyAssistantPhasesForTurn(next, event.turnId);
  }

  if (event.type === 'turn.completed') {
    if (!event.turnId || next.activeTurnId === event.turnId) next.activeTurnId = null;
    clearRunningContextCompaction(next, event.turnId);
    const turn = draft.mutableTurn(event.turnId, event.createdAt);
    if (turn) {
      turn.status = turn.status === 'failed' || turn.status === 'cancelled' ? turn.status : 'completed';
      turn.completedAt = turn.completedAt ?? event.createdAt;
    }
    return normalizeLegacyAssistantPhasesForTurn(next, event.turnId);
  }

  if (isRuntimeThreadProjectionIgnoredEvent(event)) return next;
  return assertNeverRuntimeEvent(event);
}

function recordThreadMessageReceipts(thread: RuntimeThread, messages: readonly RuntimeMessage[]): void {
  const deliveries = thread.mailboxDeliveries;
  if (!deliveries?.some((delivery) => delivery.threadMessage && !delivery.consumed)) return;
  const receipts = new Set(messages.filter((message) => message.threadMessage && message.visibility === 'model').map(({ id }) => id));
  if (!receipts.size) return;
  thread.mailboxDeliveries = deliveries.map((delivery) => (
    delivery.threadMessage && !delivery.consumed && receipts.has(mailboxMessageId(delivery.id))
      ? { ...delivery, consumed: true }
      : delivery
  ));
}

function removeThreadMessages(thread: RuntimeThread, ids: Set<string>): void {
  // Forks copy the peer messages without the mailbox ledger, so pair by the transcript ID.
  for (const message of thread.messages) {
    if (!message.threadMessage || !ids.has(message.id)) continue;
    const receiptId = threadMessageReceiptId(message.id);
    if (receiptId) ids.add(receiptId);
  }
  if (thread.fileChangeGroups) {
    thread.fileChangeGroups = Object.fromEntries(Object.entries(thread.fileChangeGroups)
      .map(([turnId, operations]) => [turnId, operations.filter((operation) => !ids.has(operation.messageId))]));
  }
  const previous = thread.messages;
  thread.messages = removeMessagesWithNativeCompaction(previous, ids);
  clearInterruptedUserInputFlagIfEmpty(thread);
  const remainingIds = new Set(thread.messages.map((message) => message.id));
  if (thread.queuedTurnInputs?.some((input) => input.userInputReply)) {
    thread.queuedTurnInputs = thread.queuedTurnInputs.filter(({ userInputReply }) => !userInputReply
      || (remainingIds.has(userInputReply.questionMessageId) && remainingIds.has(userInputReply.resultMessageId)));
  }
  const removedTurnIds = new Set(previous
    .filter((message) => message.turnId && !remainingIds.has(message.id))
    .map((message) => message.turnId!));
  if (thread.contextCompaction?.notice?.nativeSourceMessageIds?.some((id) => !remainingIds.has(id))) {
    thread.contextCompaction = undefined;
  }
  pruneRemovedTurns(thread, removedTurnIds);
  refreshThreadSummary(thread);
}

function clearInterruptedUserInputFlagIfEmpty(thread: RuntimeThread): void {
  if (thread.hasInterruptedUserInput && !thread.messages.some((message) =>
    message.toolRuns?.some((run) => run.interruptedUserInput),
  )) delete thread.hasInterruptedUserInput;
}

function appendMessageStreamPart(
  message: RuntimeMessage,
  type: 'content' | 'reasoning',
  content: string,
): void {
  if (!content) return;
  const parts = message.streamParts ?? [];
  const previous = parts.at(-1);
  if (previous?.type === type) {
    previous.content += content;
  } else {
    parts.push({ type, content });
  }
  message.streamParts = parts;
}

function assertNeverRuntimeEvent(event: never): never {
  throw new Error(`Unhandled runtime event in thread projection: ${JSON.stringify(event)}`);
}

/**
 * 统一处理所有“新建可见消息”的投影副作用。
 *
 * Goal 首轮消息与 goal_updated 原子提交，普通消息走 message.created；两条事件链
 * 必须共享摘要、标题和 hook 绑定规则，避免重放结果产生分叉。
 */
function appendCreatedMessage(
  thread: RuntimeThread,
  source: RuntimeMessage,
  createdAt: string,
): void {
  if (thread.messages.some((message) => message.id === source.id)) return;
  const message = cloneMessage(source);
  attachPendingHookRunsToMessage(thread, message, createdAt);
  thread.messages.push(message);
  refreshThreadSummary(thread);
  if (
    isTranscriptVisibleMessage(source)
    && !source.threadMessage
    && thread.title === DEFAULT_THREAD_TITLE
    && source.role === 'user'
  ) {
    thread.title = fallbackThreadTitle(source.content, source.attachments?.length) || thread.title;
  }
}
