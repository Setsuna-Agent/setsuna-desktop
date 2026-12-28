import type { ModelRequest, RuntimeTaskKind } from '@setsuna-desktop/contracts';
import { RuntimeTurnInputQueue } from './turn-input-queue.js';

export type RuntimeTurnTask = {
  thinkingOptions?: Pick<ModelRequest, 'thinking' | 'reasoningEffort'>;
  acceptingSteers: boolean;
  controller: AbortController;
  done?: Promise<unknown>;
  inputQueue: RuntimeTurnInputQueue;
  taskKind: RuntimeTaskKind;
  threadId: string;
  turnId: string;
};

export type RuntimeTurnTaskStartInput = {
  acceptingSteers: boolean;
  taskKind: RuntimeTaskKind;
  threadId: string;
  turnId: string;
};

export type RuntimeTurnTaskRun<T = void> = {
  done: Promise<T>;
  task: RuntimeTurnTask;
  turnId: string;
};

/** 用户补充可进入审查轮次，但不会改变该轮次的只读工具权限。 */
export function runtimeTaskSupportsSteering(kind: RuntimeTaskKind): boolean {
  return kind === 'regular' || kind === 'goal' || kind === 'review' || kind === 'subagent';
}

export class RuntimeTurnTaskRegistry {
  private readonly tasksByKey = new Map<string, RuntimeTurnTask>();
  private readonly tasksByThread = new Map<string, RuntimeTurnTask>();
  private readonly blockedThreads = new Set<string>();

  constructor(private readonly onError?: (threadId: string, turnId: string, error: unknown) => void) {}

  start(input: RuntimeTurnTaskStartInput): RuntimeTurnTask {
    if (this.blockedThreads.has(input.threadId)) {
      throw new Error(`thread ${input.threadId} is being deleted and cannot accept new turns`);
    }
    const active = this.activeForThread(input.threadId);
    if (active) {
      throw new Error(`thread ${input.threadId} already has active ${active.taskKind} turn ${active.turnId}`);
    }
    const task: RuntimeTurnTask = {
      acceptingSteers: input.acceptingSteers,
      controller: new AbortController(),
      inputQueue: new RuntimeTurnInputQueue(),
      taskKind: input.taskKind,
      threadId: input.threadId,
      turnId: input.turnId,
    };
    this.tasksByKey.set(turnTaskKey(input.threadId, input.turnId), task);
    this.tasksByThread.set(input.threadId, task);
    return task;
  }

  run<T = void>(input: RuntimeTurnTaskStartInput, runner: (task: RuntimeTurnTask) => Promise<T>): RuntimeTurnTaskRun<T> {
    const task = this.start(input);
    const done = runner(task).finally(() => this.finish(task));
    // A failed event write may leave no runtime.error. Observe the original exception without replacing the task promise.
    if (this.onError) void done.catch((error) => {
      if (task.controller.signal.aborted) return;
      try { this.onError?.(task.threadId, task.turnId, error); } catch { /* Best effort. */ }
    });
    task.done = done;
    return { done, task, turnId: task.turnId };
  }

  finish(task: RuntimeTurnTask): void {
    const key = turnTaskKey(task.threadId, task.turnId);
    if (this.tasksByKey.get(key) === task) this.tasksByKey.delete(key);
    if (this.tasksByThread.get(task.threadId) === task) this.tasksByThread.delete(task.threadId);
  }

  activeForThread(threadId: string): RuntimeTurnTask | null {
    const task = this.tasksByThread.get(threadId);
    if (!task || task.controller.signal.aborted) return null;
    return task;
  }

  /** Returns a task until its done promise settles, even after cancellation hid it from active state. */
  registeredForThread(threadId: string): RuntimeTurnTask | null {
    return this.tasksByThread.get(threadId) ?? null;
  }

  blockThread(threadId: string): void {
    if (this.blockedThreads.has(threadId)) throw new Error(`thread ${threadId} is already being deleted`);
    this.blockedThreads.add(threadId);
  }

  unblockThread(threadId: string): void {
    this.blockedThreads.delete(threadId);
  }

  taskFor(threadId: string, turnId: string): RuntimeTurnTask | null {
    const task = this.tasksByKey.get(turnTaskKey(threadId, turnId));
    if (!task || task.controller.signal.aborted) return null;
    return task;
  }

  cancel(threadId: string, turnId: string, reason?: unknown): boolean {
    const task = this.tasksByKey.get(turnTaskKey(threadId, turnId));
    if (!task || task.controller.signal.aborted) return false;
    if (task.done) void task.done.catch(() => undefined);
    task.controller.abort(reason);
    return true;
  }

  activeTasks(): RuntimeTurnTask[] {
    return [...this.tasksByKey.values()].filter((task) => !task.controller.signal.aborted);
  }

  registeredTaskCount(): number {
    return this.tasksByKey.size;
  }

  cancelAll(reason?: unknown): RuntimeTurnTask[] {
    const cancelled: RuntimeTurnTask[] = [];
    for (const task of this.tasksByKey.values()) {
      if (task.controller.signal.aborted) continue;
      if (task.done) void task.done.catch(() => undefined);
      task.controller.abort(reason);
      cancelled.push(task);
    }
    return cancelled;
  }

  async drain(timeoutMs: number): Promise<boolean> {
    const tasks = [...this.tasksByKey.values()];
    if (!tasks.length) return true;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        Promise.allSettled(tasks.map((task) => task.done ?? Promise.resolve())).then(() => true),
        new Promise<boolean>((resolve) => {
          timeout = setTimeout(() => resolve(false), Math.max(0, timeoutMs));
          timeout.unref();
        }),
      ]);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  stopAcceptingSteers(threadId: string, turnId: string): void {
    const task = this.activeForThread(threadId);
    if (!task || task.turnId !== turnId) return;
    task.acceptingSteers = false;
  }

  async waitForFinalizingRegularTurn(threadId: string): Promise<void> {
    const active = this.activeForThread(threadId);
    if (active?.taskKind !== 'regular' || active.acceptingSteers || !active.done) return;
    await active.done.catch(() => undefined);
  }
}

function turnTaskKey(threadId: string, turnId: string): string {
  return `${threadId}:${turnId}`;
}
