import { ContextTokenCalibration, contextModelIdentity } from '../context/context-token-calibration.js';
import {
  normalizeRuntimeSkillReferences,
  runtimeText,
  type RuntimeEnvironment,
  type RuntimeMemoryCitation,
  type RuntimeMessage,
  type RuntimeToolCall,
  type RuntimeUsage,
} from '@setsuna-desktop/contracts';
import type { Clock } from '../../ports/clock.js';
import type { ConfigStore } from '../../ports/config-store.js';
import type { ExtensionRuntime } from '../../ports/extension-runtime.js';
import type { IdGenerator } from '../../ports/id-generator.js';
import type { ThreadStore } from '../../ports/thread-store.js';
import type { ToolExecutionContext, ToolHost, ToolTurnCleanupOutcome } from '../../ports/tool-host.js';
import type { CollaborationControl, CollaborationReview } from '@setsuna-desktop/feature-collaboration/contracts';
import type { MemoryControl } from '@setsuna-desktop/feature-memory/contracts';
import type {
  ThreadTitleGenerationControl,
} from '@setsuna-desktop/feature-thread-title-generation/contracts';
import { HookStoppedTurnError } from '../context/runtime-context-compactor.js';
import { formContinuationInput } from '../context/form-continuation.js';
import {
  inferRuntimeResponseLanguage,
  requestedRuntimeResponseLanguage,
  resolveRuntimeResponseLanguage,
} from '../context/runtime-response-language.js';
import type { RuntimeHookCoordinator } from '../lifecycle/runtime-hook-coordinator.js';
import type { RuntimeTurnFinalizer } from '../lifecycle/runtime-turn-finalizer.js';
import type { RuntimeTurnInputCoordinator } from '../lifecycle/runtime-turn-input-coordinator.js';
import type { RuntimeTurnTerminationCoordinator } from '../lifecycle/runtime-turn-termination-coordinator.js';
import type { RuntimeQueuedSteer } from '../lifecycle/turn-input-queue.js';
import type { RuntimeTurnTaskRegistry } from '../lifecycle/turn-task-registry.js';
import type { RuntimeToolCallExecutor } from '../tools/runtime-tool-call-executor.js';
import { parseToolArguments } from './agent-loop-tool-utils.js';
import type { RuntimeModelSampler } from './runtime-model-sampler.js';
import type { RuntimePromptSuggestions } from './runtime-prompt-suggestions.js';
import { assertNewToolCallBatchInvariants } from './runtime-model-message-order.js';
import type { RuntimeSamplingContextBuilder } from './runtime-sampling-context-builder.js';
import { RuntimeShutdownError, isAbortError, throwIfAborted } from './runtime-turn-errors.js';
import type { RuntimeTurnExecutionInput } from './runtime-turn-run-factory.js';
import { addRuntimeUsage } from './runtime-usage.js';
import { runtimeConfigForTurn } from './runtime-turn-policy.js';

type RuntimeAgentTurnRunnerOptions = {
  goalCompletionBlockReason(threadId: string, turnId: string): Promise<string | null>;
  clock: Clock;
  collaborationControl(): CollaborationControl;
  memoryControl(): MemoryControl;
  configStore?: ConfigStore;
  hooks: Pick<RuntimeHookCoordinator, 'runStopHooks' | 'runTurnStartHooks' | 'stopContinuationMessages'>;
  ids: IdGenerator;
  modelSampler: Pick<RuntimeModelSampler, 'sample'>;
  promptSuggestions: Pick<RuntimePromptSuggestions, 'start'>;
  samplingContexts: Pick<RuntimeSamplingContextBuilder, 'build' | 'beginDiscovery'>;
  threadTitleGeneration(): Pick<ThreadTitleGenerationControl, 'start'>;
  toolExecutor: Pick<RuntimeToolCallExecutor, 'cleanupTurn' | 'runToolCalls'>;
  toolHost?: ToolHost;
  turnFinalizer: Pick<RuntimeTurnFinalizer, 'finish' | 'publishReviewModeMessage'>;
  turnInputs: Pick<RuntimeTurnInputCoordinator, 'drainMailboxMessages' | 'drainSteers'>;
  turnTasks: Pick<RuntimeTurnTaskRegistry, 'stopAcceptingSteers' | 'taskFor'>;
  turnTermination: Pick<RuntimeTurnTerminationCoordinator, 'publishCancelledOnce'>;
  extensions?: Pick<ExtensionRuntime, 'dispatch'>;
  appendEvent(threadId: string, event: Parameters<ThreadStore['appendEvent']>[1]): Promise<void>;
  completeMessage(
    threadId: string,
    turnId: string,
    messageId: string,
    payload: {
      content?: string;
      phase: NonNullable<RuntimeMessage['phase']>;
      usage?: RuntimeUsage;
      toolCalls?: RuntimeToolCall[];
      memoryCitation?: RuntimeMemoryCitation;
      providerMetadata?: RuntimeMessage['providerMetadata'];
    },
  ): Promise<void>;
  publishAssistantDelta(threadId: string, turnId: string, messageId: string, text: string): Promise<void>;
  publishAssistantItemDelta(threadId: string, turnId: string, messageId: string, text: string): Promise<void>;
  publishMessage(
    threadId: string,
    turnId: string,
    message: RuntimeMessage,
    options?: { queuedInputId?: string },
  ): Promise<void>;
};


export class RuntimeAgentTurnRunner {
  constructor(private readonly options: RuntimeAgentTurnRunnerOptions) {}

  async run({
    attachments,
    options = {},
    samplingModel,
    signal,
    skillIds,
    inheritedSkillIds,
    skillReferences,
    text,
    thinkingOptions = {},
    thread,
    threadId,
    turnModel,
    turnId,
  }: RuntimeTurnExecutionInput): Promise<void> {
    const createdAt = this.options.clock.now().toISOString();
    let activeAssistantMessageId: string | null = null;
    let settleCompactionUsage: (() => Promise<void>) | undefined;
    const publishUserMessage = options.publishUserMessage !== false;
    // Direct ordinary resumes keep delegated provenance; explicit review/goal modes keep their own policy.
    const taskKind = (options.taskKind === undefined || options.taskKind === 'regular')
      && thread.kind !== 'side' && thread.parentThreadId ? 'subagent' : options.taskKind ?? 'regular';
    // A reviewer keeps its subagent lifecycle and mailbox, with the same inspection policy as its parent.
    const review = options.review;
    const reviewMode = taskKind === 'review' || Boolean(review);
    const selectedSkillIds = [...new Set(skillIds.map((skillId) => skillId.trim()).filter(Boolean))];
    const selectedSkillReferences = normalizeRuntimeSkillReferences({
      content: text,
      references: skillReferences,
      skillIds: selectedSkillIds,
    });
    const userMessage: RuntimeMessage = options.userMessage ?? {
      id: this.options.ids.id('msg'),
      clientId: options.clientId,
      turnId,
      role: 'user',
      inputKind: taskKind === 'subagent' && !options.userInitiated ? 'subagent_task' : options.inputKind,
      promptSource: taskKind === 'subagent' && !options.userInitiated ? 'collaboration' : options.promptSource,
      ...(options.userInputReply ? { userInputReply: { ...options.userInputReply, modelInput: null } } : {}),
      ...(options.automationTask ? { automationTask: { ...options.automationTask } } : {}),
      ...(options.editorContext ? { editorContext: options.editorContext } : {}),
      content: text,
      skillIds: selectedSkillIds.length ? selectedSkillIds : undefined,
      ...(inheritedSkillIds ? { inheritedSkillIds: [...inheritedSkillIds] } : {}),
      skillReferences: selectedSkillReferences.length ? selectedSkillReferences : undefined,
      attachments,
      createdAt,
      status: 'complete',
    };
    const modelInput = options.modelInput ?? formContinuationInput(userMessage, thread.messages);
    // Regeneration keeps the message ID, but compaction must recognize its input
    // as part of the current execution rather than the original turn's history.
    let modelUserMessage: RuntimeMessage = {
      ...userMessage,
      turnId,
      content: modelInput || userMessage.content,
    };
    const includeUserMessageInConversation = publishUserMessage || options.includeUserMessageInModel === true;
    let runtimeConfig = runtimeConfigForTurn(await this.options.configStore?.getConfig().catch(() => null), options.unattended);
    let responseLanguage = resolveRuntimeResponseLanguage({
      currentUserContent: publishUserMessage && !userMessage.promptSource
        ? userMessage.content
        : taskKind === 'subagent'
          ? userMessage.content
          : undefined,
      conversationMessages: thread.messages,
      // 审查沿用用户请求的语言，界面语言只作为兜底；普通对话跟随已选界面语言。
      fallback: review?.language ?? 'zh-CN',
      interfaceLanguage: reviewMode ? undefined : runtimeConfig?.desktopSettings?.interfaceLanguage ?? 'zh-CN',
    });
    // A child can keep using earlier skills without recording them as fresh choices on a user's resume message.
    let activeSkillIds = [...new Set([...selectedSkillIds, ...(inheritedSkillIds ?? [])])];
    let activeThinkingOptions = thinkingOptions;
    const runningTask = this.options.turnTasks.taskFor(threadId, turnId);
    if (runningTask) runningTask.thinkingOptions = activeThinkingOptions;

    await this.options.appendEvent(threadId, {
      id: this.options.ids.id('event'),
      threadId,
      turnId,
      type: 'turn.started',
      createdAt,
      payload: {
        input: text,
        taskKind,
        ...(turnModel ? { modelBinding: { ...turnModel.binding } } : {}),
      },
    });
    if (publishUserMessage) {
      await this.options.publishMessage(threadId, turnId, userMessage, {
        queuedInputId: options.queuedInputId,
      });
    } else if (userMessage.userInputReply) {
      await this.recordFormInput(threadId, turnId, userMessage, { ...userMessage.userInputReply, modelInput: null });
    }
    if (review && taskKind === 'review') await this.options.turnFinalizer.publishReviewModeMessage(threadId, turnId, 'entered', review.displayText);
    let usage: RuntimeUsage | undefined;
    let cleanupStatus: ToolTurnCleanupOutcome['status'] = 'completed';
    let cleanupEnvironment: RuntimeEnvironment | undefined;
    let settledContent: string | undefined;
    try {
      const turnStartHooks = await this.options.hooks.runTurnStartHooks({
        unattended: options.unattended,
        prompt: modelInput ?? text,
        runtimeConfig,
        signal,
        thread,
        turnId,
      });
      if (turnStartHooks.stopped) {
        settledContent = turnStartHooks.reason;
        this.options.turnTasks.stopAcceptingSteers(threadId, turnId);
        await this.options.publishMessage(threadId, turnId, {
          id: this.options.ids.id('msg'),
          turnId,
          role: 'assistant',
          content: turnStartHooks.reason,
          streamParts: [{ type: 'content', content: turnStartHooks.reason }],
          createdAt: this.options.clock.now().toISOString(),
          status: 'complete',
          phase: 'final_answer',
        });
        await this.options.appendEvent(threadId, {
          id: this.options.ids.id('event'),
          threadId,
          turnId,
          type: 'turn.completed',
          createdAt: this.options.clock.now().toISOString(),
          payload: { taskKind },
        });
        return;
      }
      if (turnStartHooks.prompt !== undefined) {
        modelUserMessage = { ...modelUserMessage, content: turnStartHooks.prompt };
      }
      if (userMessage.userInputReply) {
        const userInputReply = { ...userMessage.userInputReply, modelInput: modelUserMessage.content };
        await this.recordFormInput(threadId, turnId, userMessage, userInputReply);
        modelUserMessage = { ...modelUserMessage, userInputReply };
      }
      const additionalContextMessages = [
        ...(options.runtimeContextMessages ?? []),
        ...turnStartHooks.contextMessages,
      ];
      // Bound editors already have their target. Main chat needs the reference to open the right canvas.
      // Editor data has user trust and never changes the user message or the conversation title.
      function attachEditorContext(message: RuntimeMessage) {
        const editor = message.editorContext;
        if (!editor || (thread.featureId && !editor.variantCount)) return;
        additionalContextMessages.push({
          id: `editor_${message.id}`, turnId, role: 'user', promptSource: 'runtime_context', visibility: 'model',
          createdAt: message.createdAt, status: 'complete', content: JSON.stringify({ editor }),
        });
      }
      attachEditorContext(userMessage);
      // 标题由 Feature 在后台生成并落盘，不阻塞主回答，也不绑定当前轮次的取消信号。
      if (!options.threadMessageTurn) void this.options.threadTitleGeneration().start({
        attachmentCount: attachments.length,
        conversationModel: turnModel
          ? {
              providerId: turnModel.binding.providerId,
              model: turnModel.binding.modelCode,
            }
          : undefined,
        taskKind,
        thread,
        turnId,
        userContent: userMessage.content,
      });

      throwIfAborted(signal);
      // SamplingContextBuilder 统一管理单次请求边界，使压缩逻辑能够计入临时提示片段、
      // 工具模式和输出预留空间。
      // Regeneration reuses the stored user message. Replace its model-facing copy in place
      // so the full review prompt (or a hook rewrite) is applied without duplicating the input.
      let conversationMessages = includeUserMessageInConversation
        ? [...thread.messages, modelUserMessage]
        : thread.messages.map((message) => message.id === userMessage.id ? modelUserMessage : message);
      let reviewDispatch: CollaborationReview | undefined;
      if (review?.collaboration && taskKind === 'review' && !thread.parentThreadId && thread.kind !== 'side'
        && this.options.collaborationControl().available) {
        // Reserve the dedicated model for the reviewer. The conversation model owns the first step and the tool call.
        reviewDispatch = {
          inputMessageId: userMessage.id,
          displayText: review.displayText,
          prompt: modelUserMessage.content,
          developerInstructions: review.collaboration.reviewerInstructions,
          language: responseLanguage,
          modelBinding: samplingModel?.binding,
        };
        samplingModel = turnModel;
      }
      // review turn 展示给用户的是简短文案，发给模型的是完整 review prompt，两者在这里分流。
      runtimeConfig = runtimeConfig ?? await this.options.configStore?.getConfig().catch(() => null);
      const userSteers: string[] = [];
      const withSteers = (content: string) => [content, ...userSteers].filter(Boolean).join('\n\n');
      const appendSteersToConversation = (steers: RuntimeQueuedSteer[]) => {
        if (!steers.length) return false;
        const messages = steers.map((steer) => steer.message);
        // 与现有 turn/steer 语义对齐：steer 是同一 turn 的原始用户输入，
        // 不在 runtime 侧改写成额外提示词，只在下一个 sampling step 并入上下文。
        conversationMessages.push(...messages);
        for (const message of messages) {
          userSteers.push(message.content.trim());
          attachEditorContext(message);
          responseLanguage = (!reviewMode && runtimeConfig?.desktopSettings?.interfaceLanguage
            ? requestedRuntimeResponseLanguage(message.content)
            : inferRuntimeResponseLanguage(message.content)) ?? responseLanguage;
        }
        activeSkillIds = [...new Set([...activeSkillIds, ...steers.flatMap((steer) => steer.skillIds)])];
        const thinkingSteer = [...steers].reverse().find((steer) => typeof steer.thinking === 'boolean');
        if (thinkingSteer) {
          activeThinkingOptions = {
            thinking: thinkingSteer.thinking === true,
            ...(thinkingSteer.thinking === true && thinkingSteer.thinkingEffort
              ? { reasoningEffort: thinkingSteer.thinkingEffort }
              : {}),
          };
        }
        return true;
      };
      const appendMailboxMessagesToConversation = (messages: RuntimeMessage[]) => {
        if (!messages.length) return false;
        conversationMessages.push(...messages);
        return true;
      };
      let conversationSeq = thread.lastSeq;
      let memorySavedByTool = false;
      let stopHookActive = false;
      let toolCorrectionAttempted = false;
      let toolCorrection: RuntimeMessage | undefined;
      const publishedModelHistoryWarnings = new Set<string>();
      const discovery = this.options.samplingContexts.beginDiscovery(threadId);
      const contextTokenCalibration = new ContextTokenCalibration(thread.contextUsageBaseline);

      // 一个 turn 可能包含多段 assistant：工具调用会结束当前段，把 tool 消息补回上下文后再问模型。
      while (true) {
        throwIfAborted(signal);
        const receivedMailbox = appendMailboxMessagesToConversation(await this.options.turnInputs.drainMailboxMessages(threadId, turnId));
        const receivedSteer = appendSteersToConversation(await this.options.turnInputs.drainSteers(threadId, turnId));
        if (receivedMailbox || receivedSteer) toolCorrection = undefined;
        if (runningTask) runningTask.thinkingOptions = activeThinkingOptions;
        const collaboration = this.options.collaborationControl();
        // Receive child results between model steps even while the parent still has tools to run.
        conversationMessages.push(...await collaboration.collectPendingChildren(threadId, turnId, signal, { wait: false }));
        const stepContext = await this.options.samplingContexts.build({
          acceptedResponseFormats: options.acceptedResponseFormats,
          discovery,
          contextTokenCalibration,
          conversationSeq,
          conversationMessages,
          hookContextMessages: toolCorrection ? [...additionalContextMessages, toolCorrection] : additionalContextMessages,
          reviewDispatchMessage: reviewDispatch && review?.collaboration ? {
            id: 'desktop_review_dispatch', turnId, role: 'developer', promptSource: 'review',
            content: review.collaboration.dispatchInstructions, visibility: 'model', status: 'complete', createdAt,
          } : undefined,
          responseLanguage,
          runtimeConfig,
          unattended: options.unattended,
          signal,
          skillIds: activeSkillIds,
          thinkingOptions: activeThinkingOptions,
          thread,
          threadId,
          taskKind,
          reviewMode,
          turnId,
          samplingModel,
          turnModel,
          toolAccess: reviewMode || options.threadMessageTurn ? 'read-only' : 'all',
          threadMessageTurn: options.threadMessageTurn,
          regeneratedInputId: options.userMessage?.id,
        });
        // Pi merges developer messages into the system prompt. Never repeat a stale correction after a tool ran.
        if (toolCorrection) {
          toolCorrectionAttempted = true;
          toolCorrection = undefined;
        }
        cleanupEnvironment = stepContext.toolContext.environment;
        settleCompactionUsage = stepContext.settleCompactionUsage ?? settleCompactionUsage;
        conversationMessages = stepContext.conversationMessages;
        conversationSeq = stepContext.snapshot.threadLastSeq;
        responseLanguage = stepContext.responseLanguage;
        runtimeConfig = stepContext.runtimeConfig;
        const newModelHistoryWarnings = (stepContext.modelHistoryWarnings ?? [])
          .filter((warning) => !publishedModelHistoryWarnings.has(warning));
        if (newModelHistoryWarnings.length) {
          newModelHistoryWarnings.forEach((warning) => publishedModelHistoryWarnings.add(warning));
          await this.options.appendEvent(threadId, {
            id: this.options.ids.id('event'),
            threadId,
            turnId,
            type: 'model.verification',
            createdAt: this.options.clock.now().toISOString(),
            payload: {
              verification: {
                warnings: newModelHistoryWarnings,
              },
            },
          });
        }

        const sampled = await this.options.modelSampler.sample({
          captureProtocolUsage: true,
          onAssistantStarted: (messageId) => {
            activeAssistantMessageId = messageId;
          },
          signal,
          step: stepContext,
          thinkingOptions: activeThinkingOptions,
          threadId,
          turnId,
        });
        const {
          assistantMessage,
          assistantMessageId,
          memoryCitation: roundMemoryCitation,
          toolCalls,
        } = sampled;
        usage = addRuntimeUsage(usage, sampled.usage);
        contextTokenCalibration.record(contextModelIdentity(stepContext.modelRequest, stepContext.runtimeConfig),
          stepContext.messages, stepContext.tools, sampled.usage, stepContext.conversationMessages);
        const baseline = contextTokenCalibration.snapshot();
        if (baseline && sampled.usage?.inputTokens) await this.options.appendEvent(threadId, {
          id: this.options.ids.id('event'), threadId, turnId, type: 'thread.context_usage_calibrated',
          createdAt: this.options.clock.now().toISOString(), payload: { baseline },
        });
        const roundText = sampled.text;

        if (toolCalls.length) {
          throwIfAborted(signal);
          assertNewToolCallBatchInvariants(toolCalls);
          // Tool-only providers put the public introduction in the scoped call. Preserve the original model history for replay.
          const introduction = reviewDispatch && !roundText.trim() && stepContext.toolContext.advertisedToolNames?.includes('spawn_agent')
            ? reviewIntroduction(toolCalls) : undefined;
          if (introduction) {
            await this.options.publishAssistantItemDelta(threadId, turnId, assistantMessageId, introduction);
            await this.options.publishAssistantDelta(threadId, turnId, assistantMessageId, introduction);
          }
          // 先把 toolCalls 挂到 assistant 消息上，再执行工具，UI 才能把后续 toolRuns 归到正确气泡。
          await this.options.completeMessage(threadId, turnId, assistantMessageId, {
            content: introduction ?? roundText,
            phase: 'commentary',
            toolCalls,
            usage: sampled.usage,
            memoryCitation: roundMemoryCitation,
            providerMetadata: assistantMessage.providerMetadata,
          });
          activeAssistantMessageId = null;
          conversationMessages.push({
            ...assistantMessage,
            content: roundText,
            phase: 'commentary',
            memoryCitation: roundMemoryCitation,
            toolCalls,
            status: 'complete',
          });
          if (runningTask) {
            stepContext.toolContext.assertCurrentInput = () => runningTask.inputQueue.assertCurrentInput();
            stepContext.toolContext.steerSignal = runningTask.inputQueue.steerSignal;
          }
          const execution = await this.options.toolExecutor.runToolCalls(toolCalls, stepContext.toolContext, stepContext.toolRouter,
            stepContext.runtimeConfig, reviewDispatch);
          memorySavedByTool ||= execution.memorySavedByTool;
          conversationMessages.push(...execution.messages);
          if (reviewDispatch && review?.collaboration && execution.messages.some(message => message.toolName === 'spawn_agent' && message.status === 'complete')) {
            reviewDispatch = undefined;
            additionalContextMessages.push({
              id: 'desktop_review_verification', turnId, role: 'developer', promptSource: 'review',
              content: review.collaboration.verifierInstructions, visibility: 'model', status: 'complete', createdAt,
            });
            // After publishing the task card, wait for the first report, user input or completion.
            conversationMessages.push(...await collaboration.collectPendingChildren(threadId, turnId, signal));
          }
          continue;
        }

        const continueWithInput = async (mailbox: RuntimeMessage[], steers: RuntimeQueuedSteer[]) => {
          await this.options.completeMessage(threadId, turnId, assistantMessageId, { content: roundText, phase: 'commentary', usage: sampled.usage, memoryCitation: roundMemoryCitation, providerMetadata: assistantMessage.providerMetadata });
          activeAssistantMessageId = null;
          conversationMessages.push({
            ...assistantMessage,
            content: roundText,
            phase: 'commentary',
            memoryCitation: roundMemoryCitation,
            status: 'complete',
          });
          appendMailboxMessagesToConversation(mailbox);
          appendSteersToConversation(steers);
        };
        const pendingMailboxMessages = await this.options.turnInputs.drainMailboxMessages(threadId, turnId);
        const pendingSteers = await this.options.turnInputs.drainSteers(threadId, turnId);
        if (pendingMailboxMessages.length || pendingSteers.length) {
          await continueWithInput(pendingMailboxMessages, pendingSteers);
          continue;
        }

        if (sampled.missingToolCall) {
          // No call was dispatched for this step. Keep earlier results and allow one correction per turn.
          const text = runtimeText(responseLanguage);
          if (toolCorrectionAttempted || !stepContext.tools?.length || stepContext.toolChoice === 'none') {
            throw new Error(text(
              'The model indicated tool use but returned no complete tool call. No tool ran for this step.',
              '模型声明要调用工具，但没有返回完整调用。本步骤未执行任何工具。',
            ));
          }
          toolCorrection = {
            id: this.options.ids.id('msg'), turnId, role: 'developer', promptSource: 'runtime_context',
            visibility: 'model', status: 'complete', createdAt: this.options.clock.now().toISOString(),
            content: text(
              'Your previous response indicated tool use but contained no complete call. Nothing ran for that step. Send the missing structured call now if still needed and authorized. Do not repeat completed work.',
              '上一次回复声明要调用工具，但缺少完整调用，该步骤未执行。若仍需执行且已获授权，现在发出缺失的结构化调用。不要重复已完成的操作。',
            ),
          };
          await continueWithInput([], []);
          continue;
        }

        const pendingChildren = await collaboration.pendingChildren(threadId);
        if (pendingChildren.total > 0) {
          await continueWithInput([], []);
          // A child completion or newly queued input wakes this join; the next step drains input.
          conversationMessages.push(...await collaboration.collectPendingChildren(threadId, turnId, signal));
          continue;
        }

        const completionBlock = await this.options.goalCompletionBlockReason(threadId, turnId);
        const stopHookOutcome = completionBlock ? { shouldBlock: true, blockReason: completionBlock } : await this.options.hooks.runStopHooks({
          context: stepContext.toolContext,
          lastAssistantMessage: roundText,
          runtimeConfig,
          stopHookActive,
        });
        if (stopHookOutcome.shouldBlock && stopHookOutcome.blockReason) {
          await continueWithInput(this.options.hooks.stopContinuationMessages(stopHookOutcome.blockReason, turnId), []);
          stopHookActive = true;
          continue;
        }

        this.options.turnTasks.stopAcceptingSteers(threadId, turnId);
        // Close admission before the last drain. Input accepted during ledger/hook awaits
        // belongs to this turn and must not be stranded behind its final answer.
        const finalMailbox = await this.options.turnInputs.drainMailboxMessages(threadId, turnId);
        const finalSteers = await this.options.turnInputs.drainSteers(threadId, turnId);
        if (finalMailbox.length || finalSteers.length) {
          const task = this.options.turnTasks.taskFor(threadId, turnId);
          if (task) task.acceptingSteers = true;
          await continueWithInput(finalMailbox, finalSteers);
          continue;
        }
        settledContent = roundText;
        await this.options.turnFinalizer.finish({
          threadId,
          turnId,
          messageId: assistantMessageId,
          messageUsage: sampled.usage,
          usage,
          finalization: {
            explicitMemory: taskKind === 'goal' ? undefined : {
              alreadySaved: memorySavedByTool,
              projectId: thread.projectId,
              userContent: withSteers(options.threadMessageTurn ? '' : userMessage.content),
            },
            memoryCitation: roundMemoryCitation,
            providerMetadata: assistantMessage.providerMetadata,
            content: roundText,
            review: review && taskKind === 'review' ? {
              content: roundText,
              language: responseLanguage,
            } : undefined,
            taskKind,
          },
        });
        activeAssistantMessageId = null;
        const { providerId, model, maxOutputTokens } = stepContext.modelRequest;
        // Workspace tasks also use regular turns, but their synthetic modelInput has no chat composer.
        if (runtimeConfig?.features?.promptSuggestions === true && taskKind === 'regular'
          && options.modelInput === undefined && !options.unattended && !userMessage.promptSource && !userMessage.automationTask
          && (publishUserMessage || options.userMessage) && !signal.aborted && providerId && model !== 'local-runtime-smoke') {
          // Respect prompt rewrites without replaying model-only context, attachments or intermediate messages.
          this.options.promptSuggestions.start({
            threadId, turnId, providerId, model, maxOutputTokens,
            contextWindowTokens: stepContext.snapshot.contextWindow?.maxContextTokens,
            question: withSteers(turnStartHooks.prompt ?? userMessage.content), answer: roundText,
          });
        }
        stepContext.precomputeCompaction?.([...conversationMessages, {
          ...assistantMessage, content: roundText, phase: 'final_answer', status: 'complete',
          memoryCitation: roundMemoryCitation,
        }]);
        break;
      }
    } catch (error) {
      if (error instanceof HookStoppedTurnError) {
        settledContent = error.message;
        if (activeAssistantMessageId) {
          await this.options.completeMessage(threadId, turnId, activeAssistantMessageId, { phase: 'commentary' });
        }
        this.options.turnTasks.stopAcceptingSteers(threadId, turnId);
        await this.options.publishMessage(threadId, turnId, {
          id: this.options.ids.id('msg'),
          turnId,
          role: 'assistant',
          content: error.message,
          streamParts: [{ type: 'content', content: error.message }],
          createdAt: this.options.clock.now().toISOString(),
          status: 'complete',
          phase: 'final_answer',
        });
        await this.options.appendEvent(threadId, {
          id: this.options.ids.id('event'),
          threadId,
          turnId,
          type: 'turn.completed',
          createdAt: this.options.clock.now().toISOString(),
          payload: { taskKind },
        });
        return;
      }
      if (isAbortError(error)) {
        cleanupStatus = 'cancelled';
        settledContent = error instanceof Error ? error.message : 'Turn cancelled.';
        if (activeAssistantMessageId) {
          await this.options.completeMessage(threadId, turnId, activeAssistantMessageId, { phase: 'commentary' });
        }
        await this.options.turnTermination.publishCancelledOnce(
          threadId,
          turnId,
          taskKind,
          error instanceof Error ? error.message : 'Turn cancelled.',
          { marker: true, interruptedByRuntime: signal.reason instanceof RuntimeShutdownError },
        );
        return;
      }
      cleanupStatus = 'failed';
      settledContent = error instanceof Error ? error.message : String(error);
      if (activeAssistantMessageId) {
        await this.options.completeMessage(threadId, turnId, activeAssistantMessageId, { phase: 'commentary' });
        activeAssistantMessageId = null;
      }
      await this.options.appendEvent(threadId, {
        id: this.options.ids.id('event'),
        threadId,
        turnId,
        type: 'runtime.error',
        createdAt: this.options.clock.now().toISOString(),
        payload: {
          message: error instanceof Error ? error.message : String(error),
          code: 'turn_failed',
        },
      });
      throw error;
    } finally {
      try {
        // Hooks may end a turn before its normal join. No owned child outlives that boundary.
        await this.options.collaborationControl().cancelChildren(threadId, turnId);
        await this.dispatchTurnSettled(
          thread,
          turnId,
          cleanupStatus,
          settledContent,
          cleanupEnvironment?.cwd,
          runtimeConfig?.features,
          options.unattended,
        );
      } finally {
        try {
          await this.cleanupToolHostTurn({
            ...(options.unattended ? { unattended: true } : {}),
            ...(cleanupEnvironment ? { environment: cleanupEnvironment } : {}),
            threadId,
            projectId: thread.projectId,
            turnId,
          }, { status: cleanupStatus });
        } finally {
          // 轮次级审批只在当前轮次活动期间有效。
          this.options.toolExecutor.cleanupTurn(turnId);
          // The final answer is already published. Goal settlement must not miss late compaction usage.
          await settleCompactionUsage?.();
        }
      }
    }
  }

  private async dispatchTurnSettled(
    thread: RuntimeTurnExecutionInput['thread'],
    turnId: string,
    status: ToolTurnCleanupOutcome['status'],
    content?: string,
    cwd?: string,
    features?: Record<string, boolean>,
    unattended?: boolean,
  ): Promise<void> {
    if (!this.options.extensions) return;
    try {
      const outcome = await this.options.extensions.dispatch('turn.settled', {
        ...(unattended ? { unattended: true } : {}),
        threadId: thread.id,
        turnId,
        projectId: thread.projectId,
        cwd,
        ...(features ? { features } : {}),
        payload: { status, ...(content ? { content } : {}) },
      });
      if (!outcome.feedback) return;
      await this.options.appendEvent(thread.id, {
        id: this.options.ids.id('event'),
        threadId: thread.id,
        turnId,
        type: 'runtime.warning',
        createdAt: this.options.clock.now().toISOString(),
        payload: { message: outcome.feedback, code: 'extension_turn_settled' },
      });
    } catch (error) {
      await this.options.appendEvent(thread.id, {
        id: this.options.ids.id('event'),
        threadId: thread.id,
        turnId,
        type: 'runtime.warning',
        createdAt: this.options.clock.now().toISOString(),
        payload: {
          message: error instanceof Error ? error.message : String(error),
          code: 'extension_turn_settled_failed',
        },
      }).catch(() => undefined);
    }
  }

  private async recordFormInput(
    threadId: string,
    turnId: string,
    message: RuntimeMessage,
    userInputReply: NonNullable<RuntimeMessage['userInputReply']>,
  ): Promise<void> {
    await this.options.appendEvent(threadId, {
      id: this.options.ids.id('event'), threadId, turnId, type: 'message.updated',
      createdAt: this.options.clock.now().toISOString(),
      payload: { messageId: message.id, content: message.content, userInputReply },
    });
  }

  async cleanupToolHostTurn(context: ToolExecutionContext, outcome: ToolTurnCleanupOutcome): Promise<void> {
    const cleanupTurn = this.options.toolHost?.cleanupTurn;
    if (!cleanupTurn || !context.turnId) return;
    try {
      await cleanupTurn.call(this.options.toolHost, context, outcome);
    } catch (error) {
      await this.options.appendEvent(context.threadId, {
        id: this.options.ids.id('event'),
        threadId: context.threadId,
        turnId: context.turnId,
        type: 'runtime.warning',
        createdAt: this.options.clock.now().toISOString(),
        payload: {
          message: error instanceof Error ? error.message : String(error),
          code: 'tool_cleanup_failed',
        },
      }).catch(() => undefined);
    }
  }
}

function reviewIntroduction(toolCalls: RuntimeToolCall[]): string | undefined {
  const spawn = toolCalls.find(call => call.name === 'spawn_agent');
  if (!spawn || spawn.argumentsError) return undefined;
  const input = parseToolArguments(spawn.arguments);
  return input && typeof input === 'object' && 'prompt' in input && typeof input.prompt === 'string'
    ? input.prompt.trim() || undefined : undefined;
}
