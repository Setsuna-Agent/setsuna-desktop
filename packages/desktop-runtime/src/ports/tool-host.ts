import type {
  ModelRequest,
  RuntimeEnvironment,
  RuntimeInterfaceLanguage,
  RuntimeMessage,
  RuntimePermissionProfile,
  RuntimePluginReference,
  RuntimeSandboxWorkspaceWrite,
  RuntimeThreadGoalExecutionOptions,
  RuntimeToolChoice,
  RuntimeToolDefinition,
  RuntimeToolDiscoveryFailure,
} from '@setsuna-desktop/contracts';

export type ToolExecutionEnvironment = RuntimeEnvironment;

export type ThreadMessagingScope = {
  recipients: ReadonlySet<string>;
  replies: ReadonlyMap<string, string>;
};

export type ToolExecutionContext = {
  responseFormats?: string[];
  threadId: string;
  /** Persisted collaboration parent whose workspace displays this agent's pages. */
  parentThreadId?: string;
  /** Persisted conversation ownership, including while its optional Feature is unavailable. */
  featureId?: string;
  /** 当前设置中的语言，仅用于内置提示词和工具说明，不改写外部工具内容。 */
  interfaceLanguage?: RuntimeInterfaceLanguage;
  projectId?: string;
  turnId?: string;
  /** Only the root conversation has a renderer listening for interactive canvas requests. */
  mainConversation?: boolean;
  /** User-selected recipients and current-turn reply receipts resolved from persisted inputs. */
  threadMessaging?: ThreadMessagingScope;
  /** Model tool policy is independent of the process sandbox used for review commands. */
  toolAccess?: 'all' | 'read-only' | 'none';
  /** Only suggest follow-up calls available to this sample, regardless of OS sandbox mode. */
  advertisedToolNames?: readonly string[];
  inputClientId?: string;
  toolCallId?: string;
  /** Runtime-owned identity shared by all tools generated in one model sampling step. */
  samplingStepId?: string;
  /** Only the originating nested call can read its binary payload. Never serialize bytes into events or approval inputs. */
  programBytes?: () => Uint8Array;
  modelCapabilities?: {
    supportsImages: boolean;
  };
  environment?: ToolExecutionEnvironment;
  permissionProfile?: RuntimePermissionProfile;
  /** Turn-scoped inspection policy cannot be widened through session grants or sandbox retries. */
  readOnly?: boolean;
  /** Host-owned scheduled execution; interactive tools must not wait for a user. */
  unattended?: boolean;
  sandboxWorkspaceWrite?: RuntimeSandboxWorkspaceWrite;
  /** Per-turn roots available to host file-reading tools but never delegated to a shell sandbox. */
  directToolReadableRoots?: string[];
  features?: Record<string, boolean>;
  /** Plugin references from the assigned task used for routing and attribution. */
  selectedPluginIds?: readonly string[];
  /** Choices from the user's own inputs in this turn, excluding delegated tasks and inherited skills. */
  userSelections?: { pluginIds: readonly string[]; skillIds: readonly string[] };
  sandbox?: ToolSandboxAttempt;
  signal?: AbortSignal;
  onToolOutputDelta?(delta: ToolOutputDelta): void;
  /** An opaque snapshot binds execution. Null means a file preview produced no applicable change. */
  expectedPreviewIntegrityToken?: string | null;
  /** Only auto-authorized local edits may reconcile a changed preview. */
  automaticFileBase?: ReadonlyMap<string, string | null>;
  /** Versions already accessible before a patch requested extra paths. */
  fileAccessBase?: ReadonlyMap<string, string>;
};

/**
 * runtime 工具执行上下文：在通用 ToolExecutionContext 基础上，
 * 强制要求 turnId、permissionProfile、sandboxWorkspaceWrite 与 abort signal。
 * agent-loop 与 tool-orchestrator 共享该类型，避免重复定义导致字段漂移。
 */
export type RuntimeToolExecutionContext = ToolExecutionContext & {
  /** Recheck after approval or retry as well as before dispatching each nested call. */
  assertCurrentInput?: () => Promise<void>;
  /** Wake pending approvals only. A steer does not abort ongoing effects or user forms. */
  steerSignal?: AbortSignal;
  verificationInstructions?: string;
  verificationModel?: Pick<ModelRequest, 'model' | 'providerId' | 'thinking' | 'reasoningEffort'> & { contextWindowTokens?: number; maxOutputTokens?: number };
  environment: ToolExecutionEnvironment;
  /** Input resources/options that a Goal created during this turn must retain for continuations. */
  goalExecution?: RuntimeThreadGoalExecutionOptions;
  turnId: string;
  permissionProfile: RuntimePermissionProfile;
  sandboxWorkspaceWrite: RuntimeSandboxWorkspaceWrite | undefined;
  signal: AbortSignal;
};

export type ToolSandboxAttempt = {
  mode: 'default' | 'bypass';
  networkAccess?: 'default' | 'enabled';
  retryReason?: string;
};

export type ToolOutputDelta = {
  delta: string;
  stream?: 'stdout' | 'stderr';
  processId?: string;
};

export type ToolExecutionResult = {
  content: string;
  /** Private to the originating program. Never persist output a second time as event data. */
  programData?: unknown;
  attachments?: RuntimeMessage['attachments'];
  preview?: string;
  data?: unknown;
  containsExternalContext?: boolean;
};

export type ToolTurnCleanupOutcome = {
  status: 'completed' | 'cancelled' | 'failed';
};

export class ToolExecutionError extends Error {
  readonly failureKind?: string;
  readonly failureStage?: string;
  readonly data?: unknown;
  readonly programData?: unknown;
  readonly programError?: unknown;

  constructor(message: string, options: { failureKind?: string; failureStage?: string; data?: unknown; programData?: unknown } = {}) {
    super(message);
    this.name = 'ToolExecutionError';
    this.failureKind = options.failureKind;
    this.failureStage = options.failureStage;
    this.data = options.data;
    // A child exit or deadline is data for QuickJS. Denials and runtime failures must reject.
    if (this.failureKind === 'process_exit' || this.failureKind === 'timeout' || this.failureKind === 'cancelled') {
      this.programData = options.programData;
    } else if (this.failureKind === 'file_edit_conflict' || this.failureKind === 'preview_changed' || this.failureKind === 'rate_limited') {
      this.programError = options.programData;
    }
  }
}

/** Only expose values intentionally prepared by a tool for the calling script. */
export function toolProgramFailure(error: unknown): { programData?: unknown; programError?: unknown } {
  if (!(error instanceof ToolExecutionError)) return {};
  if (error.programData) return { programData: error.programData };
  return error.programError ? { programError: error.programError } : {};
}

export type ToolExecutionPreview = {
  argumentsPreview?: string;
  resultPreview?: string;
  integrityToken?: string;
  /** Ephemeral, host-only base. Never included in resultPreview or stored events. */
  fileBase?: ReadonlyMap<string, string | null>;
  fileAccessBase?: ReadonlyMap<string, string>;
};

export type ToolExternalContext = {
  discoveryFailure?: RuntimeToolDiscoveryFailure;
  id: string;
  label: string;
  content: string;
};

export type ToolRuntimeProfile = {
  /** 该工具结果进入模型上下文的 token 上限;缺省时按工具类型回退(10k/8k/4k)。 */
  modelOutputTokenLimit?: number;
  /** 插件提供的原生工具必须在执行开始前声明归属，供事件持久化和 UI 实时展示。 */
  plugin?: RuntimePluginReference;
  supportsParallel?: boolean;
  waitsForRuntimeCancellation?: boolean;
  /** 默认可见；仅显式设为 false 的内部工具不会下发给模型。 */
  visibleToModel?: boolean;
  /** 工具自行管理可审计交互生命周期，不能再接受第二次通用审批。 */
  approvalMode?: 'orchestrated' | 'selfManaged';
  /**
   * 当前平台无法为该工具提供受限 OS sandbox。交互审批模式必须把无沙箱授权
   * 合并到首次工具审批中，避免先失败一次再请求第二次批准。
   */
  requiresSandboxBypassApproval?: boolean;
};

export type ToolApprovalRequirement = {
  reason: string;
  /** The command cannot run within the current sandbox; include its bypass in the same approval. */
  sandboxBypassReason?: string;
  argumentsPreview?: string;
  approvalKeys?: string[];
  persistentApprovalKeys?: string[];
  /** Reject destructive-command hints when prompts are disabled and the profile is restricted. */
  rejectWhenApprovalDisabled?: boolean;
};

export type ExclusiveToolScope = {
  has(name: string): boolean;
  includeSelectedPlugins?: boolean;
  includeCollaboration?: boolean;
};

export type ToolHost = {
  listTools(context: ToolExecutionContext): Promise<RuntimeToolDefinition[]>;
  /**
   * A Feature-owned conversation can confine its turns to this host's tools. When a scope is returned,
   * every other host tool and the runtime's own feature tools (collaboration, goals, dynamic tools) are withheld.
   */
  exclusiveToolScope?(context: ToolExecutionContext): Promise<ExclusiveToolScope | null> | ExclusiveToolScope | null;
  /** Bundled workflows for this turn, independent of tool restrictions. The Skill registry owns enablement. */
  builtinSkillIds?(context: ToolExecutionContext): readonly string[];
  environmentForToolContext?(context: ToolExecutionContext): Promise<ToolExecutionEnvironment | null> | ToolExecutionEnvironment | null;
  systemPrompt?(context: ToolExecutionContext, request?: { tools: RuntimeToolDefinition[] }): Promise<string | null> | string | null;
  externalContext?(context: ToolExecutionContext, request?: { tools: RuntimeToolDefinition[] }): Promise<ToolExternalContext[]> | ToolExternalContext[];
  toolChoice?(context: ToolExecutionContext, request: { tools: RuntimeToolDefinition[]; messages: RuntimeMessage[] }): Promise<RuntimeToolChoice | null> | RuntimeToolChoice | null;
  toolRuntimeProfile?(name: string, context: ToolExecutionContext): Promise<ToolRuntimeProfile | null> | ToolRuntimeProfile | null;
  approvalForTool?(name: string, input: unknown, context: ToolExecutionContext): Promise<ToolApprovalRequirement | null>;
  previewToolCall?(name: string, input: unknown, context: ToolExecutionContext): Promise<ToolExecutionPreview | null>;
  previewPartialToolCall?(name: string, rawArguments: string, context: ToolExecutionContext): Promise<ToolExecutionPreview | null>;
  runTool(name: string, input: unknown, context: ToolExecutionContext): Promise<ToolExecutionResult>;
  /** Revoke stateful capabilities when a result cannot reach the model intact. */
  toolResultFailed?(name: string, context: ToolExecutionContext): Promise<void> | void;
  cleanupTurn?(context: ToolExecutionContext, outcome: ToolTurnCleanupOutcome): Promise<void> | void;
};
