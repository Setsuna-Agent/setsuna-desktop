import { RuntimeBackgroundTaskQueue } from '../lifecycle/runtime-background-task-queue.js';
import type { AgentLoopOptions } from './agent-loop-options.js';
import { generatePromptSuggestion, type PromptSuggestionInput } from './prompt-suggestion.js';
import { configuredTaskModel } from './runtime-task-model.js';

type SuggestionJob = {
  turnId: string;
  controller: AbortController;
  result: Promise<string | null>;
};

const MAX_RETAINED = 32;
const REQUEST_TIMEOUT_MS = 15_000;

/** Only a successful foreground answer starts work. A read (including a second window) never samples. */
export class RuntimePromptSuggestions {
  private readonly queue = new RuntimeBackgroundTaskQueue('Prompt suggestion');
  private readonly jobs = new Map<string, SuggestionJob>();
  private readonly unsubscribe: Array<() => void> = [];
  private running?: { threadId: string; result: Promise<string | null> };

  constructor(private readonly options: Pick<AgentLoopOptions, 'clock' | 'configStore' | 'eventBus' | 'modelClient' | 'threadStore'>) {
    const unsubscribeConfig = options.configStore?.subscribe?.(() => this.cancelAll());
    if (unsubscribeConfig) this.unsubscribe.push(unsubscribeConfig);
    this.unsubscribe.push(options.eventBus.subscribeAll((event) => {
      if (!this.jobs.has(event.threadId)) return;
      if (event.type === 'turn.started' || event.type === 'turn.input_queued' || event.type === 'turn.cancelled'
        || event.type === 'thread.context_cleared' || event.type === 'thread.deleted'
        || event.type === 'messages.deleted' || event.type === 'messages.truncated' || event.type === 'message.updated'
        || (event.type === 'thread.updated' && (event.payload.archived || event.payload.modelBinding))) {
        this.cancel(event.threadId);
      }
    }));
  }

  start(input: PromptSuggestionInput): void {
    const { threadId, turnId } = input;
    if (!input.question.trim() || this.jobs.get(threadId)?.turnId === turnId || this.queue.pendingTaskCount() >= MAX_RETAINED) return;
    this.cancel(threadId);
    if (this.jobs.size >= MAX_RETAINED) this.cancel(this.jobs.keys().next().value!);
    const controller = new AbortController();
    const deadline = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const result = this.queue.enqueue(async (shutdown) => {
      const signal = AbortSignal.any([controller.signal, deadline, shutdown]);
      signal.throwIfAborted();
      this.running = { threadId, result };
      try {
        // The user may already have queued a real follow-up or disabled the experiment while the answer streamed.
        const [config, activity] = await Promise.all([
          this.options.configStore?.getConfig(),
          this.options.threadStore.getTurnActivity(threadId, turnId),
        ]);
        if (signal.aborted || config?.features?.promptSuggestions !== true || activity?.queuedInputCount !== 0) return null;
        const selected = configuredTaskModel(config, 'promptSuggestions');
        const request = selected ? { ...input, ...selected } : input;
        return await generatePromptSuggestion(this.options.modelClient, request, this.options.clock.now(), signal);
      } finally {
        this.running = undefined;
      }
    }).catch(() => null);
    this.jobs.set(threadId, { turnId, controller, result });
  }

  async read(threadId: string, turnId: string): Promise<string | null> {
    const job = this.jobs.get(threadId);
    if (job?.turnId !== turnId) return null;
    const suggestion = await job.result;
    return job.controller.signal.aborted ? null : suggestion;
  }

  /** History mutations must also drain usage writes from a request already cancelled by a newer turn. */
  cancel(threadId: string) {
    this.jobs.get(threadId)?.controller.abort();
    this.jobs.delete(threadId);
    return this.running?.threadId === threadId ? this.running.result : undefined;
  }

  cancelAll(): void {
    for (const threadId of this.jobs.keys()) this.cancel(threadId);
  }

  pendingCount(): number { return this.queue.pendingTaskCount(); }

  shutdown(timeoutMs: number): Promise<boolean> {
    for (const unsubscribe of this.unsubscribe.splice(0)) unsubscribe();
    this.cancelAll();
    return this.queue.shutdown(timeoutMs);
  }
}
