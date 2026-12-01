import { SEARCH_TOOLS_TOOL_NAME } from './deferred-tools.js';
import { ToolCallScheduler } from './tool-call-scheduler.js';
import { RUN_CODE_TOOL_NAME, runToolProgram } from './programmatic-tool.js';
import { TOOL_PROGRAM_VALUE_BYTES, type ToolProgramRuntime } from '../../ports/tool-program-runtime.js';
import type {
  RuntimeCollabToolCall,
  RuntimeConfigState,
  RuntimeDynamicToolCallResult,
  RuntimeDynamicToolDefinition,
  RuntimeHookRun,
  RuntimeMessage,
  RuntimePluginReference,
  RuntimeStreamItem,
  RuntimeToolCall,
  RuntimeToolCallDelta,
} from '@setsuna-desktop/contracts';
import type { GoalControl } from '@setsuna-desktop/feature-goal/contracts';
import { collaborationEnabledForConfig, isCollaborationDispatchTool, type CollaborationControl } from '@setsuna-desktop/feature-collaboration/contracts';
import type { MemoryControl } from '@setsuna-desktop/feature-memory/contracts';
import { createRuntimeToolHookRunner } from '../../hooks/runtime-hooks.js';
import type { AppServerNotificationBus } from '../../ports/app-server-notification-bus.js';
import type { ApprovalGate } from '../../ports/approval-gate.js';
import type { ApprovalReviewer } from '../../ports/approval-reviewer.js';
import type { Clock } from '../../ports/clock.js';
import type { ConfigStore } from '../../ports/config-store.js';
import type { ExtensionRuntime } from '../../ports/extension-runtime.js';
import type { GeneratedImageStore } from '../../ports/generated-image-store.js';
import type { IdGenerator } from '../../ports/id-generator.js';
import type { PersistentToolApprovalStore } from '../../ports/persistent-tool-approval-store.js';
import type { PolicyAmendmentStore } from '../../ports/policy-amendment-store.js';
import type { ThreadStore } from '../../ports/thread-store.js';
import type { RuntimeToolExecutionContext, ToolHost, ToolOutputDelta } from '../../ports/tool-host.js';
import type { ToolResultStore } from '../../ports/tool-result-store.js';
import {
  appServerDynamicToolContent,
  appServerDynamicToolErrorMessage,
  appServerDynamicToolResult,
  appServerRpcId,
  mergeToolArgumentDelta,
  parallelReadFileKey,
  parseToolArguments,
  previewArguments,
  previewPartialArguments,
  previewToolContent,
  unifiedDiffFromToolPreview,
} from '../core/agent-loop-tool-utils.js';
import { isAbortError, throwIfAborted, TurnCancelledError } from '../core/runtime-turn-errors.js';
import { externalizeToolImageAttachments } from './runtime-tool-image-assets.js';
import { FILE_MUTATION_TOOL_NAMES, ToolApprovalStore, ToolOrchestrator } from './tool-orchestrator.js';
import type { ToolApprovalLifecycleEvents } from './tool-approval-lifecycle.js';
import { CollaborationDispatchApprovalBatch } from './collaboration-dispatch-approval.js';
import { ToolPolicyRejectedError } from './tool-orchestrator-policy.js';
import { boundToolOutput, requestedToolOutputTokenLimit, TOOL_OUTPUT_BUDGET_DEFAULT_TOKENS } from './tool-output-budget.js';
import {
  READ_TOOL_RESULT_TOOL_NAME,
  RuntimeToolRouter,
} from './tool-router.js';

const APP_SERVER_DYNAMIC_TOOL_TIMEOUT_MS = 120_000;
const TOOL_PREVIEW_ARGUMENT_GROWTH_THRESHOLD = 1_024;
const TOOL_PREVIEW_MIN_INTERVAL_MS = 500;

type RuntimeToolCallDeltaLike = Pick<RuntimeToolCallDelta, 'id' | 'name' | 'argumentsDelta'>;

export type ToolPreviewAnnouncement = {
  announcedAtMs: number;
  argumentsLength: number;
  signature: string;
};

type AppServerDynamicToolRegistration = {
  connectionId: string;
  tools: RuntimeDynamicToolDefinition[];
  toolsByName: Map<string, RuntimeDynamicToolDefinition>;
};

type AppServerDynamicToolLookup = {
  registration: AppServerDynamicToolRegistration;
  tool: RuntimeDynamicToolDefinition;
};

type PendingAppServerDynamicToolCall = {
  reject(error: Error): void;
  resolve(result: RuntimeDynamicToolCallResult): void;
};

type ToolCallBatchEffects = { memorySavedByTool: boolean };
type ToolCallBatchResult = ToolCallBatchEffects & { messages: RuntimeMessage[] };

type RuntimeToolCallExecutorOptions = {
  approvalGate?: ApprovalGate;
  approvalReviewer?(): ApprovalReviewer | undefined;
  appServerNotificationBus?: AppServerNotificationBus;
  clock: Clock;
  configStore?: Pick<ConfigStore, 'getConfig'>;
  ids: IdGenerator;
  imageStore?: GeneratedImageStore;
  memoryControl(): MemoryControl;
  policyAmendmentStore?: PolicyAmendmentStore;
  persistentToolApprovalStore?: PersistentToolApprovalStore;
  extensions?: Pick<ExtensionRuntime, 'dispatch'>;
  toolHost?: ToolHost;
  toolResultStore?: ToolResultStore;
  toolProgramRuntime?: ToolProgramRuntime;
  collaborationControl(): CollaborationControl;
  goalCoordinator(): GoalControl;
  threadStore: Pick<ThreadStore, 'getThread'>;
  appendEvent(threadId: string, event: Parameters<ThreadStore['appendEvent']>[1]): Promise<void>;
  publishMessage(threadId: string, turnId: string, message: RuntimeMessage): Promise<void>;
};

/** 管理工具审批、执行及相关事件投影。 */
export class RuntimeToolCallExecutor {
  private readonly toolApprovalStore = new ToolApprovalStore();
  private readonly nestedCalls = new Map<string, { content?: string }>();
  private readonly appServerDynamicToolsByThread = new Map<string, AppServerDynamicToolRegistration>();
  private readonly pendingAppServerDynamicToolCalls = new Map<string, PendingAppServerDynamicToolCall>();

  constructor(private readonly options: RuntimeToolCallExecutorOptions) {}

  get programsEnabled(): boolean { return Boolean(this.options.toolProgramRuntime); }

  shutdown(error: Error): void {
    this.options.toolProgramRuntime?.shutdown?.();
    for (const pending of this.pendingAppServerDynamicToolCalls.values()) pending.reject(error);
    this.pendingAppServerDynamicToolCalls.clear();
    this.appServerDynamicToolsByThread.clear();
  }

  registerDynamicTools(threadId: string, tools: RuntimeDynamicToolDefinition[], connectionId: string): void {
    if (!tools.length) {
      this.appServerDynamicToolsByThread.delete(threadId);
      return;
    }
    this.appServerDynamicToolsByThread.set(threadId, {
      connectionId,
      tools,
      toolsByName: new Map(tools.map((tool) => [tool.name, tool])),
    });
  }

  clearDynamicTools(threadId: string): void {
    this.appServerDynamicToolsByThread.delete(threadId);
  }

  answerDynamicToolResponse(id: string | number | null | undefined, response: { result?: unknown; error?: unknown }): boolean {
    const requestId = appServerRpcId(id);
    if (!requestId) return false;
    const pending = this.pendingAppServerDynamicToolCalls.get(requestId);
    if (!pending) return false;
    this.pendingAppServerDynamicToolCalls.delete(requestId);
    if (response.error !== undefined) {
      pending.reject(new Error(appServerDynamicToolErrorMessage(response.error)));
      return true;
    }
    try {
      pending.resolve(appServerDynamicToolResult(response.result));
    } catch (error) {
      pending.reject(error instanceof Error ? error : new Error(String(error)));
    }
    return true;
  }

  dynamicToolsForThread(threadId: string): RuntimeDynamicToolDefinition[] | undefined {
    return this.appServerDynamicToolsByThread.get(threadId)?.tools;
  }

  async runToolCalls(toolCalls: RuntimeToolCall[], context: RuntimeToolExecutionContext, toolRouter: RuntimeToolRouter | null, runtimeConfig: RuntimeConfigState | null | undefined): Promise<ToolCallBatchResult> {
    const messages: RuntimeMessage[] = [];
    const dispatchBatch = new CollaborationDispatchApprovalBatch(toolCalls);
    const effects: ToolCallBatchEffects = { memorySavedByTool: false };
    for (let index = 0; index < toolCalls.length; ) {
      const parallelBatch = toolRouter
        ? await this.collectParallelToolBatch(toolCalls, index, toolRouter)
        : [];
      if (parallelBatch.length > 1) {
        const scheduler = new ToolCallScheduler(6, context.signal);
        try {
          // Hooks may rewrite inputs after collection. Recheck approval for the final input,
          // and settle started work before cancellation escapes this batch.
          const executions = await Promise.allSettled(parallelBatch.map(toolCall => scheduler.run(true,
            () => this.runSingleToolCall(toolCall, context, toolRouter, runtimeConfig, effects))));
          const failure = executions.find(result => result.status === 'rejected');
          if (failure?.status === 'rejected') throw failure.reason;
          messages.push(...executions.flatMap(result => result.status === 'fulfilled' ? [result.value] : []));
        } finally { await scheduler.close(); }
        index += parallelBatch.length;
        continue;
      }

      const toolCall = toolCalls[index];
      messages.push(await this.runSingleToolCall(toolCall, context, toolRouter, runtimeConfig, effects, dispatchBatch));
      index += 1;
    }
    return { messages, memorySavedByTool: effects.memorySavedByTool
      || messages.some(message => this.options.memoryControl().isSuccessfulRememberMessage(message)) };
  }

  /**
   * 从当前位置开始收集一个连续的可并行只读工具批次。
   *
   * @param toolCalls 完整工具调用列表。
   * @param startIndex 本次尝试收集的起始下标。
   * @param toolRouter 当前 sampling step 捕获的工具路由器。
   */
  private async collectParallelToolBatch(toolCalls: RuntimeToolCall[], startIndex: number, toolRouter: RuntimeToolRouter): Promise<RuntimeToolCall[]> {
    const readFileKeys = new Set<string>();
    const batch: RuntimeToolCall[] = [];
    // 只收集连续批次；保留模型输出顺序，避免后面的工具依赖前一个工具结果时被提前执行。
    for (let index = startIndex; index < toolCalls.length; index += 1) {
      const toolCall = toolCalls[index];
      if (toolCall.argumentsError || isCollaborationDispatchTool(toolCall.name)) break;
      const parsedArguments = parseToolArguments(toolCall.arguments);
      if (!(await toolRouter.canRunInParallel(toolCall, parsedArguments))) break;
      const readFileKey = parallelReadFileKey(toolCall, parsedArguments);
      // 同一个文件片段重复读取不并行，避免浪费上下文并让模型误以为拿到了不同信息。
      if (readFileKey && readFileKeys.has(readFileKey)) break;
      if (readFileKey) readFileKeys.add(readFileKey);
      batch.push(toolCall);
    }
    return batch;
  }

  /**
   * 执行单个工具调用，负责预览、审批、运行、结果事件和 tool 消息。
   *
   * @param toolCall 要执行的工具调用。
   * @param context 当前工具执行上下文。
   * @param toolRouter 当前 sampling step 捕获的工具路由器。
   */
  private async runSingleToolCall(toolCall: RuntimeToolCall, context: RuntimeToolExecutionContext, toolRouter: RuntimeToolRouter | null, runtimeConfig: RuntimeConfigState | null | undefined, effects: ToolCallBatchEffects, dispatchBatch?: CollaborationDispatchApprovalBatch): Promise<RuntimeMessage> {
    let content = '';
    let status: 'success' | 'error' | 'rejected' = 'error';
    let attachments: RuntimeMessage['attachments'];
    let parsedArguments: unknown;
    try {
      throwIfAborted(context.signal);
      if (toolCall.argumentsError) {
        await this.publishToolCompleted(context.threadId, context.turnId, toolCall, undefined, 'error', toolCall.argumentsError);
        return this.publishToolMessage(context.threadId, context.turnId, toolCall, toolCall.argumentsError, 'error');
      }
      parsedArguments = parseToolArguments(toolCall.arguments);
      if (toolCall.name === RUN_CODE_TOOL_NAME) {
        if (!toolRouter || !this.options.toolProgramRuntime) throw new Error('Tool program runtime is unavailable.');
        await this.publishToolStarted(context.threadId, context.turnId, toolCall, parsedArguments);
        const programAttachments: NonNullable<RuntimeMessage['attachments']> = [];
        const programTools = toolRouter.programToolDefinitions.filter(tool => tool.name !== RUN_CODE_TOOL_NAME);
        content = await runToolProgram({
          arguments: parsedArguments, runtime: this.options.toolProgramRuntime, signal: context.signal,
          sessionId: context.threadId,
          toolCatalog: programTools.map(tool => ({ name: tool.name, description: tool.description })),
          toolNames: programTools.map(tool => tool.name),
          canRunInParallel: (name, args) => toolRouter.canRunInParallel({ id: '', name, arguments: JSON.stringify(args) }, args),
          callTool: async (name, args, signal, observationStep) => {
            const nested = { id: this.options.ids.id('tool_call'), name, arguments: JSON.stringify(args) };
            const capture: { content?: string } = {};
            this.nestedCalls.set(nested.id, capture);
            try {
              const message = await this.runSingleToolCall(nested, { ...context, signal,
                samplingStepId: observationStep === 0 ? context.samplingStepId : `${toolCall.id}:${observationStep}` }, toolRouter, runtimeConfig, effects);
              // A successful save remains an effect even if later program code fails.
              effects.memorySavedByTool ||= this.options.memoryControl().isSuccessfulRememberMessage(message);
              if (message.status !== 'complete') throw new Error(message.content);
              programAttachments.push(...message.attachments ?? []);
              const raw = capture.content ?? message.content;
              return { content: Buffer.byteLength(raw) < TOOL_PROGRAM_VALUE_BYTES / 2 ? raw : message.content,
                tool_call_id: nested.id, ...(message.toolResultRef ? { result_id: message.toolResultRef.resultId } : {}) };
            } finally { this.nestedCalls.delete(nested.id); }
          },
        });
        await this.publishToolCompleted(context.threadId, context.turnId, toolCall, parsedArguments, 'success', content);
        return this.publishToolMessage(context.threadId, context.turnId, toolCall, content, 'success', programAttachments, toolRouter);
      }
      const collaborationCall = this.options.collaborationControl().isToolName(toolCall.name);
      const goalCall = this.options.goalCoordinator().isToolName(toolCall.name);
      const restricted = context.toolAccess === 'read-only' || context.toolAccess === 'none';
      // These dispatch paths bypass the host's filtered catalog. Child reports are still allowed in read-only turns.
      const childReport = context.toolAccess === 'read-only' && context.mainConversation === false && toolCall.name === 'send_input';
      const featureToolWithheld = collaborationCall ? toolRouter?.withholdsCollaborationTools : toolRouter?.withholdsRuntimeFeatureTools;
      if (
        (collaborationCall || goalCall)
        && ((restricted && !childReport) || featureToolWithheld || (await this.options.threadStore.getThread(context.threadId))?.kind === 'side')
      ) {
        content = `Tool ${toolCall.name} is unavailable in this conversation.`;
        await this.publishToolCompleted(context.threadId, context.turnId, toolCall, parsedArguments, 'error', content);
        return this.publishToolMessage(context.threadId, context.turnId, toolCall, content, 'error');
      }
      if (collaborationCall) {
        const execution = await this.runCollaborationToolCall(toolCall, parsedArguments, context, runtimeConfig, dispatchBatch);
        return this.publishToolMessage(context.threadId, context.turnId, toolCall, execution.content, 'success', undefined, toolRouter);
      }
      if (goalCall) {
        const execution = await this.runGoalToolCall(toolCall, parsedArguments, context);
        return this.publishToolMessage(context.threadId, context.turnId, toolCall, execution.content, 'success', undefined, toolRouter);
      }
      const dynamicTool = restricted ? null : this.appServerDynamicToolForCall(context.threadId, toolCall.name, toolRouter);
      if (dynamicTool) {
        const execution = await this.runAppServerDynamicToolCall(toolCall, parsedArguments, context, dynamicTool.registration, dynamicTool.tool);
        return this.publishToolMessage(context.threadId, context.turnId, toolCall, execution.content, execution.status, undefined, toolRouter);
      }
      const memoryBlock = await this.options.memoryControl().toolBlockForCall(toolCall, context.threadId);
      if (memoryBlock) {
        content = memoryBlock;
        await this.publishToolCompleted(context.threadId, context.turnId, toolCall, parsedArguments, 'error', content);
        return this.publishToolMessage(context.threadId, context.turnId, toolCall, content, 'error', undefined, toolRouter);
      }
      // Runtime catalog discovery and authorized stored-result reads do not execute host tools.
      if (toolCall.name === READ_TOOL_RESULT_TOOL_NAME || toolCall.name === SEARCH_TOOLS_TOOL_NAME) {
        if (!toolRouter) {
          content = `Tool ${toolCall.name} failed: no tool host is available.`;
          await this.publishToolCompleted(context.threadId, context.turnId, toolCall, parsedArguments, 'error', content);
          return this.publishToolMessage(context.threadId, context.turnId, toolCall, content, 'error', undefined, toolRouter);
        }
        content = toolCall.name === SEARCH_TOOLS_TOOL_NAME
          ? toolRouter.searchTools(parsedArguments)
          : await toolRouter.runReadToolResult(parsedArguments, context.threadId);
        await this.publishToolCompleted(context.threadId, context.turnId, toolCall, parsedArguments, 'success', content);
        return this.publishToolMessage(context.threadId, context.turnId, toolCall, content, 'success', undefined, toolRouter);
      }
      if (!toolRouter) {
        content = `Tool ${toolCall.name} failed: no tool host is available.`;
        await this.publishToolCompleted(context.threadId, context.turnId, toolCall, parsedArguments, 'error', content);
        return this.publishToolMessage(context.threadId, context.turnId, toolCall, content, 'error', undefined, toolRouter);
      }
      const execution = await toolRouter.runToolCall(toolCall, parsedArguments, {
        postProcessResult: async (result) => {
          const processedResult = {
            ...result,
            attachments: await externalizeToolImageAttachments(result.attachments, this.options.imageStore),
          };
          await this.options.memoryControl().markPollutedByExternalContext(
            context.threadId,
            context.turnId,
            toolCall,
            processedResult,
          );
          return processedResult;
        },
      }, context);
      content = execution.content;
      status = execution.status;
      attachments = execution.result?.attachments;
    } catch (error) {
      if (isAbortError(error)) {
        if (this.nestedCalls.has(toolCall.id)) {
          const cancelled = 'Nested tool cancelled when its program ended; inspect any earlier effects before retrying.';
          await this.publishToolCompleted(context.threadId, context.turnId, toolCall, parsedArguments, 'error', cancelled);
          await this.publishToolMessage(context.threadId, context.turnId, toolCall, cancelled, 'error', undefined, toolRouter);
        }
        throw error;
      }
      if (error instanceof ToolPolicyRejectedError) {
        status = 'rejected';
        content = error.message;
      } else {
        content = `Tool ${toolCall.name} failed: ${error instanceof Error ? error.message : String(error)}`;
      }
      await this.publishToolCompleted(context.threadId, context.turnId, toolCall, parsedArguments, status, content);
    }
    return this.publishToolMessage(context.threadId, context.turnId, toolCall, content, status, attachments, toolRouter);
  }

  private appServerDynamicToolForCall(threadId: string, name: string, toolRouter: RuntimeToolRouter | null): AppServerDynamicToolLookup | null {
    const registration = this.appServerDynamicToolsByThread.get(threadId);
    const tool = registration?.toolsByName.get(name);
    if (!registration || !tool) return null;
    // 完整 host catalog 和 runtime 自带工具始终保留名称所有权；独占工具范围的轮次不运行动态工具。
    if (toolRouter?.reservesDynamicToolName(name) || toolRouter?.withholdsRuntimeFeatureTools) return null;
    return { registration, tool };
  }

  private async runAppServerDynamicToolCall(
    toolCall: RuntimeToolCall,
    parsedArguments: unknown,
    context: RuntimeToolExecutionContext,
    registration: AppServerDynamicToolRegistration,
    tool: RuntimeDynamicToolDefinition,
  ): Promise<{ content: string; status: 'success' | 'error' }> {
    if (!this.options.appServerNotificationBus) throw new Error('AppServer dynamic tool runtime is unavailable.');
    const startedAtMs = this.options.clock.now().getTime();
    await this.publishToolStarted(context.threadId, context.turnId, toolCall, parsedArguments);
    const requestId = this.options.ids.id('dynamic_tool_call');
    const pending = this.waitForAppServerDynamicToolResponse(requestId, context.signal, APP_SERVER_DYNAMIC_TOOL_TIMEOUT_MS);
    this.options.appServerNotificationBus.publish({
      method: 'item/tool/call',
      id: requestId,
      params: {
        threadId: context.threadId,
        turnId: context.turnId,
        callId: toolCall.id,
        namespace: tool.namespace ?? null,
        tool: tool.toolName,
        arguments: parsedArguments ?? {},
      },
    }, { connectionId: registration.connectionId });
    const result = await pending;
    const success = result.success !== false;
    const content = appServerDynamicToolContent(result.contentItems, success);
    await this.publishToolCompleted(context.threadId, context.turnId, toolCall, parsedArguments, success ? 'success' : 'error', content, {
      data: {
        contentItems: result.contentItems,
        namespace: tool.namespace ?? null,
        success,
        tool: tool.toolName,
      },
      resultPreview: content,
      startedAtMs,
    });
    return { content, status: success ? 'success' : 'error' };
  }

  private waitForAppServerDynamicToolResponse(requestId: string, signal: AbortSignal, timeoutMs: number): Promise<RuntimeDynamicToolCallResult> {
    return new Promise((resolve, reject) => {
      let settled = false;
      let timeout: ReturnType<typeof setTimeout>;
      const settle = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        signal.removeEventListener('abort', abort);
        this.pendingAppServerDynamicToolCalls.delete(requestId);
        fn();
      };
      timeout = setTimeout(() => {
        settle(() => reject(new Error(`Dynamic tool call timed out: ${requestId}`)));
      }, timeoutMs);
      const abort = () => {
        settle(() => reject(new TurnCancelledError()));
      };
      signal.addEventListener('abort', abort, { once: true });
      this.pendingAppServerDynamicToolCalls.set(requestId, {
        resolve: (result) => settle(() => resolve(result)),
        reject: (error) => settle(() => reject(error)),
      });
      if (signal.aborted) abort();
    });
  }

  private async runCollaborationToolCall(toolCall: RuntimeToolCall, parsedArguments: unknown, context: RuntimeToolExecutionContext,
    config: RuntimeConfigState | null | undefined, dispatchBatch?: CollaborationDispatchApprovalBatch): Promise<{ content: string }> {
    // The user can turn off automatic delegation while the provider is still streaming this call.
    const currentConfig = isCollaborationDispatchTool(toolCall.name) && this.options.configStore
      ? await this.options.configStore.getConfig() : config;
    const collaboration = this.options.collaborationControl();
    if (!collaboration.enabled(currentConfig, context)) throw new Error('Agent collaboration is unavailable in this turn.');
    const startedAtMs = this.options.clock.now().getTime();
    await this.publishToolStarted(context.threadId, context.turnId, toolCall, parsedArguments);
    const approved = isCollaborationDispatchTool(toolCall.name)
      && await (dispatchBatch ?? new CollaborationDispatchApprovalBatch([toolCall])).authorize(
        toolCall, collaborationEnabledForConfig(currentConfig),
        { control: collaboration, execution: context, gate: this.options.approvalGate, events: this.approvalEvents(context) },
      );
    const execution = await collaboration.execute(toolCall.name, parsedArguments, approved ? { ...context, toolCallId: toolCall.id } : context);
    await this.publishCollaborationItem(context.threadId, context.turnId, toolCall.id, execution.collabToolCall, 'in_progress');
    await this.publishCollaborationItem(context.threadId, context.turnId, toolCall.id, {
      ...execution.collabToolCall,
      agentStatus: execution.collabToolCall.agentStatus ?? 'completed',
    }, 'completed');
    await this.publishToolCompleted(context.threadId, context.turnId, toolCall, parsedArguments, 'success', execution.preview, {
      data: execution.data,
      resultPreview: execution.preview,
      startedAtMs,
    });
    return { content: execution.content };
  }

  private async runGoalToolCall(toolCall: RuntimeToolCall, parsedArguments: unknown, context: RuntimeToolExecutionContext): Promise<{ content: string }> {
    const startedAtMs = this.options.clock.now().getTime();
    await this.publishToolStarted(context.threadId, context.turnId, toolCall, parsedArguments);
    const execution = await this.options.goalCoordinator().execute(toolCall.name, parsedArguments, context);
    await this.publishToolCompleted(context.threadId, context.turnId, toolCall, parsedArguments, 'success', execution.preview, {
      data: execution.data,
      resultPreview: execution.preview,
      startedAtMs,
    });
    return { content: execution.content };
  }

  private async publishCollaborationItem(threadId: string, turnId: string, itemId: string, collabToolCall: RuntimeCollabToolCall, status: NonNullable<RuntimeStreamItem['status']>): Promise<void> {
    await this.options.appendEvent(threadId, {
      id: this.options.ids.id('event'),
      threadId,
      turnId,
      type: status === 'completed' || status === 'failed' || status === 'cancelled' ? 'item.completed' : 'item.started',
      createdAt: this.options.clock.now().toISOString(),
      payload: {
        item: {
          id: itemId,
          kind: 'collab_tool_call',
          status,
          collabToolCall,
        },
      },
    });
  }

  cleanupTurn(turnId: string): void {
    this.toolApprovalStore.clearTurn(turnId);
  }

  /**
   * 将工具执行结果写成 role=tool 的消息,供下一轮模型继续读取。
   *
   * 这里是工具结果进入模型上下文的统一边界:所有普通、动态、Goal、协作和错误
   * 结果都经过限额处理(PostToolUse hook / extension 已在 orchestrator 内先执行,
   * 因此截断发生在安全过滤之后)。值得保留的结果只在此处落盘,保存的是最终允许暴露
   * 给模型的完整文本,不保存原始 CDP 帧。
   *
   * @param threadId 目标线程 ID。
   * @param turnId 当前 turn ID。
   * @param toolCall 对应的模型工具调用。
   * @param content 工具返回给模型的文本内容。
   * @param status 执行结果；完成返回不等于执行成功，拒绝和失败必须保留到模型回放。
   * @param attachments 工具返回给模型的图片等附件。
   * @param toolRouter 当前 sampling step 的工具路由器,用于查询该工具的输出上限。
   */
  private async publishToolMessage(
    threadId: string,
    turnId: string,
    toolCall: RuntimeToolCall,
    content: string,
    status: 'success' | 'error' | 'rejected',
    attachments?: RuntimeMessage['attachments'],
    toolRouter: RuntimeToolRouter | null = null,
  ): Promise<RuntimeMessage> {
    const bounded = await this.boundToolMessageContent(threadId, toolCall, content, toolRouter);
    const nested = this.nestedCalls.get(toolCall.id);
    if (nested) nested.content = content;
    const message: RuntimeMessage = {
      id: this.options.ids.id('msg'),
      turnId,
      role: 'tool',
      ...(nested ? { visibility: 'transcript' as const } : {}),
      toolCallId: toolCall.id,
      toolName: toolCall.name,
      content: bounded.content,
      ...(bounded.toolResultRef ? { toolResultRef: bounded.toolResultRef } : {}),
      ...(attachments?.length ? { attachments: attachments.map((attachment) => ({ ...attachment })) } : {}),
      createdAt: this.options.clock.now().toISOString(),
      status: status === 'success' ? 'complete' : 'error',
    };
    await this.options.publishMessage(threadId, turnId, message);
    return message;
  }

  /**
   * 对工具结果应用模型可见 token 上限;超限时写入本地结果存储并返回引用。
   * 中型结果也保存引用供工作集投影回读。保存失败时降级为只做有界截断,不让
   * 存储故障阻断工具消息发布。
   */
  private async boundToolMessageContent(
    threadId: string,
    toolCall: RuntimeToolCall,
    content: string,
    toolRouter: RuntimeToolRouter | null,
  ): Promise<{ content: string; toolResultRef?: NonNullable<RuntimeMessage['toolResultRef']> }> {
    const policyLimit = toolRouter
      ? await toolRouter.modelOutputTokenLimitFor(toolCall.name)
      : TOOL_OUTPUT_BUDGET_DEFAULT_TOKENS;
    const tokenLimit = requestedToolOutputTokenLimit(toolCall.name, parseToolArguments(toolCall.arguments), policyLimit);
    const bounded = boundToolOutput({ content, tokenLimit });
    // Keep medium observations retrievable too; tiny results do not justify disk/index churn.
    if (!bounded.truncated && (bounded.originalEstimatedTokens < 1_024 || toolCall.name === READ_TOOL_RESULT_TOOL_NAME)) return { content };
    if (!this.options.toolResultStore) return { content: bounded.content };

    const resultId = this.options.ids.id('tool_result');
    let locallyTruncated = false;
    try {
      const saved = await this.options.toolResultStore.save({
        resultId,
        threadId,
        toolCallId: toolCall.id,
        toolName: toolCall.name,
        fullText: content,
        originalEstimatedTokens: bounded.originalEstimatedTokens,
        visibleTokenLimit: tokenLimit,
        locallyTruncated: false,
      });
      locallyTruncated = saved.locallyTruncated;
    } catch (error) {
      console.warn(`[desktop-runtime] Failed to store tool result ${resultId}.`, error);
      return { content: bounded.content };
    }
    const final = boundToolOutput({
      content,
      tokenLimit,
      resultId,
      ...(locallyTruncated ? { locallyTruncated: true } : {}),
    });
    return {
      content: final.content,
      toolResultRef: {
        resultId,
        originalEstimatedTokens: final.originalEstimatedTokens,
        visibleTokens: final.visibleTokens,
        visibleTokenLimit: tokenLimit,
        ...(locallyTruncated ? { locallyTruncated: true } : {}),
      },
    };
  }

  /**
   * 发布 tool.started 事件，提前展示工具名、参数和可选预览。
   *
   * @param threadId 目标线程 ID。
   * @param turnId 当前 turn ID。
   * @param toolCall 对应的模型工具调用。
   * @param parsedArguments 已解析的工具参数。
   * @param resultPreview 工具执行前可展示的结果预览。
   */
  private async publishToolStarted(threadId: string, turnId: string, toolCall: RuntimeToolCall, parsedArguments: unknown, resultPreview?: string, plugin?: RuntimePluginReference): Promise<void> {
    await this.options.appendEvent(threadId, {
      id: this.options.ids.id('event'),
      threadId,
      turnId,
      type: 'tool.started',
      createdAt: this.options.clock.now().toISOString(),
      payload: {
        toolCallId: toolCall.id,
        toolName: toolCall.name,
        argumentsPreview: previewArguments(parsedArguments),
        resultPreview,
        ...(plugin ? { plugin: { ...plugin } } : {}),
      },
    });
  }

  /**
   * 根据模型流式输出的 tool_call_delta 发布限频后的渐进式工具预览。
   *
   * @param announcedToolPreviews 已发布预览的签名缓存。
   * @param call 本次模型输出的工具调用增量。
   * @param partialToolCalls 已合并的部分工具调用缓存。
   * @param threadId 目标线程 ID。
   * @param toolRouter 当前 sampling step 的工具路由器。
   * @param turnId 当前 turn ID。
   */
  async publishToolCallDeltaPreview({ announcedToolPreviews, call, partialToolCalls, threadId, toolRouter, turnId }: { announcedToolPreviews: Map<string, ToolPreviewAnnouncement>; call: RuntimeToolCallDeltaLike; partialToolCalls: Map<string, RuntimeToolCall>; threadId: string; toolRouter: RuntimeToolRouter | null; turnId: string }): Promise<void> {
    if (!toolRouter) return;
    const id = call.id || `tool_call_${partialToolCalls.size}`;
    const current = partialToolCalls.get(id) ?? { id, name: '', arguments: '' };
    // 部分模型会分片输出 arguments；这里尽量合并成可预览的渐进工具调用。
    const next = {
      id,
      name: call.name || current.name,
      arguments: mergeToolArgumentDelta(current.arguments, call.argumentsDelta),
    };
    partialToolCalls.set(id, next);
    if (!next.name) return;
    if (!toolRouter.canRouteTool(next.name)) return;

    const previous = announcedToolPreviews.get(id);
    const argumentsLength = next.arguments.length;
    const announcedAtMs = this.options.clock.now().getTime();
    // 文件内容可能逐 token 输出。先按参数增长量限频，避免每个 token 都计算 diff、落盘和触发 renderer 更新。
    if (previous && argumentsLength >= previous.argumentsLength
      && argumentsLength - previous.argumentsLength < TOOL_PREVIEW_ARGUMENT_GROWTH_THRESHOLD) return;
    if (previous && announcedAtMs - previous.announcedAtMs < TOOL_PREVIEW_MIN_INTERVAL_MS) return;

    const preview = await toolRouter.previewPartialToolCall(next.name, next.arguments);
    // 单独的左花括号不包含有用的目标或进度信息。等待首次主机预览，可以让 file_path
    // 之类的路径立即显示，而不是被后续 1 KiB 的节流窗口遮蔽。
    if (!previous && !preview && argumentsLength < TOOL_PREVIEW_ARGUMENT_GROWTH_THRESHOLD) return;
    const argumentsPreview = preview?.argumentsPreview ?? previewPartialArguments(next.arguments);
    const resultPreview = preview?.resultPreview;
    const signature = toolPreviewSignature(next.name, argumentsPreview, resultPreview);
    // 文件流中的正文和行数会持续增长，但路径集合不变时没有新的可操作信息。
    // 最终完整差异由 tool.started/tool.completed 发布，无需把中间计数反复持久化。
    if (previous?.signature === signature) {
      announcedToolPreviews.set(id, { announcedAtMs, argumentsLength, signature });
      return;
    }
    announcedToolPreviews.set(id, { announcedAtMs, argumentsLength, signature });
    await this.options.appendEvent(threadId, {
      id: this.options.ids.id('event'),
      threadId,
      turnId,
      type: 'tool.preview',
      createdAt: this.options.clock.now().toISOString(),
      payload: {
        toolCallId: id,
        toolName: next.name,
        argumentsPreview,
        argumentsLength,
        resultPreview,
      },
    });
  }

  /**
   * 发布工具运行过程中的流式输出片段。
   *
   * @param threadId 目标线程 ID。
   * @param turnId 当前 turn ID。
   * @param toolCall 对应的模型工具调用。
   * @param delta 工具输出流片段和来源信息。
   */
  private async publishToolOutputDelta(threadId: string, turnId: string, toolCall: RuntimeToolCall, delta: ToolOutputDelta): Promise<void> {
    if (!delta.delta) return;
    await this.options.appendEvent(threadId, {
      id: this.options.ids.id('event'),
      threadId,
      turnId,
      type: 'tool.output_delta',
      createdAt: this.options.clock.now().toISOString(),
      payload: {
        toolCallId: toolCall.id,
        toolName: toolCall.name,
        delta: delta.delta,
        stream: delta.stream,
        processId: delta.processId,
      },
    });
  }

  async publishHookStarted(threadId: string, turnId: string, run: RuntimeHookRun): Promise<void> {
    const createdAt = this.options.clock.now().toISOString();
    await this.options.appendEvent(threadId, {
      id: this.options.ids.id('event'),
      threadId,
      turnId,
      type: 'hook.started',
      createdAt,
      payload: {
        ...run,
        startedAt: run.startedAt ?? createdAt,
        status: 'running',
      },
    });
  }

  async publishHookCompleted(threadId: string, turnId: string, run: RuntimeHookRun): Promise<void> {
    const createdAt = this.options.clock.now().toISOString();
    await this.options.appendEvent(threadId, {
      id: this.options.ids.id('event'),
      threadId,
      turnId,
      type: 'hook.completed',
      createdAt,
      payload: {
        ...run,
        completedAt: run.completedAt ?? createdAt,
      },
    });
  }

  /**
   * 发布 tool.completed 事件，记录最终状态、预览、数据和耗时。
   *
   * @param threadId 目标线程 ID。
   * @param turnId 当前 turn ID。
   * @param toolCall 对应的模型工具调用。
   * @param parsedArguments 已解析的工具参数。
   * @param status 工具最终状态。
   * @param content 工具返回内容或错误文案。
   * @param metadata 可选数据、预览和开始时间。
   */
  private async publishToolCompleted(threadId: string, turnId: string, toolCall: RuntimeToolCall, parsedArguments: unknown, status: 'success' | 'error' | 'rejected', content: string, metadata: { data?: unknown; resultPreview?: string; startedAtMs?: number } = {}): Promise<void> {
    const completedAt = this.options.clock.now();
    await this.options.appendEvent(threadId, {
      id: this.options.ids.id('event'),
      threadId,
      turnId,
      type: 'tool.completed',
      createdAt: completedAt.toISOString(),
      payload: {
        toolCallId: toolCall.id,
        toolName: toolCall.name,
        status,
        content: previewToolContent(content),
        argumentsPreview: previewArguments(parsedArguments),
        // 结构化预览必须保持可解析。文本截断可能从令牌中间切断 JSON，并静默移除
        // 聊天区和审查投影所需的文件路径或变更计数。
        resultPreview: metadata.resultPreview,
        data: metadata.data,
        durationMs: metadata.startedAtMs === undefined ? undefined : Math.max(0, completedAt.getTime() - metadata.startedAtMs),
      },
    });
    // The completed event is the authoritative terminal state. A secondary diff
    // projection must never make the caller publish a conflicting second state.
    await this.publishTurnDiffFromToolPreview(threadId, turnId, toolCall.name, status, metadata.resultPreview).catch(() => undefined);
  }

  private async publishTurnDiffFromToolPreview(threadId: string, turnId: string, toolName: string, status: 'success' | 'error' | 'rejected', resultPreview?: string): Promise<void> {
    if (status !== 'success' || !FILE_MUTATION_TOOL_NAMES.has(toolName)) return;
    const unifiedDiff = unifiedDiffFromToolPreview(resultPreview);
    if (!unifiedDiff) return;
    await this.options.appendEvent(threadId, {
      id: this.options.ids.id('event'),
      threadId,
      turnId,
      type: 'turn.diff',
      createdAt: this.options.clock.now().toISOString(),
      payload: { unifiedDiff },
    });
  }

  toolOrchestratorFor(context: RuntimeToolExecutionContext, runtimeConfig: RuntimeConfigState | null | undefined): ToolOrchestrator | null {
    if (!this.options.toolHost) return null;
    return new ToolOrchestrator({
      toolHost: this.options.toolHost,
      approvalGate: this.options.approvalGate,
      approvalReviewer: this.options.approvalReviewer?.(),
      approvalReviewerMode: runtimeConfig?.approvalReviewer ?? 'user',
      approvalStore: this.toolApprovalStore,
      policyAmendmentStore: this.options.policyAmendmentStore,
      persistentToolApprovalStore: this.options.persistentToolApprovalStore,
      extensions: this.options.extensions,
      hookRunner: createRuntimeToolHookRunner(runtimeConfig),
      clock: this.options.clock,
      events: {
        publishToolStarted: (toolCall, parsedArguments, resultPreview, plugin) => this.publishToolStarted(context.threadId, context.turnId, toolCall, parsedArguments, resultPreview, plugin),
        publishToolCompleted: (toolCall, parsedArguments, status, content, metadata = {}) => this.publishToolCompleted(context.threadId, context.turnId, toolCall, parsedArguments, status, content, metadata),
        publishToolOutputDelta: (toolCall, delta) => this.publishToolOutputDelta(context.threadId, context.turnId, toolCall, delta),
        publishHookStarted: (run) => this.publishHookStarted(context.threadId, context.turnId, run),
        publishHookCompleted: (run) => this.publishHookCompleted(context.threadId, context.turnId, run),
        ...this.approvalEvents(context),
      },
    });
  }

  private approvalEvents({ threadId, turnId }: RuntimeToolExecutionContext): ToolApprovalLifecycleEvents {
    return {
      publishApprovalRequested: (approval) => this.options.appendEvent(threadId, {
        id: this.options.ids.id('event'), threadId, turnId,
        type: 'approval.requested', createdAt: approval.createdAt,
        payload: { approval },
      }),
      publishApprovalResolved: (approvalId, decision, message, createdAt, metadata) => this.options.appendEvent(threadId, {
        id: this.options.ids.id('event'), threadId, turnId,
        type: 'approval.resolved', createdAt: createdAt ?? this.options.clock.now().toISOString(),
        payload: { approvalId, decision, message, ...metadata },
      }),
    };
  }
}

function toolPreviewSignature(
  toolName: string,
  argumentsPreview: string,
  resultPreview: string | undefined,
): string {
  if (!FILE_MUTATION_TOOL_NAMES.has(toolName)) {
    return JSON.stringify({ toolName, argumentsPreview, resultPreview });
  }
  const targets = new Set<string>();
  collectFileMutationTargets(parsePreviewJson(resultPreview), targets);
  collectFileMutationTargets(parsePreviewJson(argumentsPreview), targets);
  return JSON.stringify({ toolName, targets: [...targets].sort() });
}

function collectFileMutationTargets(value: unknown, targets: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectFileMutationTargets(item, targets);
    return;
  }
  if (!value || typeof value !== 'object') return;
  const record = value as Record<string, unknown>;
  const pathValue = record.path ?? record.file_path ?? record.target_path ?? record.file;
  if (typeof pathValue === 'string' && pathValue.trim()) targets.add(pathValue.trim().replace(/\\/g, '/'));
  for (const key of ['diff', 'diffs', 'files', 'changes']) {
    collectFileMutationTargets(record[key], targets);
  }
}

function parsePreviewJson(value: string | undefined): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}
