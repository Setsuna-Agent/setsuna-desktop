export class ThreadBusyError extends Error {
  constructor(threadId: string) {
    super(`Thread ${threadId} is busy and cannot be deleted while work is pending.`);
    this.name = 'ThreadBusyError';
  }
}

export class ThreadNotArchivedError extends Error {
  constructor() {
    super('This conversation is no longer archived.');
    this.name = 'ThreadNotArchivedError';
  }
}

/** Supersedes a proposed call, without cancelling its turn or a running tool. */
export class ToolInputChangedError extends Error {
  constructor() {
    super('Skipped before execution because the user sent new instructions. Reconsider this call with the latest input.');
  }
}

export class TurnCancelledError extends Error {
  constructor(message = 'Turn cancelled.') {
    super(message);
    this.name = 'AbortError';
  }
}

export class RuntimeShutdownError extends TurnCancelledError {}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortReason(signal);
}

export function abortReason(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) return signal.reason;
  const reason = typeof signal.reason === 'string' ? signal.reason : 'Turn cancelled.';
  const error = new Error(reason);
  error.name = 'AbortError';
  return error;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.message === 'This operation was aborted');
}

export function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortReason(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}
