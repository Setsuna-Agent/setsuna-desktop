import type {
  RuntimeApprovalAvailableDecision,
  RuntimeApprovalResolutionSource,
  RuntimeApprovalReviewAssessment,
  RuntimeApprovalRetryKind,
  RuntimeExecPolicyAmendment,
  RuntimeMcpElicitation,
  RuntimeNetworkApprovalContext,
  RuntimeNetworkPolicyAmendment,
  RuntimePermissionApprovalContext,
  RuntimeUserInputRequest,
} from './approvals.js';
import type { RuntimeInputMessageAttachment, RuntimeMessageAttachment } from './attachments.js';
import type { RuntimeApprovalReviewer, RuntimeConfiguredModelReference } from './config.js';
import type { RuntimeHookSource } from './hooks.js';
import type { RuntimeMemoryCitation } from './memory.js';
import type {
  RuntimeAssistantMessagePhase,
  RuntimeMessagePromptSource,
  RuntimeMessageProviderMetadata,
  RuntimeMessageRole,
} from './message-metadata.js';
import type { RuntimePluginReference } from './plugin-reference.js';
import type {
  RuntimeModelRequestStepSnapshot,
  RuntimeThreadModelBinding,
  RuntimeModelVerification,
  RuntimeSafetyBuffering,
  RuntimeStreamItem,
  RuntimeToolCall,
  RuntimeToolResultRef,
} from './provider.js';
import { reviewMarkdownLinksByLabelStart } from './review/markdown-link-scanner.js';
import type { RuntimeContextCompactionNotice, RuntimeThreadContextCompactionState, RuntimeContextUsageBaseline } from './thread-context.js';
import type { RuntimeUsage } from './usage.js';
import type { ThreadFileChangeState } from './workspace.js';
import type { RuntimeFileChangeGroups } from './workspace/file-change-group-types.js';
import type { RuntimeThreadMessagePageInfo } from './threads/message-page.js';
import type { RuntimeMailboxDeliveryRecord, RuntimeThreadMessageOrigin } from './threads/mailbox.js';
import { cloneRuntimeSkillReferences, type RuntimeSkillReference } from './threads/skill-references.js';
import { visibleTextOutsideThinkTags } from './swe/think-tag-scanner.js';

export type * from './message-metadata.js';
export type * from './thread-context.js';
export type * from './threads/message-page.js';
export type { RuntimeMailboxDeliveryRecord } from './threads/mailbox.js';
export * from './threads/skill-references.js';

export type RuntimeAutomationTaskReference = {
  id: string;
  title: string;
};

/** References the persisted question and filtered tool result used for a form continuation. */
export type RuntimeUserInputReply = { questionMessageId: string; resultMessageId: string };

export type RuntimeMessage = {
  /** Authorizes host capabilities for generated answers. Local presentation is independent. */
  responseFormats?: string[];
  id: string;
  clientId?: string;
  turnId?: string;
  /** Display-only operation scope inferred for legacy messages without a turnId. */
  fileChangeGroupId?: string;
  role: RuntimeMessageRole;
  /** 用户输入的领域类型；普通消息可省略，特殊任务由 transcript 使用独立标识展示。 */
  inputKind?: RuntimeMessageInputKind;
  promptSource?: RuntimeMessagePromptSource;
  userInputReply?: RuntimeUserInputReply & {
    /** Exact prompt approved by turn-start hooks. Null withholds the input; older records omit it. */
    modelInput?: string | null;
  };
  threadMessage?: RuntimeThreadMessageOrigin;
  /** 自动化任务触发该轮执行时记录来源任务；任务改名或删除后仍保留历史标识。 */
  automationTask?: RuntimeAutomationTaskReference;
  editorContext?: RuntimeEditorContext;
  content: string;
  /** 超限工具结果的本地引用；content 只保留有界首尾摘要，可用 read_tool_result 分页恢复。 */
  toolResultRef?: RuntimeToolResultRef;
  /** Ordered structured stream channels; absent only for historical tag-based messages. */
  streamParts?: RuntimeMessageStreamPart[];
  /** 该条用户输入显式选择的 Skill；用于历史消息恢复结构化引用样式。 */
  skillIds?: string[];
  /** Skills carried into a resumed child for execution and replay, independently of the user's choices. */
  inheritedSkillIds?: string[];
  /** 精确记录序列化 Skill 词槽的位置，避免把同名普通正文误渲染成引用。 */
  skillReferences?: RuntimeSkillReference[];
  createdAt: string;
  completedAt?: string;
  status?: 'streaming' | 'complete' | 'error';
  /** Missing while streaming means the runtime has not resolved presentation yet. */
  phase?: RuntimeAssistantMessagePhase;
  visibility?: 'transcript' | 'model';
  error?: string;
  attachments?: RuntimeMessageAttachment[];
  contextCompaction?: RuntimeContextCompactionNotice;
  goalMode?: RuntimeGoalLifecycleNotice;
  reviewMode?: RuntimeReviewModeNotice;
  planMode?: RuntimePlanModeNotice;
  providerMetadata?: RuntimeMessageProviderMetadata;
  memoryCitation?: RuntimeMemoryCitation;
  toolCallId?: string;
  toolName?: string;
  toolCalls?: RuntimeToolCall[];
  toolRuns?: RuntimeToolRun[];
  hookRuns?: RuntimeHookRun[];
};

export type RuntimeMessageStreamPart = {
  type: 'content' | 'reasoning';
  content: string;
};

export type RuntimeReviewModeNotice = {
  kind: 'entered' | 'exited';
  review: string;
  /** Provider-boundary reasoning was already separated; absent on historical tag envelopes. */
  reasoningSeparated?: true;
  /** Parsed review output used by the transcript summary and diff annotations. */
  findings?: RuntimeReviewFinding[];
  summary?: string;
};

export type RuntimeReviewFinding = {
  body: string;
  endLine?: number;
  path: string;
  priority: 'P0' | 'P1' | 'P2' | 'P3';
  startLine: number;
  title: string;
};

export type RuntimeReviewResult = {
  findings: RuntimeReviewFinding[];
  summary: string;
};

/** Parse the stable review profile output into data shared by runtime and UI. */
export function parseRuntimeReviewResult(review: string, options: { legacyThinkTags?: boolean } = {}): RuntimeReviewResult {
  const normalized = (
    options.legacyThinkTags === false ? review : visibleTextOutsideThinkTags(review)
  ).trim();
  if (!normalized) return { findings: [], summary: '' };

  const lines = normalized.split(/\r?\n/u);
  const findings: RuntimeReviewFinding[] = [];
  const summaryLines: string[] = [];
  let current: (RuntimeReviewFinding & { bodyLines: string[] }) | null = null;

  const finishCurrent = () => {
    if (!current) return;
    const { bodyLines, ...finding } = current;
    findings.push({ ...finding, body: bodyLines.join('\n').trim() });
    current = null;
  };

  for (const line of lines) {
    const header = parseReviewFindingHeader(normalizeReviewFindingHeader(line));
    if (header) {
      finishCurrent();
      current = {
        ...header,
        body: '',
        bodyLines: [],
      };
      continue;
    }
    if (current) current.bodyLines.push(line);
    else summaryLines.push(line);
  }
  finishCurrent();

  return {
    findings,
    summary: summaryLines.join('\n').trim(),
  };
}

// Scan the stable `[P0-P3] title — path:line` header in one forward pass.
// Model output is untrusted, and the former multi-greedy expression could
// backtrack polynomially on long malformed lines. The latest valid delimiter
// wins so titles may quote an em dash; the first location after that delimiter
// remains the stable annotation target when providers append more locations.
function parseReviewFindingHeader(line: string): RuntimeReviewFinding | null {
  const priority = reviewPriorityPrefix(line);
  if (!priority) return null;

  let cursor = priority.contentStart;
  let delimiterVersion = 0;
  let resolvedVersion = -1;
  let titleEnd = -1;
  let pathStart = -1;
  const markdownLinksByLabelStart = reviewMarkdownLinksByLabelStart(line);
  let locationCandidate: {
    endLine?: number;
    pathEnd: number;
    pathStart: number;
    startLine: number;
    titleEnd: number;
  } | null = null;

  while (cursor < line.length) {
    if (cursor === pathStart && line[cursor] === '[') {
      const markdownLink = markdownLinksByLabelStart.get(cursor);
      if (markdownLink) {
        const labelLocation = reviewLocationWithin(
          line,
          cursor + 1,
          markdownLink.labelEnd,
        );
        const targetLocation = reviewLocationWithin(
          line,
          markdownLink.targetStart,
          markdownLink.targetEnd,
        );
        const linkedLocation = targetLocation ?? labelLocation;
        if (linkedLocation) {
          locationCandidate = {
            titleEnd,
            pathStart: targetLocation ? markdownLink.targetStart : cursor + 1,
            pathEnd: linkedLocation.pathEnd,
            startLine: linkedLocation.startLine,
            ...(linkedLocation.endLine !== undefined ? { endLine: linkedLocation.endLine } : {}),
          };
          resolvedVersion = delimiterVersion;
          cursor = markdownLink.targetEnd + 1;
          continue;
        }
        // A descriptive link without a location belongs to the title; the real location may
        // still follow it, so resume path scanning after the link instead of treating the
        // delimiter as resolved.
        cursor = markdownLink.targetEnd + 1;
        while (cursor < line.length && (
          isReviewWhitespace(line[cursor]) || line[cursor] === ',' || line[cursor] === ';'
        )) {
          cursor += 1;
        }
        pathStart = cursor;
        continue;
      }
    }

    if (isReviewWhitespace(line[cursor])) {
      const whitespaceStart = cursor;
      while (isReviewWhitespace(line[cursor])) cursor += 1;
      if (isReviewFindingDelimiter(line[cursor]) && isReviewWhitespace(line[cursor + 1])) {
        cursor += 1;
        while (isReviewWhitespace(line[cursor])) cursor += 1;
        delimiterVersion += 1;
        titleEnd = whitespaceStart;
        pathStart = cursor;
        continue;
      }
      continue;
    }

    if (line[cursor] === ':' && pathStart >= 0 && resolvedVersion !== delimiterVersion) {
      const location = reviewLocationAt(line, cursor);
      if (location) {
        locationCandidate = {
          titleEnd,
          pathStart,
          pathEnd: cursor,
          startLine: location.startLine,
          ...(location.endLine !== undefined ? { endLine: location.endLine } : {}),
        };
        resolvedVersion = delimiterVersion;
        cursor = location.end;
        continue;
      }
    }

    cursor += 1;
  }

  if (!locationCandidate) return null;
  const title = line.slice(priority.contentStart, locationCandidate.titleEnd).trim();
  const rawPath = line.slice(locationCandidate.pathStart, locationCandidate.pathEnd).trim();
  const path = rawPath.startsWith('`')
    ? rawPath.slice(1, rawPath.endsWith('`') ? -1 : undefined).trim()
    : rawPath;
  if (!title || !path) return null;

  return {
    priority: priority.priority,
    title,
    path,
    startLine: locationCandidate.startLine,
    ...(locationCandidate.endLine && locationCandidate.endLine !== locationCandidate.startLine
      ? { endLine: locationCandidate.endLine }
      : {}),
    body: '',
  };
}

function reviewPriorityPrefix(line: string): {
  contentStart: number;
  priority: RuntimeReviewFinding['priority'];
} | null {
  if (
    line.length < 6
    || line[0] !== '['
    || line[1] !== 'P'
    || line[2] < '0'
    || line[2] > '3'
    || line[3] !== ']'
    || !isReviewWhitespace(line[4])
  ) return null;

  let contentStart = 5;
  while (isReviewWhitespace(line[contentStart])) contentStart += 1;
  return {
    contentStart,
    priority: `P${line[2]}` as RuntimeReviewFinding['priority'],
  };
}

function reviewLocationAt(line: string, colonIndex: number, additionalSuffix?: string): {
  end: number;
  endLine?: number;
  startLine: number;
} | null {
  let cursor = colonIndex + 1;
  const startDigits = cursor;
  while (isAsciiDigit(line[cursor])) cursor += 1;
  if (cursor === startDigits) return null;

  const startLine = Number(line.slice(startDigits, cursor));
  let endLine: number | undefined;
  if (line[cursor] === '-') {
    const endDigits = cursor + 1;
    cursor = endDigits;
    while (isAsciiDigit(line[cursor])) cursor += 1;
    if (cursor === endDigits) return null;
    endLine = Number(line.slice(endDigits, cursor));
  }
  if (line[cursor] === '`') cursor += 1;

  const suffixStart = line[cursor];
  if (
    suffixStart !== undefined
    && !isReviewWhitespace(suffixStart)
    && suffixStart !== '（'
    && suffixStart !== '('
    && suffixStart !== '，'
    && suffixStart !== ','
    && suffixStart !== ';'
    && suffixStart !== ')'
    && suffixStart !== additionalSuffix
  ) return null;
  if (!Number.isSafeInteger(startLine) || (endLine !== undefined && !Number.isSafeInteger(endLine))) return null;

  return { end: cursor, startLine, ...(endLine !== undefined ? { endLine } : {}) };
}

function reviewLocationWithin(line: string, start: number, end: number) {
  for (let cursor = start; cursor < end; cursor += 1) {
    const location = line[cursor] === ':' ? reviewLocationAt(line, cursor, ']') : null;
    if (location && location.end <= end) return { ...location, pathEnd: cursor };
  }
  return null;
}

function isReviewFindingDelimiter(value: string | undefined): boolean {
  return value === '—' || value === '–' || value === '-';
}

function isReviewWhitespace(value: string | undefined): boolean {
  return value !== undefined && value.trim() === '';
}

function isAsciiDigit(value: string | undefined): boolean {
  return value !== undefined && value >= '0' && value <= '9';
}

/** Reparse persisted raw text so historical notices benefit from parser fixes. */
export function normalizeRuntimeReviewNotice(notice: RuntimeReviewModeNotice): RuntimeReviewModeNotice {
  if (notice.kind !== 'exited') return notice;
  const parsed = parseRuntimeReviewResult(notice.review, {
    legacyThinkTags: notice.reasoningSeparated !== true,
  });
  if (parsed.findings.length || !notice.findings?.length) {
    return { ...notice, ...parsed };
  }
  return notice;
}

function normalizeReviewFindingHeader(line: string): string {
  let normalized = line.trim()
    .replace(/^#{1,6}\s+/u, '')
    .replace(/^[-+*]\s+/u, '');
  if (
    (normalized.startsWith('**') && normalized.endsWith('**'))
    || (normalized.startsWith('__') && normalized.endsWith('__'))
  ) {
    normalized = normalized.slice(2, -2).trim();
  }
  return normalized;
}

/** 仅用于读取旧线程；runtime 不再创建或更新 Plan mode 消息。 */
export type RuntimePlanModeNotice = {
  mode: 'plan';
  status: 'awaiting_confirmation' | 'accepted' | 'dismissed';
};

export type RuntimeThreadTurnTaskKind = 'regular' | 'compact' | 'review' | 'goal' | 'user_shell' | 'subagent';

export type RuntimeThreadTurnStatus = 'in_progress' | 'completed' | 'failed' | 'cancelled';

export type RuntimeThreadTurnTokenCount = {
  createdAt: string;
  modelContextWindow?: number;
  tokensUntilCompaction?: number;
  usage: RuntimeUsage;
};

export type RuntimeThreadTurnStepSnapshot = {
  createdAt: string;
  snapshot: RuntimeModelRequestStepSnapshot;
};
export type RuntimeThreadTurn = {
  id: string;
  completedAt?: string;
  diff?: string;
  error?: string;
  input?: string;
  items: RuntimeStreamItem[];
  modelBinding?: RuntimeThreadModelBinding;
  modelVerifications?: RuntimeModelVerification[];
  safetyBuffering?: RuntimeSafetyBuffering;
  startedAt?: string;
  status?: RuntimeThreadTurnStatus;
  stepSnapshots?: RuntimeThreadTurnStepSnapshot[];
  taskKind?: RuntimeThreadTurnTaskKind;
  tokenCounts?: RuntimeThreadTurnTokenCount[];
};
export type RuntimeThreadGoalStatus = 'active' | 'paused' | 'blocked' | 'usageLimited' | 'budgetLimited' | 'complete';

export type RuntimeThreadGoalStopReasonCode =
  | 'userPaused'
  | 'turnCancelled'
  | 'runtimeReloaded'
  | 'budgetReached'
  | 'noProgress'
  | 'continuationLimit'
  | 'runtimeError'
  | 'usageLimited';

export type RuntimeThreadGoalStopReason = {
  code: RuntimeThreadGoalStopReasonCode;
  message?: string;
};

export type RuntimeThreadGoalSafetyState = {
  automaticTurns: number;
  consecutiveNoProgressTurns: number;
  lastProgressFingerprint?: string;
  /** Bounded recent evidence used to detect short repeating work cycles. */
  recentProgressFingerprints?: string[];
};
export type RuntimeThreadGoalExecutionOptions = {
  /** 创建 Goal 时绑定的输入资源和执行选项，后续自动续轮会保持同一语义。 */
  attachments?: RuntimeInputMessageAttachment[];
  modelSelection?: RuntimeConfiguredModelReference;
  /** 首轮 Goal 对应的可见用户消息，用于避免重复向模型附加同一批附件。 */
  sourceMessageId?: string;
  skillIds?: string[];
  skillReferences?: RuntimeSkillReference[];
  thinking?: boolean;
  thinkingEffort?: string;
};
export type RuntimeThreadGoal = {
  version: 1;
  id: string;
  threadId: string;
  objective: string;
  status: RuntimeThreadGoalStatus;
  /** Legacy persisted field. New Goal writes always normalize this to null. */
  tokenBudget: number | null;
  tokensUsed: number;
  timeUsedSeconds: number;
  /** Highest persisted event sequence already examined for Goal usage accounting. */
  accountedThroughSeq?: number;
  createdAt: number;
  updatedAt: number;
  stopReason?: RuntimeThreadGoalStopReason;
  safety?: RuntimeThreadGoalSafetyState;
  execution?: RuntimeThreadGoalExecutionOptions;
};
export type RuntimeGoalExitKind =
  | 'blocked'
  | 'usageLimited'
  | 'complete';

/** Legacy transcript notices may still contain lifecycle kinds hidden by current clients. */
export type RuntimeGoalLifecycleKind =
  | 'active'
  | 'continuation'
  | 'paused'
  | 'resumed'
  | 'budgetLimited'
  | 'cleared'
  | RuntimeGoalExitKind;

export type RuntimeGoalLifecycleNotice = {
  kind: RuntimeGoalLifecycleKind;
  goal: RuntimeThreadGoal;
};

export type RuntimeGoalExitNotice = {
  kind: RuntimeGoalExitKind;
  goal: RuntimeThreadGoal;
};

export function cloneRuntimeThreadGoal(goal: RuntimeThreadGoal): RuntimeThreadGoal {
  return {
    ...goal,
    stopReason: goal.stopReason ? { ...goal.stopReason } : undefined,
    safety: goal.safety ? {
      ...goal.safety,
      recentProgressFingerprints: goal.safety.recentProgressFingerprints
        ? [...goal.safety.recentProgressFingerprints]
        : undefined,
    } : undefined,
    execution: goal.execution ? {
      ...goal.execution,
      attachments: goal.execution.attachments?.map((attachment) => ({ ...attachment })),
      modelSelection: goal.execution.modelSelection ? { ...goal.execution.modelSelection } : undefined,
      skillIds: goal.execution.skillIds ? [...goal.execution.skillIds] : undefined,
      skillReferences: cloneRuntimeSkillReferences(goal.execution.skillReferences),
    } : undefined,
  };
}

export type RuntimeThreadGoalPatch = {
  objective?: string;
  status?: RuntimeThreadGoalStatus;
};

export type RuntimeMessageInputKind = 'message' | 'goal' | 'review' | 'subagent_task';

/** Review 通过专用启动接口执行，不进入普通消息队列。 */
export type RuntimeQueuedTurnInputKind = Exclude<RuntimeMessageInputKind, 'review' | 'subagent_task'>;

export function normalizeRuntimeQueuedTurnInputKind(value: unknown): RuntimeQueuedTurnInputKind {
  // 已持久化的旧版 plan 队列项在升级后按普通消息继续执行，避免遗留队列卡住。
  return value === 'goal' ? 'goal' : 'message';
}

/** A validated queue item follows its owning design chat through file moves. Older snapshots have no owner. */
export type RuntimeEditorSelection = Readonly<{ documentId: string; ids: readonly string[]; ownerThreadId?: string }>;

/** The editor attachment and the requested number of alternatives are independent of the user's text. */
export type RuntimeEditorContext = Readonly<{ reference: string; variantCount?: number }>;

/**
 * 等待当前轮次结束后再作为独立用户轮次发送的输入。
 *
 * 它与 active turn 内的 steer 不同：排队期间不会进入 transcript，也不会被当前
 * 模型请求消费；只有被调度或手动立即发送后才会生成真正的用户消息。
 */
export type RuntimeQueuedTurnInput = {
  acceptedResponseFormats?: string[];
  editorContext?: RuntimeEditorContext;
  /** Editor target captured when this input entered the queue. */
  editorSelection?: RuntimeEditorSelection;
  id: string;
  /** 旧版本持久化项可能缺失该字段，读取时按 message 归一化。 */
  kind?: RuntimeQueuedTurnInputKind;
  input: string;
  /** The persisted question and answer used to continue a form interrupted by a restart. */
  userInputReply?: RuntimeUserInputReply;
  clientId?: string;
  attachments?: RuntimeInputMessageAttachment[];
  modelSelection?: RuntimeConfiguredModelReference;
  skillIds?: string[];
  skillReferences?: RuntimeSkillReference[];
  thinking?: boolean;
  thinkingEffort?: string;
  createdAt: string;
  updatedAt?: string;
};

export type RuntimeGitInfo = {
  sha: string | null;
  branch: string | null;
  originUrl: string | null;
};

export type RuntimeThreadMemoryMode = 'enabled' | 'disabled' | 'polluted';

export type RuntimeToolRunStatus = 'pending_approval' | 'running' | 'success' | 'error' | 'rejected' | 'cancelled';

export type RuntimeToolRunPhase = 'preparing' | 'executing';

export type RuntimeHookRunEventName = 'PreToolUse' | 'PermissionRequest' | 'PostToolUse' | 'PreCompact' | 'PostCompact' | 'SessionStart' | 'SubagentStart' | 'UserPromptSubmit' | 'SubagentStop' | 'Stop';

export type RuntimeHookRunStatus = 'running' | 'completed' | 'failed' | 'blocked' | 'stopped';

export type RuntimeHookOutputEntryKind = 'warning' | 'stop' | 'feedback' | 'context' | 'error';

export type RuntimeHookOutputEntry = {
  kind: RuntimeHookOutputEntryKind;
  text: string;
};

export type RuntimeHookRun = {
  id: string;
  turnId?: string;
  toolCallId?: string;
  toolName?: string;
  eventName: RuntimeHookRunEventName;
  handlerType: 'command';
  status: RuntimeHookRunStatus;
  command?: string;
  matcher?: string | null;
  lastAssistantMessagePreview?: string;
  promptPreview?: string;
  statusMessage?: string | null;
  sourcePath?: string;
  source?: RuntimeHookSource;
  pluginId?: string;
  message?: string;
  entries?: RuntimeHookOutputEntry[];
  stdoutPreview?: string;
  stderrPreview?: string;
  durationMs?: number;
  startedAt?: string;
  completedAt?: string;
};

export type RuntimeToolRun = {
  id: string;
  name: string;
  plugin?: RuntimePluginReference;
  source?: 'agent' | 'userShell';
  status: RuntimeToolRunStatus;
  phase?: RuntimeToolRunPhase;
  argumentsPreview?: string;
  argumentsLength?: number;
  resultPreview?: string;
  data?: unknown;
  durationMs?: number;
  preparedAt?: string;
  startedAt?: string;
  completedAt?: string;
  approvalId?: string;
  /** Original scope shown to the user, independent of the tool's later execution preview. */
  approvalArgumentsPreview?: string;
  approvalReason?: string;
  approvalReviewer?: RuntimeApprovalReviewer;
  approvalRetryKind?: RuntimeApprovalRetryKind;
  approvalAdditionalPermissions?: unknown;
  approvalStatus?: 'pending' | 'approved' | 'rejected' | 'cancelled';
  approvalMessage?: string;
  approvalResolutionSource?: RuntimeApprovalResolutionSource;
  approvalReviewAssessment?: RuntimeApprovalReviewAssessment;
  availableApprovalDecisions?: RuntimeApprovalAvailableDecision[];
  proposedExecPolicyAmendment?: RuntimeExecPolicyAmendment;
  networkApprovalContext?: RuntimeNetworkApprovalContext;
  proposedNetworkPolicyAmendments?: RuntimeNetworkPolicyAmendment[];
  permissionApprovalContext?: RuntimePermissionApprovalContext;
  elicitation?: RuntimeMcpElicitation;
  userInput?: RuntimeUserInputRequest;
  /** The form still accepts an answer after the execution that requested it ended. */
  interruptedUserInput?: true;
  hookRuns?: RuntimeHookRun[];
};

export type RuntimeThreadKind = 'regular' | 'side';

/** A null entity ID keeps the feature provenance after its originating entity is deleted. */
export type RuntimeThreadOrigin = { featureId: string; entityId: string | null };

export type RuntimeActiveTurnState = 'running' | 'waiting_for_approval' | 'waiting_for_input';

export type RuntimeThreadSummary = {
  id: string;
  kind?: RuntimeThreadKind;
  /** Conversations owned by a feature are listed in that feature's navigation. */
  featureId?: string;
  origin?: RuntimeThreadOrigin;
  activeTurnId?: string | null;
  /** Live list projection; never persisted or inferred from the last message. */
  activeTurnState?: RuntimeActiveTurnState | null;
  hasInterruptedUserInput?: true;
  forkedFromId?: string;
  parentThreadId?: string;
  projectId?: string;
  /** Backing workspace for this conversation; projectId remains its sidebar ownership. */
  workspaceId?: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  archived: boolean;
  memoryMode?: RuntimeThreadMemoryMode;
  gitInfo?: RuntimeGitInfo | null;
  messageCount: number;
  lastMessagePreview: string;
  /** Search-only fields. Older runtimes may provide a preview without a message id. */
  searchMatchPreview?: string;
  searchMatchMessageId?: string;
};
export type RuntimeThread = RuntimeThreadSummary & {
  /** Last successful undo/reapply for each tool-call batch, projected from runtime events. */
  fileChangeStates?: Record<string, ThreadFileChangeState>;
  /** Display-only complete operation sets for turns in a paged snapshot; no undo bodies. */
  fileChangeGroups?: RuntimeFileChangeGroups;
  contextCompaction?: RuntimeThreadContextCompactionState;
  contextUsageBaseline?: RuntimeContextUsageBaseline;
  /** Budgets sampled before this history mutation no longer describe the current context. */
  contextBudgetInvalidatedAtSeq?: number;
  mailboxDeliveries?: RuntimeMailboxDeliveryRecord[];
  modelBinding?: RuntimeThreadModelBinding;
  /** Project skill defaults captured when this conversation is created; applied on every turn. */
  defaultSkillIds?: string[];
  /** Present only on paged REST snapshots; persisted runtime snapshots omit it. */
  messagePage?: RuntimeThreadMessagePageInfo;
  pendingHookRuns?: RuntimeHookRun[];
  queuedTurnInputs?: RuntimeQueuedTurnInput[];
  turns?: RuntimeThreadTurn[];
  messages: RuntimeMessage[];
  lastSeq: number;
};
export type RuntimeMessagePage = RuntimeThreadMessagePageInfo & {
  messages: RuntimeMessage[];
  fileChangeGroups?: RuntimeFileChangeGroups;
};

export type ThreadQuery = {
  search?: string;
  includeArchived?: boolean;
  /** Include feature-owned conversations in global search. */
  includeFeatures?: boolean;
  ancestorThreadId?: string;
  parentThreadId?: string;
  scope?: 'all' | 'global' | 'project';
  projectId?: string;
};

export type ThreadList = {
  threads: RuntimeThreadSummary[];
};

export type CreateThreadWorkspaceInput = {
  /** Use the project directory or create a worktree from its current checkout. */
  workspaceMode?: 'local' | 'worktree';
  /** Reuse a worktree returned by the owning project's list. Exclusive with workspaceMode. */
  existingWorktreeId?: string;
};

export type CreateThreadInput = CreateThreadWorkspaceInput & {
  title?: string;
  projectId?: string;
  forkedFromId?: string;
  parentThreadId?: string;
  memoryMode?: RuntimeThreadMemoryMode;
};

export type ForkThreadInput = {
  /** Inclusive persisted message boundary, never a renderer display-item id. */
  messageId: string;
  target: 'workspace' | 'worktree';
};

export type ThreadPatch = {
  title?: string;
  archived?: boolean;
  /** Clear the device-local worktree binding and resume in the owning project. */
  workspaceId?: null;
  modelSelection?: RuntimeConfiguredModelReference; // Future turns only; active turns keep their snapshot.
};
export type ThreadMemoryModePatch = {
  mode: RuntimeThreadMemoryMode;
};

export type SendTurnInput = {
  acceptedResponseFormats?: string[];
  input: string;
  editorContext?: RuntimeEditorContext;
  clientId?: string;
  attachments?: RuntimeInputMessageAttachment[];
  modelSelection?: RuntimeConfiguredModelReference;
  skillIds?: string[];
  skillReferences?: RuntimeSkillReference[];
  thinking?: boolean;
  thinkingEffort?: string;
};

export type SteerTurnInput = {
  input: string;
  expectedTurnId: string;
  clientId?: string;
  attachments?: RuntimeInputMessageAttachment[];
  skillIds?: string[];
  skillReferences?: RuntimeSkillReference[];
  thinking?: boolean;
  thinkingEffort?: string;
};

export type QueueTurnInput = Omit<SteerTurnInput, 'expectedTurnId'> & {
  acceptedResponseFormats?: string[];
  editorContext?: RuntimeEditorContext;
  /**
   * 旧客户端省略时按普通消息处理；runtime 持久化后始终写入显式类型。
   */
  kind?: RuntimeQueuedTurnInputKind;
  modelSelection?: RuntimeConfiguredModelReference;
};

export type QueuedTurnInputDisposition = 'queued' | 'started' | 'steered';

export type QueuedTurnInputResponse = {
  accepted: true;
  disposition: QueuedTurnInputDisposition;
  queuedInputId: string;
  turnId: string | null;
};

export type DeleteQueuedTurnInputResponse = {
  deleted: boolean;
};

export type ReorderQueuedTurnInputsInput = {
  /** Complete queue order; stale, missing or duplicate IDs are rejected atomically. */
  inputIds: string[];
};

export type ReorderQueuedTurnInputsResponse = {
  reordered: boolean;
};

export type SendTurnResponse = {
  accepted: true;
  turnId: string;
};

/**
 * startTurn 既可能立即启动，也可能因为线程忙碌或队列被编辑而仅完成持久化。
 */
export type StartTurnResponse = SendTurnResponse | QueuedTurnInputResponse;

export type MessagePatch = {
  content: string;
  /** undefined 保留原附件；空数组移除全部附件。 */
  attachments?: RuntimeInputMessageAttachment[];
  skillIds?: string[];
  skillReferences?: RuntimeSkillReference[];
};

export type MessageDeleteInput = {
  messageIds: string[];
  /** Chat deletion resolves complete question/answer turns before persisting IDs. */
  scope?: 'messages' | 'turns';
};

export type RegenerateMessageInput = {
  acceptedResponseFormats?: string[];
  content?: string;
  /** undefined 保留原附件；空数组移除全部附件。 */
  attachments?: RuntimeInputMessageAttachment[];
  skillIds?: string[];
  skillReferences?: RuntimeSkillReference[];
  thinking?: boolean;
  thinkingEffort?: string;
};
