import type {
  DeleteQueuedTurnInputResponse,
  QueueTurnInput,
  QueuedTurnInputResponse,
  ReorderQueuedTurnInputsInput,
  ReorderQueuedTurnInputsResponse,
  RegenerateMessageInput,
  RuntimeDynamicToolDefinition,
  RuntimeDataMigrationReadiness,
  PendingRuntimeEvent,
  RuntimeEvent,
  StoredThreadEvent,
  RuntimeThread,
  RuntimeQueuedTurnInput,
  RuntimeThreadGoal,
  RuntimeThreadGoalPatch,
  RuntimeTaskKind,
  SendTurnInput,
  SendTurnResponse,
  StartTurnResponse,
  SteerTurnInput,
  ThreadDeletionOptions,
} from '@setsuna-desktop/contracts';
import { isCoreRuntimeEvent } from '@setsuna-desktop/contracts';
import type { ApprovalReviewControl } from '@setsuna-desktop/feature-approval-review/contracts';
import { createNoopReviewControl, type ReviewTurnRequest, type WorkspaceTaskTurnRequest } from '@setsuna-desktop/feature-review/contracts';
import type { CollaborationControl, CollaborationRuntimeHost } from '@setsuna-desktop/feature-collaboration/contracts';
import type { GoalControl, GoalRuntimeHost } from '@setsuna-desktop/feature-goal/contracts';
import type { MemoryControl, MemoryRuntimeHost } from '@setsuna-desktop/feature-memory/contracts';
import {
  type ThreadTitleGenerationControl,
  type ThreadTitleGenerationRuntimeHost,
} from '@setsuna-desktop/feature-thread-title-generation/contracts';
import type { ThreadStore } from '../../ports/thread-store.js';
import { RuntimeCompactionTurnCoordinator } from '../context/runtime-compaction-turn-coordinator.js';
import { RuntimeContextCompactor } from '../context/runtime-context-compactor.js';
import { ContextCompactionCommitter } from '../context/context-compaction-commit.js';
import { RuntimeBackgroundCompaction } from '../context/runtime-background-compaction.js';
import { runtimeEnvironmentResolver } from '../context/runtime-environment-resolver.js';
import { RuntimeEventWriter } from '../lifecycle/runtime-event-writer.js';
import { RuntimeHookCoordinator } from '../lifecycle/runtime-hook-coordinator.js';
import { RuntimeQueuedTurnCoordinator } from '../lifecycle/runtime-queued-turn-coordinator.js';
import { RuntimeTurnFinalizer } from '../lifecycle/runtime-turn-finalizer.js';
import { RuntimeTurnInputCoordinator, type DeliverMailboxInput, type DeliverMailboxResponse } from '../lifecycle/runtime-turn-input-coordinator.js';
import { RuntimeTurnTerminationCoordinator } from '../lifecycle/runtime-turn-termination-coordinator.js';
import { RuntimeTurnTaskRegistry } from '../lifecycle/turn-task-registry.js';
import { RuntimeToolCallExecutor } from '../tools/runtime-tool-call-executor.js';
import { RuntimeUserShellRunner } from '../tools/runtime-user-shell-runner.js';
import type { AgentLoopOptions } from './agent-loop-options.js';
import { normalizeAttachments } from './runtime-attachment-input.js';
import { RuntimeAgentTurnRunner } from './runtime-agent-turn-runner.js';
import { RuntimeAgentFeatureControls } from './runtime-agent-feature-controls.js';
import { createRuntimeCollaborationHost } from './runtime-collaboration-host.js';
import { createRuntimeGoalHost } from './runtime-goal-host.js';
import { createRuntimeMemoryHost } from './runtime-memory-host.js';
import { RuntimeModelInputGuard } from './runtime-model-input-guard.js';
import { RuntimeModelSampler } from './runtime-model-sampler.js';
import { RuntimeModelStreamEventPublisher } from './runtime-model-stream-event-publisher.js';
import { RuntimePromptSuggestions } from './runtime-prompt-suggestions.js';
import { RuntimeSamplingContextBuilder } from './runtime-sampling-context-builder.js';
import { createRuntimeThreadTitleGenerationHost } from './runtime-thread-title-generation-host.js';
import { RuntimeShutdownError, ThreadBusyError, ThreadNotArchivedError, TurnCancelledError } from './runtime-turn-errors.js';
import { RuntimeTurnRunFactory, type RuntimeMailboxExecutionOptions, type RuntimeRegularTurnExecutionOptions } from './runtime-turn-run-factory.js';
import { ThreadMutationAdmissions } from './thread-mutation-admissions.js';

export type { AgentLoopOptions } from './agent-loop-options.js';
export type { DeliverMailboxInput, DeliverMailboxResponse } from '../lifecycle/runtime-turn-input-coordinator.js';
export class AgentLoop {
  private readonly turnTasks: RuntimeTurnTaskRegistry;
  private readonly eventWriter: RuntimeEventWriter;
  private readonly featureControls = new RuntimeAgentFeatureControls();
  private readonly modelStreamEvents: RuntimeModelStreamEventPublisher;
  private readonly inputGuard: RuntimeModelInputGuard;
  private readonly compactionTurns: RuntimeCompactionTurnCoordinator;
  private readonly hooks: RuntimeHookCoordinator;
  private readonly queuedTurns: RuntimeQueuedTurnCoordinator;
  private readonly samplingContexts: RuntimeSamplingContextBuilder;
  private readonly toolExecutor: RuntimeToolCallExecutor;
  private readonly turnFinalizer: RuntimeTurnFinalizer;
  private readonly turnInputs: RuntimeTurnInputCoordinator;
  private readonly turnRunner: RuntimeAgentTurnRunner;
  private readonly turnRuns: RuntimeTurnRunFactory;
  private readonly turnTermination: RuntimeTurnTerminationCoordinator;
  private readonly modelSampler: RuntimeModelSampler;
  private readonly promptSuggestions: RuntimePromptSuggestions;
  private readonly userShellRunner: RuntimeUserShellRunner;
  private readonly deletingThreads = new Set<string>();
  private readonly idleMutatingThreads = new Set<string>();
  private readonly threadMutationAdmissions = new ThreadMutationAdmissions();
  private shuttingDown = false;
  private dataMigrationPreparing = false;

  constructor(private readonly options: AgentLoopOptions) {
    this.turnTasks = new RuntimeTurnTaskRegistry(options.onTurnError);
    const environmentResolver = runtimeEnvironmentResolver(options.environmentResolver, options.toolHost);
    this.eventWriter = options.eventWriter ?? new RuntimeEventWriter(options.threadStore, options.eventBus);
    this.modelStreamEvents = new RuntimeModelStreamEventPublisher({
      clock: options.clock,
      ids: options.ids,
      memoryControl: () => this.featureControls.memory,
      appendEvent: (threadId, event) => this.appendAndPublishWithResult(threadId, event),
    });
    this.inputGuard = new RuntimeModelInputGuard(options.configStore);
    this.toolExecutor = new RuntimeToolCallExecutor({
      approvalGate: options.approvalGate,
      configStore: options.configStore,
      approvalReviewer: () => this.featureControls.approvalReviews.available
        ? this.featureControls.approvalReviews
        : undefined,
      appServerNotificationBus: options.appServerNotificationBus,
      clock: options.clock,
      ids: options.ids,
      imageStore: options.imageStore,
      memoryControl: () => this.featureControls.memory,
      policyAmendmentStore: options.policyAmendmentStore,
      persistentToolApprovalStore: options.persistentToolApprovalStore,
      extensions: options.extensionManager,
      toolHost: options.toolHost,
      toolResultStore: options.toolResultStore,
      toolProgramRuntime: options.toolProgramRuntime,
      collaborationControl: () => this.featureControls.collaboration,
      goalCoordinator: () => this.featureControls.goals,
      threadStore: options.threadStore,
      appendEvent: (threadId, event) => this.appendAndPublish(threadId, event),
      publishMessage: (threadId, turnId, message) => this.modelStreamEvents.publishMessage(threadId, turnId, message),
    });
    this.hooks = new RuntimeHookCoordinator({
      clock: options.clock,
      environmentResolver,
      ids: options.ids,
      toolExecutor: this.toolExecutor,
      extensions: options.extensionManager,
    });
    const contextCompactor = new RuntimeContextCompactor({
      clock: options.clock,
      debugTrace: options.debugTrace,
      ids: options.ids,
      modelClient: options.modelClient,
      windows: new ContextCompactionCommitter(options.threadStore, this.eventWriter),
      appendEvent: (threadId, event) => this.appendAndPublishWithResult(threadId, event),
      onCompacted: (threadId) => this.hooks.queueSessionStartSource(threadId, 'compact'),
      runCompactHooks: (input) => this.hooks.runCompactHooks(input),
    });
    this.samplingContexts = new RuntimeSamplingContextBuilder({
      interactiveAnswersAvailable: options.interactiveAnswersAvailable,
      approvalGate: options.approvalGate,
      attachmentStore: options.attachmentStore,
      clock: options.clock,
      configStore: options.configStore,
      contextCompactor,
      backgroundCompaction: new RuntimeBackgroundCompaction({ compactor: contextCompactor, configStore: options.configStore, eventBus: options.eventBus }),
      debugTrace: options.debugTrace,
      environmentResolver,
      ids: options.ids,
      goalControl: () => this.featureControls.goals,
      collaborationControl: () => this.featureControls.collaboration,
      mcpStore: options.mcpStore,
      memoryControl: () => this.featureControls.memory,
      projectInstructions: options.projectInstructions,
      projectWorkflow: options.projectWorkflow,
      skillRegistry: options.skillRegistry,
      pluginStore: options.pluginStore,
      threadStore: options.threadStore,
      toolExecutor: this.toolExecutor,
      toolHost: options.toolHost,
      toolResultStore: options.toolResultStore,
    });
    this.modelSampler = new RuntimeModelSampler({
      clock: options.clock,
      ids: options.ids,
      memoryControl: () => this.featureControls.memory,
      modelClient: options.modelClient,
      streamEvents: this.modelStreamEvents,
      toolExecutor: this.toolExecutor,
    });
    this.turnFinalizer = new RuntimeTurnFinalizer({
      clock: options.clock,
      ids: options.ids,
      memoryControl: () => this.featureControls.memory,
      streamEvents: this.modelStreamEvents,
      appendEvent: (threadId, event) => this.appendAndPublish(threadId, event),
    });
    this.turnTermination = new RuntimeTurnTerminationCoordinator({
      clock: options.clock,
      eventWriter: this.eventWriter,
      ids: options.ids,
      threadStore: options.threadStore,
      appendEvent: (threadId, event) => this.appendAndPublish(threadId, event),
    });
    this.compactionTurns = new RuntimeCompactionTurnCoordinator({
      clock: options.clock,
      configStore: options.configStore,
      samplingContexts: this.samplingContexts,
      ids: options.ids,
      threadStore: options.threadStore,
      turnTasks: this.turnTasks,
      turnTermination: this.turnTermination,
      observeRun: (threadId, turnId, done) =>
        this.queuedTurns.observeRun(threadId, turnId, 'compact', done),
      appendEvent: (threadId, event) => this.appendAndPublish(threadId, event),
    });
    this.turnInputs = new RuntimeTurnInputCoordinator({
      clock: options.clock,
      ids: options.ids,
      mutateThread: (threadId, operation) => this.withThreadMutation(threadId, operation),
      inputGuard: this.inputGuard,
      claimAttachments: (threadId, attachments) => options.attachmentStore?.claimForThread(threadId, attachments) ?? Promise.resolve(attachments),
      normalizeAttachments,
      threadStore: options.threadStore,
      turnTasks: this.turnTasks,
      appendEvent: (threadId, event) => this.appendAndPublish(threadId, event),
      createMailboxTriggeredRun: async (threadId, thread, turnId, content, execution, beforeRun) => {
        const run = await this.turnRuns.createMailboxTriggered(threadId, thread, turnId, content, execution, () => {
          this.assertThreadAcceptingWork(threadId);
          return beforeRun();
        });
        this.observeRun(threadId, run.turnId, 'regular', run.done);
        return run;
      },
      publishMessage: (threadId, turnId, message, publishOptions) =>
        this.modelStreamEvents.publishMessage(threadId, turnId, message, publishOptions),
    });
    this.promptSuggestions = new RuntimePromptSuggestions(options);
    this.turnRunner = new RuntimeAgentTurnRunner({
      promptSuggestions: this.promptSuggestions,
      goalCompletionBlockReason: (threadId, turnId) => this.featureControls.goals.completionBlockReason(threadId, turnId),
      clock: options.clock,
      collaborationControl: () => this.featureControls.collaboration,
      memoryControl: () => this.featureControls.memory,
      configStore: options.configStore,
      hooks: this.hooks,
      ids: options.ids,
      modelSampler: this.modelSampler,
      samplingContexts: this.samplingContexts,
      threadTitleGeneration: () => this.featureControls.threadTitles,
      toolExecutor: this.toolExecutor,
      toolHost: options.toolHost,
      turnFinalizer: this.turnFinalizer,
      turnInputs: this.turnInputs,
      turnTasks: this.turnTasks,
      turnTermination: this.turnTermination,
      extensions: options.extensionManager,
      appendEvent: (threadId, event) => this.appendAndPublish(threadId, event),
      completeMessage: (threadId, turnId, messageId, payload) => this.modelStreamEvents.completeMessage(threadId, turnId, messageId, payload),
      publishAssistantDelta: (threadId, turnId, messageId, text) => this.modelStreamEvents.publishAssistantDelta(threadId, turnId, messageId, text),
      publishAssistantItemDelta: (threadId, turnId, messageId, text) => this.modelStreamEvents.publishAssistantItemDelta(threadId, turnId, messageId, text),
      publishMessage: (threadId, turnId, message, publishOptions) =>
        this.modelStreamEvents.publishMessage(threadId, turnId, message, publishOptions),
    });
    this.turnRuns = new RuntimeTurnRunFactory({
      clock: options.clock,
      configStore: options.configStore,
      eventWriter: this.eventWriter,
      ids: options.ids,
      inputGuard: this.inputGuard,
      reviewControl: options.reviewControl ?? createNoopReviewControl(),
      claimAttachments: (threadId, attachments) => options.attachmentStore?.claimForThread(threadId, attachments) ?? Promise.resolve(attachments),
      threadStore: options.threadStore,
      turnTasks: this.turnTasks,
      normalizeAttachments,
      publishStoredEventsSince: (threadId, sinceSeq) => this.publishStoredEventsSince(threadId, sinceSeq),
      runTurn: (input) => this.turnRunner.run(input),
    });
    this.queuedTurns = new RuntimeQueuedTurnCoordinator({
      editor: options.queuedInputEditor,
      clock: options.clock,
      ids: options.ids,
      inputGuard: this.inputGuard,
      threadStore: options.threadStore,
      turnTasks: this.turnTasks,
      appendEvent: (threadId, event) => this.appendAndPublish(threadId, event),
      claimAttachments: (threadId, attachments) =>
        options.attachmentStore?.claimForThread(threadId, attachments) ?? Promise.resolve(attachments),
      normalizeAttachments,
      validateGoalInput: (threadId, objective) =>
        this.featureControls.goals.validateQueuedGoal(threadId, objective),
      startRegularTurn: (threadId, input, queuedInputId) =>
        this.withThreadMutation(
          threadId,
          () => this.turnRuns.createRegular(threadId, input, { queuedInputId }),
        ),
      startGoalTurn: (threadId, input) =>
        this.withThreadMutation(
          threadId,
          () => this.featureControls.goals.startQueuedGoal(threadId, input),
        ),
      steerQueuedInput: (threadId, activeTurnId, input) =>
        this.turnInputs.steerQueuedInput(threadId, activeTurnId, input),
      // 队列协调器已经观察自己的 run；这里只接入目标计量与续轮调度。
      onRunCreated: (threadId, turnId, taskKind, done) =>
        this.featureControls.goals.observeRun(threadId, turnId, taskKind, done),
    });
    this.userShellRunner = new RuntimeUserShellRunner({
      clock: options.clock,
      environmentResolver,
      ids: options.ids,
      toolHost: options.toolHost,
      appendEvent: (threadId, event) => this.appendAndPublish(threadId, event),
      cleanupTurn: (context, outcome) => this.turnRunner.cleanupToolHostTurn(context, outcome),
      completeMessage: (threadId, turnId, messageId) => this.modelStreamEvents.completeMessage(
        threadId,
        turnId,
        messageId,
        { phase: 'commentary' },
      ),
      publishTurnCancelledOnce: (threadId, turnId, taskKind, reason, publishOptions) =>
        this.turnTermination.publishCancelledOnce(threadId, turnId, taskKind, reason, publishOptions),
    });
  }

  flushEvents(): Promise<void> {
    return this.eventWriter.flushAll();
  }

  /**
   * Atomically closes turn/mutation admission when the runtime is already quiescent.
   * Cancelled tasks remain registered until their terminal writes finish, so they block too.
   */
  prepareDataMigration(additionalPendingMutations = 0): RuntimeDataMigrationReadiness {
    this.samplingContexts.cancelBackgroundCompactions();
    this.promptSuggestions.cancelAll();
    const registeredTasks = this.turnTasks.registeredTaskCount();
    const pendingMutations = Math.max(0, additionalPendingMutations)
      + this.threadMutationAdmissions.count()
      + this.promptSuggestions.pendingCount()
      + this.samplingContexts.pendingCompactions()
      + this.featureControls.memory.pendingBackgroundTaskCount();
    const ready = !this.shuttingDown
      && !this.dataMigrationPreparing
      && registeredTasks === 0
      && pendingMutations === 0;
    if (ready) this.dataMigrationPreparing = true;
    return { ready, registeredTasks, pendingMutations };
  }

  cancelDataMigrationPreparation(): void {
    if (!this.shuttingDown) this.dataMigrationPreparing = false;
  }

  async shutdown(reason = 'Desktop runtime is shutting down.', timeoutMs = 5_000): Promise<boolean> {
    this.shuttingDown = true;
    this.featureControls.collaboration.shutdown();
    this.featureControls.goals.shutdown();
    this.queuedTurns.shutdown();
    const error = new RuntimeShutdownError(reason);
    const tasks = this.turnTasks.cancelAll(error);
    this.options.approvalGate?.rejectPending?.(error);
    this.toolExecutor.shutdown(error);
    const memoryDrained = this.featureControls.memory.shutdown(timeoutMs);
    const compactionDrained = this.samplingContexts.shutdown(timeoutMs);
    const suggestionsDrained = this.promptSuggestions.shutdown(timeoutMs);
    await Promise.allSettled(tasks.map((task) =>
      this.turnTermination.publishCancelledOnce(task.threadId, task.turnId, task.taskKind, reason, { marker: true, interruptedByRuntime: true }),
    ));
    const drained = await this.turnTasks.drain(timeoutMs);
    // Drain Goal observers before flushing so accounting cannot arrive after shutdown.
    if (drained) await this.featureControls.goals.waitForSettlements();
    const backgroundDrained = (await Promise.all([memoryDrained, compactionDrained, suggestionsDrained])).every(Boolean);
    await this.eventWriter.flushAll();
    return drained && backgroundDrained;
  }

  /** Delegates idle-thread extraction to the Memory Feature. */
  async runMemoryStartupExtraction(): Promise<{ claimed: number; extracted: number }> {
    return this.featureControls.memory.runStartupExtraction();
  }

  /** Busy threads persist input in the queue; admitted turns execute asynchronously. */
  async startTurn(threadId: string, input: SendTurnInput, execution: Omit<RuntimeRegularTurnExecutionOptions, 'queuedInputId'> = {}): Promise<StartTurnResponse> {
    // Only trusted runtime callers can supply execution policy; it is never parsed from HTTP input.
    if (execution.unattended) return this.startPreparedTurn(threadId, 'regular', () => this.turnRuns.createRegular(threadId, input, execution));
    return this.withThreadMutation(threadId, async () => {
      const active = this.turnTasks.activeForThread(threadId);
      const hasQueuedInput = await this.queuedTurns.hasPending(threadId);
      if (active || hasQueuedInput) {
        // 防御 renderer/SSE 短暂不同步：即使客户端误走普通发送入口，也必须进入
        // 跨轮次队列。线程因错误暂停时也先恢复旧项，避免新输入越过 FIFO。
        // Keep the submitted turn intact when a concurrent sender won the active slot.
        return this.queuedTurns.enqueue(threadId, { ...input, kind: 'message' });
      }
      const run = await this.turnRuns.createRegular(threadId, input);
      this.observeRun(threadId, run.turnId, 'regular', run.done);
      void run.done.catch(() => undefined);
      return { accepted: true, turnId: run.turnId };
    });
  }

  /**
   * 启动子代理 turn：调用者是父线程的协作协调器，不是用户，因此走独立入口
   * （taskKind subagent + collaboration prompt source），不能复用普通 startTurn。
   */
  async startSubagentTurn(
    threadId: string,
    input: Parameters<CollaborationRuntimeHost['startTurn']>[1],
    execution: { unattended?: boolean } = {},
  ): Promise<StartTurnResponse> {
    return this.startPreparedTurn(threadId, 'subagent', () => this.turnRuns.createSubagent(threadId, input, execution));
  }

  /**
   * 从某条用户消息重新生成回答，会先截断该消息之后的历史。
   *
   * @param threadId 目标线程 ID。
   * @param messageId 要作为重新生成起点的用户消息 ID。
   * @param input 可选的新内容、skill 选择和思考参数。
   */
  async regenerateFromMessage(threadId: string, messageId: string, input: RegenerateMessageInput = {}): Promise<SendTurnResponse> {
    return this.withThreadMutation(threadId, async () => {
      const run = await this.turnRuns.createRegenerate(threadId, messageId, input);
      this.observeRun(threadId, run.turnId, run.taskKind, run.done);
      void run.done.catch(() => undefined);
      return { accepted: true, turnId: run.turnId };
    });
  }

  /**
   * 同步执行一轮对话，主要给测试或命令式调用等待完整结果使用。
   *
   * @param threadId 目标线程 ID。
   * @param input 用户输入、附件和 skill 选择。
   */
  async sendTurn(threadId: string, input: SendTurnInput): Promise<void> {
    const run = await this.withThreadMutation(threadId, async () => {
      const prepared = await this.turnRuns.createRegular(threadId, input);
      this.observeRun(threadId, prepared.turnId, 'regular', prepared.done);
      return prepared;
    });
    await run.done;
    // 传统命令式调用方会在 sendTurn 中等待被动记忆处理完成。
    // HTTP 和界面调用方使用 startTurn，并在 turn.completed 持久化后立即返回。
    await this.featureControls.memory.waitForPassiveMemoriesForTurn(threadId, run.turnId);
  }

  /**
   * 清空线程上下文，并把下一轮 SessionStart 标记为 clear source。
   *
   * @param threadId 需要清空上下文的线程 ID。
   */
  async clearThreadContext(threadId: string): Promise<RuntimeThread> {
    return this.withThreadMutation(threadId, async () => {
      await this.eventWriter.flushThread(threadId);
      const beforeSeq = (await this.options.threadStore.getThread(threadId))?.lastSeq ?? 0;
      const thread = await this.options.threadStore.clearThreadMessages(threadId);
      this.hooks.queueSessionStartSource(threadId, 'clear');
      await this.publishStoredEventsSince(threadId, beforeSeq);
      return thread;
    });
  }

  /** Starts a writable Feature task through the ordinary turn lifecycle and approval policy. */
  async startWorkspaceTaskTurn(threadId: string, input: WorkspaceTaskTurnRequest): Promise<SendTurnResponse> {
    return this.startPreparedTurn(threadId, 'regular', () => this.turnRuns.createWorkspaceTask(threadId, input));
  }

  private startPreparedTurn(threadId: string, kind: 'regular' | 'review' | 'subagent', prepare: () => Promise<{ turnId: string; done: Promise<void> }>): Promise<SendTurnResponse> {
    return this.withThreadMutation(threadId, async () => {
      const run = await prepare();
      this.observeRun(threadId, run.turnId, kind, run.done);
      void run.done.catch(() => undefined);
      return { accepted: true, turnId: run.turnId };
    });
  }

  /** Starts a Review Feature request after its target and policy have been resolved. */
  async startReviewTurn(threadId: string, input: ReviewTurnRequest): Promise<SendTurnResponse> {
    return this.startPreparedTurn(threadId, 'review', () => this.turnRuns.createReview(threadId, input));
  }

  /**
   * 取消指定 turn，返回 false 表示该 turn 已不存在或已经结束。
   *
   * @param threadId 目标线程 ID。
   * @param turnId 要取消的 turn ID。
   */
  async cancelTurn(threadId: string, turnId: string): Promise<boolean> {
    const task = this.turnTasks.taskFor(threadId, turnId);
    // 中止前先暂停，防止任务的 finally 或空闲观察器竞态进入下一个目标轮次。
    if (task?.taskKind === 'goal') await this.featureControls.goals.pauseForCancellation(threadId);
    const cancelled = this.turnTasks.cancel(threadId, turnId, new TurnCancelledError());
    if (!cancelled) return false;
    // 取消是最高优先级交互：先落终态事件释放 UI，不等待 provider/tool 主动响应 AbortSignal。
    try {
      await this.turnTermination.publishCancelledOnce(threadId, turnId, task?.taskKind ?? 'regular', 'Turn cancelled.', { marker: true });
    } finally {
      await this.featureControls.collaboration.cancelChildren(threadId, turnId);
    }
    return true;
  }

  /**
   * Prevents new turns, drains even an already-aborted registered task, then runs the destructive
   * thread operation. The operation is never reached while task or cancellation writes can arrive.
   */
  async withThreadDeletionBarrier<T>(
    threadId: string, operation: () => Promise<T>, options: ThreadDeletionOptions = {},
  ): Promise<T> {
    if (this.idleMutatingThreads.has(threadId)) throw new ThreadBusyError(threadId);
    if (this.deletingThreads.has(threadId)) throw new Error(`thread ${threadId} is already being deleted`);
    const { onlyIfArchived, onlyIfIdle } = options;
    // An archive-only deletion must exclude restores already admitted by the mutation gate.
    if (((onlyIfIdle || onlyIfArchived) && this.threadMutationAdmissions.hasPending(threadId))
      || (onlyIfIdle && this.turnTasks.registeredForThread(threadId))) {
      throw new ThreadBusyError(threadId);
    }
    this.turnTasks.blockThread(threadId);
    this.deletingThreads.add(threadId);
    try {
      if (onlyIfArchived) {
        const thread = await this.options.threadStore.getThreadPage(threadId, { limit: 1 });
        if (!thread?.archived) throw new ThreadNotArchivedError();
      }
      this.featureControls.goals.beginThreadDeletion(threadId);
      let deleted = false;
      try {
        // Drain tasks first so an admitted synchronous caller waiting on task.done can observe abort.
        // Then wait all older mutations (attachment claims, regeneration, shell, compact, goal and
        // context writes) before the final task check and destructive commit.
        await this.cancelThreadTurnsAndWait(threadId);
        await this.threadMutationAdmissions.waitForThread(threadId);
        await this.cancelThreadTurnsAndWait(threadId);
        // A concurrent user cancel can hide the task from activeTurnId before its terminal writes settle.
        await this.turnTermination.waitForThread(threadId);
        await this.featureControls.goals.waitForThreadDeletionPause(threadId);
        await this.eventWriter.flushThread(threadId);
        const result = await operation();
        deleted = true;
        return result;
      } finally {
        this.featureControls.goals.finishThreadDeletion(threadId, deleted);
        if (deleted) this.options.toolProgramRuntime?.releaseThread?.(threadId);
      }
    } finally {
      this.turnTasks.unblockThread(threadId);
      this.deletingThreads.delete(threadId);
    }
  }

  getPromptSuggestion(threadId: string, turnId: string): Promise<string | null> {
    return this.promptSuggestions.read(threadId, turnId);
  }

  /** 查询线程当前运行中的 turnId，供 renderer 恢复 active 状态。 */
  activeTurnId(threadId: string): string | null {
    return this.turnTasks.activeForThread(threadId)?.turnId ?? null;
  }
  bindApprovalReviewControl(control: ApprovalReviewControl): () => void {
    return this.featureControls.bindApprovalReview(control);
  }

  /** Binds the optional Goal Feature after runtime composition has activated it. */
  bindGoalControl(control: GoalControl): () => void {
    return this.featureControls.bindGoal(control);
  }
  /** Binds the optional Collaboration Feature after runtime composition activates it. */
  bindCollaborationControl(control: CollaborationControl): () => void {
    return this.featureControls.bindCollaboration(control);
  }
  /** Binds the optional Memory Feature after runtime composition activates it. */
  bindMemoryControl(control: MemoryControl): () => void {
    return this.featureControls.bindMemory(control);
  }
  /** Binds optional automatic title generation after runtime Feature activation. */
  bindThreadTitleGenerationControl(control: ThreadTitleGenerationControl): () => void {
    return this.featureControls.bindThreadTitles(control);
  }
  memoryControl(): MemoryControl {
    return this.featureControls.memory;
  }
  /** Narrow host surface supplied to Memory by the runtime composition root. */
  memoryRuntimeHost(): MemoryRuntimeHost {
    if (!this.options.memoryStore) throw new Error('Memory persistence is unavailable.');
    return createRuntimeMemoryHost({
      clock: this.options.clock,
      configStore: this.options.configStore,
      eventWriter: this.eventWriter,
      ids: this.options.ids,
      modelClient: this.options.modelClient,
      store: this.options.memoryStore,
      threadStore: this.options.threadStore,
    });
  }
  /** Narrow host surface supplied to the Collaboration Feature by the composition root. */
  collaborationRuntimeHost(): CollaborationRuntimeHost {
    return createRuntimeCollaborationHost({
      configStore: this.options.configStore,
      attachmentStore: this.options.attachmentStore,
      clock: this.options.clock,
      ids: this.options.ids,
      threadStore: this.options.threadStore,
      eventWriter: this.eventWriter,
      turnTasks: this.turnTasks,
      turns: this,
    });
  }

  collaborationAuthorizationContext(threadId: string, turnId: string): Promise<RuntimeThread | null> {
    return this.featureControls.collaboration.authorizationContext(threadId, turnId);
  }

  /** Narrow host surface supplied to the Goal Feature by the runtime composition root. */
  goalRuntimeHost(): GoalRuntimeHost {
    return createRuntimeGoalHost({
      modelClient: this.options.modelClient,
      clock: this.options.clock,
      ids: this.options.ids,
      threadStore: this.options.threadStore,
      eventWriter: this.eventWriter,
      queuedTurns: this.queuedTurns,
      turnRuns: this.turnRuns,
      turnTasks: this.turnTasks,
      turnTermination: this.turnTermination,
      cancelTurn: (threadId, turnId) => this.cancelTurn(threadId, turnId),
      mutateThread: (threadId, operation) => this.withThreadMutation(threadId, operation),
    });
  }

  /** Narrow host surface supplied to the automatic title generation Feature. */
  threadTitleGenerationRuntimeHost(): ThreadTitleGenerationRuntimeHost {
    return createRuntimeThreadTitleGenerationHost({
      clock: this.options.clock,
      configStore: this.options.configStore,
      eventWriter: this.eventWriter,
      ids: this.options.ids,
      modelClient: this.options.modelClient,
      threadStore: this.options.threadStore,
      appendEvent: (threadId, event) => this.appendAndPublish(threadId, event),
    });
  }

  getThreadGoal(threadId: string): Promise<RuntimeThreadGoal | null> {
    return this.featureControls.goals.getGoal(threadId);
  }

  setThreadGoal(threadId: string, patch: RuntimeThreadGoalPatch): Promise<RuntimeThreadGoal> {
    return this.withThreadMutation(threadId, () => this.featureControls.goals.setGoal(threadId, patch));
  }

  clearThreadGoal(threadId: string): Promise<void> {
    return this.withThreadMutation(threadId, () => this.featureControls.goals.clearGoal(threadId));
  }

  resumeThreadGoal(threadId: string): Promise<void> {
    return this.withThreadMutation(threadId, () => this.featureControls.goals.resumeGoal(threadId));
  }

  reconcileRestoredGoals(): Promise<void> {
    return this.featureControls.goals.reconcileRestoredGoals();
  }

  registerAppServerDynamicTools(threadId: string, tools: RuntimeDynamicToolDefinition[], connectionId: string): void {
    this.assertThreadAcceptingWork(threadId);
    this.toolExecutor.registerDynamicTools(threadId, tools, connectionId);
  }

  clearAppServerDynamicTools(threadId: string): void {
    this.toolExecutor.clearDynamicTools(threadId);
  }

  answerAppServerDynamicToolResponse(id: string | number | null | undefined, response: { result?: unknown; error?: unknown }): boolean {
    return this.toolExecutor.answerDynamicToolResponse(id, response);
  }

  /**
   * 向正在运行的普通对话 turn 追加用户输入，不创建新的 turn。
   *
   * @param threadId 目标线程 ID。
   * @param input 用户补充输入；expectedTurnId 用来防止补充写入过期 turn。
   */
  async steerTurn(threadId: string, input: SteerTurnInput): Promise<SendTurnResponse> {
    return this.withThreadMutation(threadId, () => this.turnInputs.steer(threadId, input));
  }

  /** 将用户输入持久化到线程级发送队列；线程空闲时会立即启动该项。 */
  async queueTurnInput(
    threadId: string,
    input: QueueTurnInput,
  ): Promise<QueuedTurnInputResponse> {
    return this.withThreadMutation(threadId, () => this.queuedTurns.enqueue(threadId, input));
  }

  async reorderQueuedTurnInputs(
    threadId: string,
    input: ReorderQueuedTurnInputsInput,
  ): Promise<ReorderQueuedTurnInputsResponse> {
    return this.withThreadMutation(threadId, async () => ({
      reordered: await this.queuedTurns.reorder(threadId, input.inputIds),
    }));
  }

  async retrieveQueuedTurnInput(
    threadId: string,
    inputId: string,
  ): Promise<RuntimeQueuedTurnInput> {
    return this.withThreadMutation(
      threadId,
      () => this.queuedTurns.retrieve(threadId, inputId),
    );
  }

  async deleteQueuedTurnInput(
    threadId: string,
    inputId: string,
  ): Promise<DeleteQueuedTurnInputResponse> {
    return this.withThreadMutation(threadId, async () => ({
      deleted: await this.queuedTurns.delete(threadId, inputId),
    }));
  }

  commitFormReply(threadId: string, commit: () => Promise<string | undefined>): Promise<void> {
    return this.withThreadMutation(threadId, () => this.queuedTurns.commitFormReply(threadId, commit));
  }

  async sendQueuedTurnInputNow(threadId: string, inputId: string): Promise<QueuedTurnInputResponse> {
    return this.withThreadMutation(threadId, () => this.queuedTurns.sendNow(threadId, inputId));
  }

  /**
   * 向当前 active turn 投递来自子 agent/协作方的 mailbox 消息。
   *
   * @param threadId 目标线程 ID。
   * @param input mailbox 内容和可选来源。
   */
  async deliverMailboxInput(threadId: string, input: DeliverMailboxInput, execution: { unattended?: boolean } = {}): Promise<DeliverMailboxResponse> {
    return this.withThreadMutation(threadId, () => this.turnInputs.deliverMailbox(threadId, input, execution));
  }

  /** Reports get their own turn, never the active turn's unrelated recipient. Receipts survive retries. */
  async deliverIdleMailboxInput(threadId: string, input: DeliverMailboxInput, execution: RuntimeMailboxExecutionOptions = {}): Promise<DeliverMailboxResponse | null> {
    return this.withThreadMutation(threadId, async () => {
      const receipt = (await this.options.threadStore.listEvents(threadId)).find((event) =>
        event.type === 'mailbox.delivered' && event.payload.id === input.id);
      if (receipt) return { accepted: true, turnId: receipt.turnId ?? null };
      if (this.turnTasks.activeForThread(threadId)) return null;
      return this.turnInputs.deliverMailbox(threadId, input, execution);
    });
  }

  async runUserShellCommand(threadId: string, command: string, activeTurnId: string | null = null): Promise<void> {
    return this.withThreadMutation(
      threadId,
      () => this.runAdmittedUserShellCommand(threadId, command, activeTurnId),
    );
  }

  private async runAdmittedUserShellCommand(threadId: string, command: string, activeTurnId: string | null): Promise<void> {
    const text = command.trim();
    if (!text) throw new Error('command must not be empty');
    const thread = await this.options.threadStore.getThread(threadId);
    if (!thread) throw new Error(`Thread not found: ${threadId}`);

    if (activeTurnId) {
      const active = this.turnTasks.activeForThread(threadId);
      await this.userShellRunner.execute({
        activeTurnId,
        command: text,
        signal: active?.turnId === activeTurnId ? active.controller.signal : undefined,
        standaloneTurn: false,
        thread,
        threadId,
        turnId: activeTurnId,
      });
      return;
    }

    const turnId = this.options.ids.id('turn_shell');
    const run = this.turnTasks.run({
      acceptingSteers: false,
      taskKind: 'user_shell',
      threadId,
      turnId,
    }, (task) => this.userShellRunner.execute({
      command: text,
      signal: task.controller.signal,
      standaloneTurn: true,
      thread,
      threadId,
      turnId,
    }));
    this.queuedTurns.observeRun(threadId, turnId, 'user_shell', run.done);
    await run.done;
  }

  /**
   * 手动压缩线程上下文，并把压缩生命周期写入线程事件流。
   *
   * @param threadId 需要压缩上下文的线程 ID。
   * @param force 是否忽略 token 阈值强制压缩。
   */
  compactThreadContext(threadId: string, force = true): Promise<RuntimeThread> {
    return this.withThreadMutation(threadId, () => this.compactionTurns.compact(threadId, force));
  }
  /**
   * 追加事件到线程存储后广播给订阅者。
   *
   * @param threadId 目标线程 ID。
   * @param event 未分配 seq 前的 runtime event。
   */
  private async appendAndPublish(threadId: string, event: Parameters<ThreadStore['appendEvent']>[1]): Promise<void> {
    // 先落盘再发布，订阅端按 seq 重放时才能得到和存储一致的事件顺序。
    await this.appendAndPublishWithResult(threadId, event);
  }

  private appendAndPublishWithResult(
    threadId: string,
    event: PendingRuntimeEvent,
  ): Promise<RuntimeEvent | null>;
  private appendAndPublishWithResult(
    threadId: string,
    event: Parameters<ThreadStore['appendEvent']>[1],
  ): Promise<StoredThreadEvent | null>;
  private appendAndPublishWithResult(
    threadId: string,
    event: Parameters<ThreadStore['appendEvent']>[1],
  ): Promise<StoredThreadEvent | null> {
    const saved = this.eventWriter.append(threadId, event);
    // Collaboration owns child lifecycle projection; Core only forwards persisted Core events.
    void saved.then((savedEvent) => {
      if (savedEvent && isCoreRuntimeEvent(savedEvent)) {
        return this.featureControls.collaboration.observeCoreEvent(savedEvent);
      }
      return undefined;
    }).catch(() => undefined);
    return saved;
  }

  private assertAcceptingWork(): void {
    if (this.shuttingDown || this.dataMigrationPreparing) {
      throw new Error('Desktop runtime is preparing to stop and cannot accept new work.');
    }
  }

  private observeRun(
    threadId: string,
    turnId: string,
    taskKind: RuntimeTaskKind,
    done: Promise<void>,
  ): void {
    this.featureControls.goals.observeRun(threadId, turnId, taskKind, done);
    this.queuedTurns.observeRun(threadId, turnId, taskKind, done);
  }

  private assertThreadAcceptingWork(threadId: string): void {
    this.assertAcceptingWork();
    if (this.idleMutatingThreads.has(threadId)) throw new ThreadBusyError(threadId);
    if (this.deletingThreads.has(threadId)) {
      throw new Error(`thread ${threadId} is being deleted and cannot accept new work`);
    }
  }

  /** Runs a per-thread mutation under the same admission boundary used by destructive deletion. */
  async withThreadMutation<T>(threadId: string, operation: () => Promise<T>): Promise<T> {
    this.assertThreadAcceptingWork(threadId);
    return this.threadMutationAdmissions.run(
      threadId,
      () => this.turnRuns.persistInferredThreadModelBinding(threadId),
      operation,
    );
  }

  /** Claims idle transcripts together without cancelling a user's turn or allowing a new one to race a history import. */
  async withIdleThreadMutation(threadIds: readonly string[], operation: () => Promise<void>): Promise<boolean> {
    this.assertAcceptingWork();
    return this.threadMutationAdmissions.runIdle(threadIds, {
      available: (id) => !this.deletingThreads.has(id) && !this.idleMutatingThreads.has(id) && !this.turnTasks.registeredForThread(id),
      enter: (id) => { this.turnTasks.blockThread(id); this.idleMutatingThreads.add(id); },
      leave: (id) => { this.idleMutatingThreads.delete(id); this.turnTasks.unblockThread(id); },
      prepare: async (id) => { await this.cancelBackgroundWork(id); await this.eventWriter.flushThread(id); },
    }, operation);
  }

  private async cancelBackgroundWork(threadId: string): Promise<void> {
    await Promise.all([this.samplingContexts.cancelBackgroundCompaction(threadId), this.promptSuggestions.cancel(threadId)]);
  }

  /** History rewrites must wait for terminal writes, including tasks already hidden by cancellation. */
  async cancelThreadTurnsAndWait(threadId: string): Promise<void> {
    await this.cancelBackgroundWork(threadId);
    for (;;) {
      const task = this.turnTasks.registeredForThread(threadId);
      if (!task) break;
      if (!task.controller.signal.aborted) await this.cancelTurn(threadId, task.turnId);
      if (!task.done) throw new Error(`thread ${threadId} has a registered turn without a completion promise`);
      await task.done.catch(() => undefined);
    }
    await this.turnTermination.waitForThread(threadId);
    await this.eventWriter.flushThread(threadId);
  }

  /**
   * 重新广播指定 seq 之后的已存储事件，用于重生成后同步 renderer。
   *
   * @param threadId 目标线程 ID。
   * @param sinceSeq 只发布大于该 seq 的事件。
   */
  private async publishStoredEventsSince(threadId: string, sinceSeq: number): Promise<void> {
    const events = await this.options.threadStore.listEvents(threadId, sinceSeq);
    for (const event of events) this.options.eventBus.publish(event);
  }
}
