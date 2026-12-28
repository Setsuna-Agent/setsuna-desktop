import { reportRendererError } from '../../shared/lib/rendererDiagnostics.js';

export class RuntimeClientError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'RuntimeClientError';
  }
}

export function runtimeClientErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function isThreadDeletionCancelled(error: unknown): boolean {
  return error instanceof RuntimeClientError && error.code === 'thread_deletion_cancelled';
}

export function isRuntimeTransportFailure(error: unknown): boolean {
  const message = runtimeClientErrorMessage(error);
  return (
    /\bRuntime request transport failed\b/iu.test(message)
    || /\bruntime:request\b[\s\S]*\bfetch failed\b/iu.test(message)
  );
}

/**
 * Snapshot, usage, and capability refreshes are best-effort projections. They keep
 * their last valid state and retry later instead of replacing a healthy streaming
 * conversation with a global fatal-error banner.
 */
export function reportRuntimeBackgroundFailure(operation: string, error: unknown): void {
  void reportRendererError('runtime-refresh', error);
  console.warn(
    `[runtime] Background ${operation} failed; keeping the last known state.`,
    error,
  );
}
