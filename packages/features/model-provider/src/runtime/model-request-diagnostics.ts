import { randomUUID } from 'node:crypto';
import { modelFinishReason, type ModelDiagnostic, type ModelDiagnosticReporter, type ModelRequest, type ModelStreamEvent } from '@setsuna-desktop/contracts';

/** Observe protocol metadata without retaining provider content. */
export class ModelRequestDiagnostics {
  private readonly started = performance.now();
  private readonly requestId = randomUUID();
  private readonly seen = new Set<string>();
  private readonly itemKinds = new Map<string, string>();
  private attempt = 0;
  private providerToolCount?: number;
  private providerToolCall?: boolean;
  private toolCallCount = 0;
  private finishReason?: ModelDiagnostic['finishReason'];

  constructor(private readonly request: ModelRequest, private readonly report?: ModelDiagnosticReporter) {}

  record(phase: string, fields: Partial<ModelDiagnostic> = {}): void {
    try {
      this.report?.({
        phase, requestId: this.requestId,
        threadId: this.request.stepSnapshot?.threadId ?? this.request.sessionId,
        turnId: this.request.stepSnapshot?.turnId,
        stepSeq: this.request.stepSnapshot?.threadLastSeq,
        providerId: this.request.providerId, model: this.request.model,
        elapsedMs: Math.round(performance.now() - this.started),
        ...fields,
      });
    } catch { /* Logging must not change request behavior. */ }
  }

  observePayload(payload: unknown): void {
    this.providerToolCall = undefined;
    if (!payload || typeof payload !== 'object') return;
    this.providerToolCount = 'tools' in payload && Array.isArray(payload.tools) ? payload.tools.length : 0;
  }

  /** Check only the provider's structural markers before Pi converts them to stream items. */
  observeProviderEvent(event: unknown): void {
    if (this.providerToolCall || !event || typeof event !== 'object') return;
    if ('choices' in event && Array.isArray(event.choices)) {
      const choice = event.choices[0];
      if (choice) this.providerToolCall = [choice.delta, choice.message].some(part =>
        (Array.isArray(part?.tool_calls) && part.tool_calls.length > 0) || !!part?.function_call);
    } else if ('type' in event) {
      if (event.type === 'content_block_start' && 'content_block' in event) {
        this.providerToolCall = (event.content_block as { type?: string } | null)?.type === 'tool_use';
      }
      if ((event.type === 'response.output_item.added' || event.type === 'response.output_item.done') && 'item' in event) {
        const type = (event.item as { type?: string } | null)?.type;
        this.providerToolCall = type === 'function_call' || type === 'custom_tool_call';
      }
    }
  }

  complete(): void {
    this.record('model.completed', {
      finishReason: this.finishReason, providerToolCount: this.providerToolCount, providerToolCall: this.providerToolCall,
      toolCount: this.request.tools?.length ?? 0, toolCallCount: this.toolCallCount,
    });
  }

  observe(event: ModelStreamEvent): void {
    if (!this.seen.has('event')) {
      this.seen.add('event');
      this.record('model.first_event');
    }
    if (event.type === 'item_started') this.itemKinds.set(event.item.id, event.item.kind);
    // Pi also streams the individual tool items. Only count its terminal batch once.
    if (event.type === 'tool_calls') this.toolCallCount = event.toolCalls.length;
    if (event.type === 'done') this.finishReason = modelFinishReason(event.finishReason);
    // Empty SDK item starts are not visible output (notably legacy <think> streams).
    const kind = event.type === 'item_delta' && event.delta ? this.itemKinds.get(event.itemId)
      : event.type === 'text_delta' && event.text ? 'agent_message'
        : event.type === 'tool_call_delta' ? 'tool_call' : undefined;
    if (event.type === 'item_completed') this.itemKinds.delete(event.item.id);
    if (kind && !this.seen.has(kind)) {
      this.seen.add(kind);
      this.record(`model.first_${kind}`);
    }
    if (event.type === 'usage') {
      const { inputTokens, cachedInputTokens, cacheWriteTokens, outputTokens } = event.usage;
      this.record('model.usage', {
        inputTokens, cachedInputTokens, cacheWriteTokens, outputTokens,
        cacheHitRate: inputTokens && cachedInputTokens !== undefined ? cachedInputTokens / inputTokens : undefined,
      });
    }
    if (event.type === 'model_verification') this.record('model.verification');
  }

  wrapFetch(fetchImpl: typeof fetch): typeof fetch {
    if (!this.report) return fetchImpl;
    return async (input, init) => {
      const attempt = ++this.attempt;
      const started = performance.now();
      const record = (phase: string, fields: Partial<ModelDiagnostic> = {}) => this.record(phase, {
        attempt, elapsedMs: Math.round(performance.now() - started), ...fields,
      });
      const body = init?.body;
      record('http.started', { requestBytes: typeof body === 'string' ? Buffer.byteLength(body) : undefined });
      let response: Response;
      try {
        response = await fetchImpl(input, init);
      } catch (error) {
        record('http.failed', { aborted: init?.signal?.aborted ?? false });
        throw error;
      }
      record('http.headers', { status: response.status });
      if (!response.body) return response;
      const reader = response.body.getReader();
      let responseBytes = 0;
      let first = true;
      let closed = false;
      const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const result = await reader.read();
            if (closed) return;
            if (result.done) {
              closed = true;
              record('http.completed', { responseBytes });
              reader.releaseLock();
              controller.close();
              return;
            }
            responseBytes += result.value.byteLength;
            if (first) {
              first = false;
              record('http.first_chunk', { responseBytes });
            }
            controller.enqueue(result.value);
          } catch (error) {
            if (closed) return;
            closed = true;
            record('http.stream_failed', { responseBytes, aborted: init?.signal?.aborted ?? false });
            reader.releaseLock();
            controller.error(error);
          }
        },
        async cancel(reason) {
          closed = true;
          record('http.cancelled', { responseBytes });
          try { await reader.cancel(reason); } finally { reader.releaseLock(); }
        },
      });
      return new Response(stream, { status: response.status, statusText: response.statusText, headers: response.headers });
    };
  }
}
