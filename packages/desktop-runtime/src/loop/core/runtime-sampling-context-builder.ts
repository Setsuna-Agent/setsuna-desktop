import { ContextCompactionConflict } from '../context/context-compaction-commit.js';
import { projectFormContinuationHistory } from '../context/form-continuation.js';
import { contextModelIdentity, type ContextTokenCalibration } from '../context/context-token-calibration.js';
import { createHash } from 'node:crypto';
import type { RuntimeBackgroundCompaction } from '../context/runtime-background-compaction.js';
import { RUN_CODE_TOOL_NAME } from '../tools/programmatic-tool.js';
import { SEARCH_TOOLS_TOOL_NAME, ThreadInventories, type TurnDiscovery } from '../tools/deferred-tools.js';
import { selectedPluginIdsForInput } from '../context/runtime-plugin-selection-context.js';
import { currentTurnCapabilityInputs } from '../context/runtime-skill-activation-context.js';
import {
  DEFAULT_MODEL_MAX_OUTPUT_TOKENS,
  cloneRuntimeSkillReferences,
  isRuntimeInputMessageAttachment,
  type ModelRequest,
  type RuntimeConfigState,
  type RuntimeInterfaceLanguage,
  type RuntimeMessage,
  type RuntimeModelRequestStepSnapshot,
  type RuntimeTaskKind,
  type RuntimeThread,
  type RuntimeThreadGoalExecutionOptions,
  type RuntimeToolDefinition,
} from '@setsuna-desktop/contracts';
import type { GoalControl } from '@setsuna-desktop/feature-goal/contracts';
import type { CollaborationControl } from '@setsuna-desktop/feature-collaboration/contracts';
import type { McpStore } from '@setsuna-desktop/feature-mcp/contracts';
import type { MemoryControl } from '@setsuna-desktop/feature-memory/contracts';
import type { SkillRegistry } from '@setsuna-desktop/feature-skills/contracts';
import type { ApprovalGate } from '../../ports/approval-gate.js';
import type { AttachmentStore } from '../../ports/attachment-store.js';
import type { Clock } from '../../ports/clock.js';
import type { ConfigStore } from '../../ports/config-store.js';
import type { IdGenerator } from '../../ports/id-generator.js';
import type { ProjectInstructionLoader } from '../../ports/project-instruction-loader.js';
import type { PluginBundleStore } from '../../ports/plugin-bundle-store.js';
import type { ProjectWorkflowResolver } from '../../ports/project-workflow-resolver.js';
import type { RuntimeEnvironmentResolver } from '../../ports/runtime-environment-resolver.js';
import {
  appendRuntimeDebugTraceSafely,
  runtimeDebugTraceEnabled,
  type RuntimeDebugTraceSink,
} from '../../ports/runtime-debug-trace.js';
import { readThreadForTurn, type ThreadStore } from '../../ports/thread-store.js';
import type { ExclusiveToolScope, RuntimeToolExecutionContext, ToolHost } from '../../ports/tool-host.js';
import type { ToolResultStore } from '../../ports/tool-result-store.js';
import {
  estimateRuntimeMessageTokens,
  estimateRuntimeToolDefinitionTokens,
} from '../context/context-compaction.js';
import { compileRuntimePrompt, PromptPlacements } from '../context/prompt-compiler.js';
import { buildRuntimeAttachmentContext, messagesForModel } from '../context/runtime-attachment-context.js';
import type { RuntimeContextCompactor, RuntimeContextCompactionInput } from '../context/runtime-context-compactor.js';
import {
  contextCompactionBudgetForConfig,
  reservedOutputTokensForConfig,
  samplingContextWindowForRequest,
  samplingInputMessageIds,
} from '../context/runtime-context-compactor.js';
import { RuntimePromptContextAssembler } from '../context/runtime-prompt-context-assembler.js';
import { isRuntimeReadOnlyTool } from '../context/runtime-read-only-tools.js';
import { acceptsThreadMessages, THREAD_MESSAGE_TOOL_NAME, threadMessagingScope } from '../context/runtime-thread-messaging.js';
import type { RuntimeToolCallExecutor } from '../tools/runtime-tool-call-executor.js';
import { READ_TOOL_RESULT_TOOL_NAME, RuntimeToolRouter } from '../tools/tool-router.js';
import { modelFacingTools, samplingToolRuntimes } from './agent-loop-tool-utils.js';
import { normalizeModelConversationHistory, refreshSamplingConversation } from './runtime-model-message-order.js';
import { nativeCompactionMatchesModel, restoreNativeCompactionHistory } from '../context/context-compaction-history.js';
import type { RuntimeResolvedTurnModel } from './runtime-thread-model.js';
import { runtimeConfigForTurn } from './runtime-turn-policy.js';

export type RuntimeSamplingStepContext = {
  conversationMessages: RuntimeMessage[];
  responseLanguage: RuntimeInterfaceLanguage;
  messages: RuntimeMessage[];
  modelRequest: Pick<ModelRequest, 'model' | 'providerId' | 'maxOutputTokens'>;
  modelHistoryWarnings?: string[];
  runtimeConfig: RuntimeConfigState | null | undefined;
  snapshot: RuntimeModelRequestStepSnapshot;
  toolChoice: ModelRequest['toolChoice'];
  toolContext: RuntimeToolExecutionContext;
  toolRouter: RuntimeToolRouter | null;
  tools?: RuntimeToolDefinition[];
  precomputeCompaction?: (messages: RuntimeMessage[]) => void;
  settleCompactionUsage?: () => Promise<void>;
};

type RuntimeSamplingContextBuilderOptions = {
  interactiveAnswersAvailable?(): boolean;
  approvalGate?: ApprovalGate;
  attachmentStore?: Pick<AttachmentStore, 'resolveForThread'>;
  clock: Clock;
  configStore?: ConfigStore;
  contextCompactor: Pick<RuntimeContextCompactor, 'compactMessagesBeforeModelRequest'>;
  backgroundCompaction?: RuntimeBackgroundCompaction;
  debugTrace?: RuntimeDebugTraceSink;
  environmentResolver: RuntimeEnvironmentResolver;
  ids: IdGenerator;
  collaborationControl(): CollaborationControl;
  goalControl(): GoalControl;
  mcpStore?: Pick<McpStore, 'listServerInputs'>;
  memoryControl(): Pick<MemoryControl, 'contextMessages'>;
  projectInstructions?: ProjectInstructionLoader;
  projectWorkflow?: ProjectWorkflowResolver;
  skillRegistry?: SkillRegistry;
  pluginStore?: Pick<PluginBundleStore, 'listPlugins'>;
  threadStore: ThreadStore;
  toolExecutor: Pick<
    RuntimeToolCallExecutor,
    | 'dynamicToolsForThread'
    | 'programsEnabled'
    | 'toolOrchestratorFor'
  >;
  toolHost?: ToolHost;
  toolResultStore?: ToolResultStore;
};

type SamplingStepInput = {
  acceptedResponseFormats?: string[];
  discovery?: TurnDiscovery;
  contextTokenCalibration?: ContextTokenCalibration;
  conversationMessages: RuntimeMessage[];
  conversationSeq?: number;
  hookContextMessages: RuntimeMessage[];
  responseLanguage: RuntimeInterfaceLanguage;
  runtimeConfig: RuntimeConfigState | null | undefined;
  signal: AbortSignal;
  skillIds: string[];
  thinkingOptions?: Pick<ModelRequest, 'thinking' | 'reasoningEffort'>;
  thread: RuntimeThread;
  threadId: string;
  taskKind: RuntimeTaskKind;
  reviewMode?: boolean;
  reviewDispatchMessage?: RuntimeMessage;
  turnId: string;
  samplingModel?: RuntimeResolvedTurnModel;
  turnModel?: RuntimeResolvedTurnModel;
  toolAccess?: 'all' | 'read-only' | 'none';
  threadMessageTurn?: boolean;
  regeneratedInputId?: string;
  unattended?: boolean;
  forceCompaction?: boolean;
};

/**
 * 单个不可变模型采样步骤的构建器。
 *
 * AgentLoop 决定何时捕获步骤；此构建器负责将供应商配置、压缩结果、工具、
 * 记忆、Skill 和世界状态组合为一次请求。
 */
export class RuntimeSamplingContextBuilder {
  private readonly placements = new PromptPlacements();
  private readonly inventories = new ThreadInventories();
  private readonly promptContexts: RuntimePromptContextAssembler;

  constructor(private readonly options: RuntimeSamplingContextBuilderOptions) {
    this.promptContexts = new RuntimePromptContextAssembler({
      memoryControl: options.memoryControl,
      projectInstructions: options.projectInstructions,
      projectWorkflow: options.projectWorkflow,
      skillRegistry: options.skillRegistry,
      pluginStore: options.pluginStore,
      threadStore: options.threadStore,
      toolHost: options.toolHost,
    });
  }

  beginDiscovery(threadId: string) { return this.inventories.begin(threadId); }
  pendingCompactions(): number { return this.options.backgroundCompaction?.pendingCount() ?? 0; }
  cancelBackgroundCompaction(threadId: string): Promise<void> { return this.options.backgroundCompaction?.cancel(threadId) ?? Promise.resolve(); }
  cancelBackgroundCompactions(): void { this.options.backgroundCompaction?.cancelAll(); }
  shutdown(timeoutMs: number): Promise<boolean> { return this.options.backgroundCompaction?.shutdown(timeoutMs) ?? Promise.resolve(true); }

  async build(input: SamplingStepInput): Promise<RuntimeSamplingStepContext> {
    try {
      return await this.buildStep(input);
    } catch (error) {
      if (!(error instanceof ContextCompactionConflict)) throw error;
      input.signal.throwIfAborted();
      // A form can close during prompt assembly or summary generation. Retry once with a fresh sampling snapshot.
      return this.buildStep(input);
    }
  }

  private async buildStep({
    acceptedResponseFormats,
    contextTokenCalibration,
    discovery,
    conversationMessages,
    conversationSeq,
    hookContextMessages,
    responseLanguage,
    runtimeConfig,
    signal,
    skillIds,
    thinkingOptions,
    thread,
    threadId,
    taskKind,
    reviewMode = taskKind === 'review',
    reviewDispatchMessage,
    turnId,
    samplingModel,
    turnModel,
    toolAccess = 'all',
    threadMessageTurn,
    regeneratedInputId,
    unattended,
    forceCompaction = false,
  }: SamplingStepInput): Promise<RuntimeSamplingStepContext> {
    const latestRuntimeConfig = await this.options.configStore?.getConfig().catch(() => null);
    const stepRuntimeConfig = runtimeConfigForTurn(latestRuntimeConfig ?? runtimeConfig ?? null, unattended);
    const interfaceLanguage = stepRuntimeConfig?.desktopSettings?.interfaceLanguage;
    // 设置修改在下一次采样生效，回复约束与内置文案一起切换；专用 review 保持按用户请求确定的语言。
    if (!reviewMode && interfaceLanguage && interfaceLanguage !== runtimeConfig?.desktopSettings?.interfaceLanguage) {
      responseLanguage = interfaceLanguage;
    }
    const modelForSampling = samplingModelForTurn(stepRuntimeConfig, samplingModel ?? turnModel);
    const snapshotThread = await (this.options.threadStore.getSamplingState
      ? this.options.threadStore.getSamplingState(threadId).catch(() => readThreadForTurn(this.options.threadStore, threadId))
      : readThreadForTurn(this.options.threadStore, threadId)).catch(() => null);
    if (snapshotThread && (snapshotThread.contextBudgetInvalidatedAtSeq ?? 0) > (conversationSeq ?? thread.lastSeq)) {
      conversationMessages = refreshSamplingConversation(conversationMessages, snapshotThread.messages, turnId);
    }
    const replayableHistory = restoreNativeCompactionHistory(conversationMessages, (message) => nativeCompactionMatchesModel(message, stepRuntimeConfig, modelForSampling.request));
    const normalizedConversation = normalizeModelConversationHistory(projectFormContinuationHistory(replayableHistory));
    const orderedConversationMessages = normalizedConversation.messages;
    // Manual compaction has no turn runner. Reconstruct the same active declarations for its provider.
    discovery ??= this.beginDiscovery(threadId);
    discovery.restore(orderedConversationMessages, turnId);
    const debugTraceEnabled = runtimeDebugTraceEnabled(this.options.debugTrace);
    if (debugTraceEnabled) {
      appendRuntimeDebugTraceSafely(this.options.debugTrace, {
        afterEventSeq: snapshotThread?.lastSeq ?? thread.lastSeq,
        kind: 'model.history.normalized',
        payload: {
          inputMessageCount: conversationMessages.length,
          interruptedToolResultMessageIds:
            normalizedConversation.diagnostics.interruptedToolResultMessageIds,
          orphanToolResultMessageIds:
            normalizedConversation.diagnostics.orphanToolResultMessageIds,
          outputMessageCount: orderedConversationMessages.length,
          warnings: normalizedConversation.warnings,
          wireToolCallRewrites: normalizedConversation.diagnostics.wireToolCallRewrites,
        },
        spanId: `model-history:${turnId}:${conversationMessages.at(-1)?.id ?? 'empty'}`,
        threadId,
        turnId,
      });
    }
    const environment = await this.options.environmentResolver.resolve({
      projectId: thread.projectId,
      workspaceId: thread.workspaceId,
      threadId,
      threadCreatedAt: thread.createdAt,
    });
    const attachmentContext = await buildRuntimeAttachmentContext({
      attachmentStore: this.options.attachmentStore,
      messages: [...(snapshotThread?.messages ?? thread.messages), ...orderedConversationMessages],
      now: this.options.clock.now(),
      threadId,
      turnId,
    });
    const activeModelSupportsImages = modelForSampling.model?.supportsImages === true;
    const configuredPermissionProfile = stepRuntimeConfig?.permissionProfile ?? 'workspace-write';
    // Review keeps its inspection-only tool catalog and policy, but an explicit
    // full-access selection must not silently become an OS read-only sandbox.
    const enforceReadOnly = toolAccess === 'read-only'
      && !(reviewMode && configuredPermissionProfile === 'danger-full-access');
    const configuredSandbox = stepRuntimeConfig?.sandboxWorkspaceWrite ?? {};
    const sandboxWorkspaceWrite = enforceReadOnly
      ? { ...configuredSandbox, writableRoots: [], networkAccess: false }
      : configuredSandbox;
    const goalExecution = goalExecutionForTurn({
      messages: [...(snapshotThread?.messages ?? thread.messages), ...orderedConversationMessages],
      skillIds,
      thinkingOptions,
      turnId,
      modelSelection: turnModel
        ? {
            providerId: turnModel.binding.providerId,
            modelId: turnModel.binding.modelId,
          }
        : undefined,
    });
    const threadMessaging = snapshotThread && !unattended && acceptsThreadMessages(thread)
      && (taskKind === 'regular' || taskKind === 'goal') && (toolAccess === 'all' || threadMessageTurn)
      ? threadMessagingScope(snapshotThread.messages, turnId, regeneratedInputId)
      : undefined;
    const readOnlyAllowsTool = (name: string) => isRuntimeReadOnlyTool(name)
      || Boolean(threadMessageTurn && threadMessaging && name === THREAD_MESSAGE_TOOL_NAME);
    const capabilityInputs = currentTurnCapabilityInputs(snapshotThread?.messages ?? thread.messages, turnId, regeneratedInputId);
    const interactive = taskKind === 'regular' && !unattended && !threadMessageTurn && !thread.featureId &&
      !thread.parentThreadId && acceptedResponseFormats?.includes('setsuna-ui@1') &&
      process.env.SETSUNA_DISABLE_INTERACTIVE_ANSWERS !== '1' && this.options.interactiveAnswersAvailable?.() !== false;
    const toolContext: RuntimeToolExecutionContext = {
      ...(interactive ? { responseFormats: ['setsuna-ui@1'] } : {}),
      verificationModel: { ...modelForSampling.request, ...thinkingOptions,
        contextWindowTokens: modelForSampling.model?.contextWindowTokens, maxOutputTokens: modelForSampling.model?.maxOutputTokens },
      environment,
      ...(unattended ? { unattended: true } : {}),
      samplingStepId: this.options.ids.id('sampling_step'),
      interfaceLanguage: stepRuntimeConfig?.desktopSettings?.interfaceLanguage ?? 'zh-CN',
      ...(goalExecution ? { goalExecution } : {}),
      threadId,
      projectId: thread.projectId,
      ...(thread.kind !== 'side' && thread.parentThreadId ? { parentThreadId: thread.parentThreadId } : {}),
      featureId: thread.featureId,
      mainConversation: !thread.parentThreadId && thread.kind !== 'side',
      ...(threadMessaging ? { threadMessaging } : {}),
      toolAccess,
      inputClientId: thread.featureId === 'design'
        ? conversationMessages.filter((message) => message.turnId === turnId && message.role === 'user' && message.clientId).at(-1)?.clientId : undefined,
      turnId,
      modelCapabilities: {
        supportsImages: activeModelSupportsImages,
      },
      userSelections: capabilityInputs.userSelections,
      permissionProfile: enforceReadOnly ? 'read-only' : configuredPermissionProfile,
      ...(enforceReadOnly ? { readOnly: true } : {}),
      sandboxWorkspaceWrite,
      ...(attachmentContext.readableRoots.length
        ? { directToolReadableRoots: attachmentContext.readableRoots }
        : {}),
      features: runtimeToolFeatureFlags(stepRuntimeConfig?.features),
      signal,
    };
    const dynamicTools = toolAccess === 'all' ? this.options.toolExecutor.dynamicToolsForThread(threadId) : undefined;
    // Tool follow-ups must reflect Goal mutations committed earlier in the same turn.
    const goalControl = this.options.goalControl();
    const stepGoal = await goalControl.getGoal(threadId).catch((error) => {
      // A broken optional Goal projection must not take ordinary Core turns down with it.
      // Goal turns still fail closed because continuing without their state would change semantics.
      if (taskKind === 'goal') throw error;
      return null;
    });
    const goalCompletionPending = Boolean(
      stepGoal
      && goalControl.isCompletionPending(turnId, stepGoal.id),
    );
    const goalTools = thread.parentThreadId || thread.kind === 'side'
      ? [] : goalControl.toolDefinitions(stepGoal, goalCompletionPending, toolContext.interfaceLanguage);
    const collaborationControl = this.options.collaborationControl();
    const collaborationTools = collaborationControl.toolDefinitions(stepRuntimeConfig, toolContext, reviewDispatchMessage ? responseLanguage : undefined)
      .filter((tool) => taskKind !== 'subagent' || tool.name === 'send_input');
    // A Feature-owned conversation (e.g. an assistant) may confine the turn to its own tools.
    const exclusiveTools = toolAccess === 'none' ? null : await this.options.toolHost?.exclusiveToolScope?.(toolContext) ?? null;
    const selectedPluginIds = selectedPluginIdsForInput(capabilityInputs.taskText);
    const scopedPlugins = exclusiveTools?.includeSelectedPlugins && selectedPluginIds.length && toolContext.features?.plugins !== false
      ? new Set(selectedPluginIds) : undefined;
    const allowTool = runtimeToolFilter(toolAccess, exclusiveTools, scopedPlugins, readOnlyAllowsTool);
    const toolRouter = this.options.toolHost && toolAccess !== 'none'
      ? await RuntimeToolRouter.create({
          toolHost: this.options.toolHost,
          pluginStore: this.options.pluginStore,
          discovery,
          selectedPluginIds,
          filterBySource: Boolean(scopedPlugins),
          orchestrator: this.options.toolExecutor.toolOrchestratorFor(toolContext, stepRuntimeConfig),
          context: toolContext,
          approvalPolicy: stepRuntimeConfig?.approvalPolicy ?? 'on-request',
          ...(allowTool ? { allowTool } : {}),
          ...(exclusiveTools ? { exclusiveScope: true, includeCollaboration: exclusiveTools.includeCollaboration } : {}),
          strictApprovalRequiresSerial: Boolean(this.options.approvalGate && (stepRuntimeConfig?.approvalPolicy ?? 'on-request') === 'strict'),
          toolResultStore: this.options.toolResultStore,
          programsEnabled: this.options.toolExecutor.programsEnabled,
        })
      : null;
    const availableTools = toolAccess === 'none'
      ? undefined
      : modelFacingTools(
          toolRouter?.tools,
          exclusiveTools ? undefined : dynamicTools,
          exclusiveTools && !exclusiveTools.includeCollaboration ? [] : collaborationTools,
          exclusiveTools ? [] : goalTools,
          toolRouter?.catalogToolDefinitions,
        );
    const sideConversation = (snapshotThread ?? thread).kind === 'side';
    const scopedTools = sideConversation
      ? availableTools?.filter((tool) => (
          !collaborationControl.isToolName(tool.name) && !goalControl.isToolName(tool.name)
        ))
      : availableTools;
    const tools = toolAccess === 'read-only'
      ? scopedTools?.filter((tool) => (
          readOnlyAllowsTool(tool.name) || tool.name === READ_TOOL_RESULT_TOOL_NAME || tool.name === SEARCH_TOOLS_TOOL_NAME || tool.name === RUN_CODE_TOOL_NAME
          || (reviewDispatchMessage && tool.name === 'spawn_agent')
          || (taskKind === 'subagent' && tool.name === 'send_input')
        ))
      : scopedTools;
    const advertisedToolNames = tools?.map((tool) => tool.name) ?? [];
    toolContext.advertisedToolNames = advertisedToolNames;
    const toolRuntimes = await samplingToolRuntimes(
      tools ?? [],
      toolRouter,
      dynamicTools,
      collaborationTools,
      goalTools,
    );
    const contextBudget = {
      ...contextCompactionBudgetForConfig(stepRuntimeConfig, modelForSampling.model),
      inputTokenAdjustment: contextTokenCalibration?.adjustment(contextModelIdentity(modelForSampling.request, stepRuntimeConfig), orderedConversationMessages) ?? 0,
    };
    const promptContext = await this.promptContexts.build({
      discovery,
      config: stepRuntimeConfig,
      hookContextMessages: [
        ...(taskKind === 'goal' && stepGoal?.status === 'active' && !goalCompletionPending
          ? goalControl.continuationContextMessages(stepGoal, toolContext.interfaceLanguage)
          : []),
        ...hookContextMessages,
        ...(reviewDispatchMessage && advertisedToolNames.includes('spawn_agent') ? [reviewDispatchMessage] : []),
        ...(attachmentContext.contextMessage ? [attachmentContext.contextMessage] : []),
      ],
      responseLanguage,
      skillCatalogContextWindowTokens: contextBudget?.maxContextTokens,
      skillActivationText: capabilityInputs.taskText,
      collaborationRoles: capabilityInputs.collaborationRoles,
      skillIds,
      builtinSkillIds: toolRouter ? this.options.toolHost?.builtinSkillIds?.(toolContext) : undefined,
      referenceMessages: orderedConversationMessages,
      thread,
      toolContext,
      toolRouter,
      tools: tools ?? [],
      catalogTools: toolRouter?.catalogToolDefinitions ?? tools ?? [],
    });
    const placements = this.placements.resolve(threadId, promptContext.fragments, orderedConversationMessages);
    const fragments = promptContext.fragments.filter(fragment => !fragment.historyOnly || placements.has(fragment.id));
    const transientPrompt = compileRuntimePrompt({ fragments, conversationMessages: [], createdAt: this.options.clock.now().toISOString() });
    const reservedOutputTokens = reservedOutputTokensForConfig(stepRuntimeConfig, modelForSampling.model);
    const reservedTokens = estimateRuntimeMessageTokens(transientPrompt.messages)
      + estimateRuntimeToolDefinitionTokens(tools)
      + reservedOutputTokens;
    const toolAdditions = toolRouter?.toolAdditions;
    const compactionInput: RuntimeContextCompactionInput = {
      unattended,
      contextBudget,
      conversationModel: modelForSampling.request,
      force: forceCompaction,
      requestContextKey: stepRuntimeConfig?.features?.backgroundContextCompaction === true ? createHash('sha256').update(JSON.stringify({
        fragments: fragments.map(({ role, source, content }) => ({ role, source, content })),
        tools, thinkingOptions, supportsImages: activeModelSupportsImages,
      })).digest('hex') : undefined,
      prepareRequest: async (history, options) => ({
        ...modelForSampling.request,
        ...thinkingOptions,
        tools, toolAdditions,
        maxOutputTokens: reservedOutputTokens,
        messages: compileRuntimePrompt({
          fragments, placements,
          conversationMessages: await messagesForModel(history, {
            resolvedAttachments: attachmentContext.resolvedAttachments,
            supportsImages: options?.supportsImages ?? activeModelSupportsImages,
          }),
          createdAt: this.options.clock.now().toISOString(),
        }).messages,
      }),
      messages: orderedConversationMessages,
      reservedTokens,
      sourceSnapshot: {
        lastSeq: snapshotThread?.lastSeq ?? thread.lastSeq,
        messages: snapshotThread?.messages ?? thread.messages,
        sourceMessageIds: conversationMessages.map((message) => message.id),
      },
      runtimeConfig: stepRuntimeConfig,
      signal,
      thread,
      threadId,
      turnId,
    };
    const compactedConversationMessages = this.options.backgroundCompaction
      ? await this.options.backgroundCompaction.beforeRequest(compactionInput)
      : await this.options.contextCompactor.compactMessagesBeforeModelRequest(compactionInput);
    const providerConversationMessages = await messagesForModel(compactedConversationMessages, {
      resolvedAttachments: attachmentContext.resolvedAttachments,
      supportsImages: activeModelSupportsImages,
    });
    const compiledPrompt = compileRuntimePrompt({
      fragments, placements,
      conversationMessages: providerConversationMessages,
      createdAt: this.options.clock.now().toISOString(),
    });
    const messages = compiledPrompt.messages;
    // Include scoped project/Skill instructions without promoting external context to policy.
    toolContext.verificationInstructions = JSON.stringify(fragments
      .filter(fragment => !fragment.historyOnly && (fragment.role === 'system' || fragment.role === 'developer'
        || fragment.trust === 'user' || fragment.source === 'project_workflow' || fragment.source === 'skill'))
      .map(({ role, source, trust, sourcePath, content }) => ({ role, source, trust, sourcePath, content })));
    const toolChoice = tools?.length ? (await toolRouter?.toolChoice(messages) ?? 'auto') : undefined;
    const mcpServerKeys = await this.mcpServerKeysForSnapshot();
    const contextWindow = samplingContextWindowForRequest({
      messages: modelRequestMessages(messages),
      tools,
      reservedOutputTokens,
      maxOutputTokens: modelForSampling.model?.maxOutputTokens ?? DEFAULT_MODEL_MAX_OUTPUT_TOKENS,
      budget: {
        ...contextBudget,
        // A new summary starts a new estimation baseline; the previous request's correction no longer applies.
        inputTokenAdjustment: contextTokenCalibration?.adjustment(contextModelIdentity(modelForSampling.request, stepRuntimeConfig), compactedConversationMessages) ?? 0,
      },
    });
    const snapshot: RuntimeModelRequestStepSnapshot = {
      threadId,
      turnId,
      threadLastSeq: snapshotThread?.lastSeq ?? thread.lastSeq,
      ...(thread.projectId ? { projectId: thread.projectId } : {}),
      ...(turnModel ? { modelBinding: { ...turnModel.binding } } : {}),
      conversationMessageIds: compactedConversationMessages.map((message) => message.id),
      messageIds: messages.map((message) => message.id),
      inputMessageIds: samplingInputMessageIds(messages, turnId),
      toolNames: advertisedToolNames,
      advertisedToolNames,
      toolRuntimes,
      ...toolResultTokenTelemetry(modelRequestMessages(messages)),
      ...(toolChoice ? { toolChoice } : {}),
      toolEnvironment: environment,
      selectedSkills: promptContext.selectedSkills,
      mcpServerKeys,
      mcpServerCount: mcpServerKeys.length,
      permissionProfile: toolContext.permissionProfile,
      ...(toolContext.sandboxWorkspaceWrite ? { sandboxWorkspaceWrite: toolContext.sandboxWorkspaceWrite } : {}),
      contextWindow,
      promptManifest: compiledPrompt.manifest,
      featureKeys: Object.keys(toolContext.features ?? {}).sort(),
      worldState: {
        ...(stepRuntimeConfig?.activeProviderId ? { activeProviderId: stepRuntimeConfig.activeProviderId } : {}),
        ...(stepRuntimeConfig?.configPath ? { configPath: stepRuntimeConfig.configPath } : {}),
        ...(stepRuntimeConfig?.dataPath ? { dataPath: stepRuntimeConfig.dataPath } : {}),
        threadMessageCount: snapshotThread?.messageCount ?? thread.messageCount,
        threadUpdatedAt: snapshotThread?.updatedAt ?? thread.updatedAt,
      },
    };
    if (goalCompletionPending) void this.options.backgroundCompaction?.cancel(threadId);
    else if (!forceCompaction && taskKind !== 'compact') this.options.backgroundCompaction?.start({
      ...compactionInput, messages: compactedConversationMessages,
    });
    return {
      conversationMessages: compactedConversationMessages,
      responseLanguage,
      messages,
      // Send the captured limit so later provider config reads cannot enlarge this request's budget.
      modelRequest: { ...modelForSampling.request, maxOutputTokens: contextWindow.maxOutputTokens },
      ...(normalizedConversation.warnings.length
        ? { modelHistoryWarnings: normalizedConversation.warnings }
        : {}),
      runtimeConfig: stepRuntimeConfig,
      snapshot,
      toolChoice,
      toolContext,
      toolRouter,
      tools,
      ...(this.options.backgroundCompaction && taskKind !== 'compact' && !goalCompletionPending ? {
        precomputeCompaction: (history: RuntimeMessage[]) => this.precomputeAfterTurn(compactionInput, history),
      } : {}),
      ...(this.options.backgroundCompaction && stepGoal?.status === 'active' ? {
        settleCompactionUsage: () => this.options.backgroundCompaction!.settleTurn(threadId, turnId),
      } : {}),
    };
  }

  private precomputeAfterTurn(input: RuntimeContextCompactionInput, history: RuntimeMessage[]): void {
    this.options.backgroundCompaction?.start({ ...input, messages: history }, async (signal) => {
      // Read completed canonical bodies after the final answer is durable, without awaiting this in the turn.
      const current = await readThreadForTurn(this.options.threadStore, input.threadId);
      if (!current) throw new Error('Thread was removed before background compaction.');
      signal.throwIfAborted();
      // A later answer will be incorporated at the next foreground sampling boundary.
      if ((current.contextBudgetInvalidatedAtSeq ?? 0) > (input.sourceSnapshot?.lastSeq ?? input.thread.lastSeq)) {
        throw new ContextCompactionConflict();
      }
      const sourceIds = new Set(history.map((message) => message.id));
      const messages = current.messages.filter((message) => sourceIds.has(message.id));
      return {
        ...input, signal, messages: projectFormContinuationHistory(messages), thread: current,
        sourceSnapshot: { lastSeq: current.lastSeq, messages: current.messages, sourceMessageIds: messages.map((message) => message.id) },
      };
    });
  }

  private async mcpServerKeysForSnapshot(): Promise<string[]> {
    const servers = await this.options.mcpStore?.listServerInputs().catch(() => []);
    if (!servers?.length) return [];
    return servers
      .filter((server) => server.enabled !== false)
      .map((server) => server.key.trim())
      .filter(Boolean)
      .sort();
  }

}

/**
 * 汇总本次请求 tool 消息中被截断结果的可视/原始 token 遥测,便于判断
 * 上下文成本下降来自工具定义减少还是结果裁剪。
 */
function toolResultTokenTelemetry(messages: RuntimeMessage[]): {
  toolResultOriginalTokens?: number;
  toolResultVisibleTokens?: number;
} {
  let original = 0;
  let visible = 0;
  for (const message of messages) {
    const ref = message.toolResultRef;
    if (!ref) continue;
    original += ref.originalEstimatedTokens;
    visible += ref.visibleTokens;
  }
  return {
    ...(original > 0 ? { toolResultOriginalTokens: original } : {}),
    ...(visible > 0 ? { toolResultVisibleTokens: visible } : {}),
  };
}

function goalExecutionForTurn({
  messages,
  modelSelection,
  skillIds,
  thinkingOptions,
  turnId,
}: {
  messages: RuntimeMessage[];
  modelSelection?: RuntimeThreadGoalExecutionOptions['modelSelection'];
  skillIds: string[];
  thinkingOptions: Pick<ModelRequest, 'thinking' | 'reasoningEffort'> | undefined;
  turnId: string;
}): RuntimeThreadGoalExecutionOptions | undefined {
  const sourceMessage = messages.find((message) => (
    message.turnId === turnId
    && message.role === 'user'
    && message.visibility !== 'model'
  ));
  if (!sourceMessage) return undefined;
  const thinking = thinkingOptions?.thinking === true;
  return {
    attachments: sourceMessage.attachments
      ?.filter(isRuntimeInputMessageAttachment)
      .map((attachment) => ({ ...attachment })),
    modelSelection: modelSelection ? { ...modelSelection } : undefined,
    sourceMessageId: sourceMessage.id,
    skillIds: skillIds.length ? [...skillIds] : undefined,
    skillReferences: cloneRuntimeSkillReferences(sourceMessage.skillReferences),
    thinking,
    thinkingEffort: thinking ? thinkingOptions?.reasoningEffort : undefined,
  };
}

/** Combines the turn's read-only policy with an exclusive Feature tool scope; undefined allows the full catalog. */
function runtimeToolFilter(
  toolAccess: 'all' | 'read-only' | 'none',
  exclusiveTools: ExclusiveToolScope | null,
  selectedPlugins: ReadonlySet<string> | undefined,
  readOnlyAllowsTool: (name: string) => boolean,
): ((tool: RuntimeToolDefinition) => boolean) | undefined {
  if (toolAccess !== 'read-only' && !exclusiveTools) return undefined;
  return (tool) => (toolAccess !== 'read-only' || readOnlyAllowsTool(tool.name)) && (
    !exclusiveTools || exclusiveTools.has(tool.name) || Boolean(tool.source?.plugins?.some(({ id }) => selectedPlugins?.has(id)))
  );
}

function runtimeToolFeatureFlags(
  features: Record<string, boolean> | undefined,
): Record<string, boolean> {
  return Object.fromEntries(
    Object.entries(features ?? {}),
  );
}

function modelRequestMessages(messages: RuntimeMessage[]): RuntimeMessage[] {
  return messages.filter((message) => message.visibility !== 'transcript');
}

function activeModelForConfig(config: RuntimeConfigState | null | undefined): RuntimeConfigState['providers'][number]['models'][number] | undefined {
  const activeProvider = config?.providers.find((provider) => provider.id === config.activeProviderId && provider.enabled)
    ?? config?.providers.find((provider) => provider.enabled)
    ?? config?.providers[0];
  return activeProvider?.models.find((model) => model.enabled) ?? activeProvider?.models[0];
}

function samplingModelForTurn(
  config: RuntimeConfigState | null | undefined,
  turnModel?: RuntimeResolvedTurnModel,
): {
  model: RuntimeConfigState['providers'][number]['models'][number] | undefined;
  request: Pick<ModelRequest, 'model' | 'providerId'>;
} {
  const activeModel = activeModelForConfig(config);
  if (turnModel) {
    return {
      model: turnModel.model,
      request: {
        providerId: turnModel.binding.providerId,
        model: turnModel.binding.modelCode,
      },
    };
  }
  return {
    model: activeModel,
    request: { model: 'local-runtime-smoke' },
  };
}
