import {
  diagnosticErrorFields, parseRuntimeDiagnostic,
  type ModelDiagnostic, type RuntimeDiagnosticReporter, type StoredThreadEvent,
} from '@setsuna-desktop/contracts';

/** Keep the child protocol content-free even when desktop diagnostics are redirected or piped. */
export function runtimeDiagnostics(send?: RuntimeDiagnosticReporter): RuntimeDiagnosticReporter | undefined {
  if (!send) return undefined;
  return (event, fields) => {
    try {
      const message = parseRuntimeDiagnostic({ event, fields });
      if (message) send(message.event, message.fields);
    } catch { /* A lost parent must not prevent turn settlement or shutdown. */ }
  };
}

export function reportModelDiagnostic(report: RuntimeDiagnosticReporter, record: ModelDiagnostic): void {
  if (record.aborted) return;
  const { phase, threadId, turnId, requestId, stepSeq, status, elapsedMs, attempt, responseBytes } = record;
  // Background title and suggestion requests must not look like extra conversation steps.
  if (phase === 'model.completed' && turnId && stepSeq !== undefined) {
    return report('runtime-model-completed', {
      threadId: threadId ?? null, turnId, stepSeq, requestId: requestId ?? null, elapsedMs: elapsedMs ?? null,
      finishReason: record.finishReason ?? 'unknown', providerToolCall: record.providerToolCall ?? null,
      toolCount: record.toolCount ?? null, providerToolCount: record.providerToolCount ?? null,
      toolCallCount: record.toolCallCount ?? null,
    });
  }
  if (phase !== 'model.failed' && phase !== 'http.failed' && phase !== 'http.stream_failed'
    && !(phase === 'http.headers' && status && status >= 400)) return;
  report('runtime-model-failed', {
    phase, threadId: threadId ?? null, turnId: turnId ?? null, requestId: requestId ?? null, stepSeq: stepSeq ?? null,
    status: status ?? null, elapsedMs: elapsedMs ?? null, attempt: attempt ?? null, responseBytes: responseBytes ?? null,
  });
}

// Only return fixed categories. Provider errors may echo the prompt, credentials or an entire response.
function failureReason(message: string): string | null {
  const text = message.slice(0, 1024);
  if (/context[_ ]length|context window|too many tokens|上下文.*超/iu.test(text)) return 'context_length';
  if (/quota|insufficient balance|余额不足/iu.test(text)) return 'quota';
  if (/rate[_ ]limit|\b429\b/iu.test(text)) return 'rate_limited';
  if (/unauthorized|invalid[_ ]api[_ ]key|\b40[13]\b/iu.test(text)) return 'unauthorized';
  if (/timed? ?out|ETIMEDOUT|超时/iu.test(text)) return 'timeout';
  if (/ECONN|ENOTFOUND|fetch failed|network error|socket hang up/iu.test(text)) return 'connection';
  return null;
}

export function reportTurnException(report: RuntimeDiagnosticReporter, threadId: string, turnId: string, error: unknown): void {
  if (error instanceof Error && error.name === 'AbortError') return;
  report('runtime-turn-exception', { threadId, turnId, ...diagnosticErrorFields(error) });
}

/** Observe live persisted events once, including background threads with no renderer subscription. */
export function reportTurnEvent(
  report: RuntimeDiagnosticReporter, event: StoredThreadEvent, activeTurns: number,
  totals?: { toolsStarted: number; toolsCompleted: number },
): void {
  const context = () => ({
    threadId: event.threadId, turnId: event.turnId ?? null, seq: event.seq, activeTurns,
    ...(totals && { toolsStarted: totals.toolsStarted, toolsCompleted: totals.toolsCompleted }),
  });
  switch (event.type) {
    case 'turn.started': return report('runtime-turn-started', context());
    case 'turn.completed': return report('runtime-turn-completed', context());
    case 'turn.cancelled':
      return report('runtime-turn-cancelled', { ...context(), interruptedByRuntime: !!event.payload.interruptedByRuntime });
    case 'runtime.warning':
    case 'runtime.error': {
      const { code, message } = event.payload;
      return report(event.type === 'runtime.error' ? 'runtime-turn-failed' : 'runtime-warning', {
        ...context(), code: code?.startsWith('extension.notice:') ? 'extension.notice' : code ?? null, reason: failureReason(message),
      });
    }
    case 'hook.completed':
      if (event.payload.status === 'failed') report('runtime-hook-failed', { ...context(), elapsedMs: event.payload.durationMs ?? null });
      return;
    case 'tool.completed': {
      const { status, toolName, source, durationMs, data, content } = event.payload;
      if (status !== 'error') return;
      const kind = data && typeof data === 'object' && 'failure_kind' in data ? data.failure_kind : null;
      if (kind === 'cancelled') return;
      report('runtime-tool-failed', {
        ...context(), tool: source === 'userShell' ? source : toolName.startsWith('mcp__') ? 'mcp' : toolName,
        elapsedMs: durationMs ?? null, reason: typeof kind === 'string' ? kind : failureReason(content),
      });
    }
  }
}
