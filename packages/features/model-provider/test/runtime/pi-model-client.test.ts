import type { ModelDiagnostic, ModelRequest, ProviderConfigState, ProviderModelConfig } from '@setsuna-desktop/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ModelProviderRuntimeConfig,
  ModelProviderRuntimeHost,
} from '../../src/contracts/index.js';
import { PiModelClient } from '../../src/runtime/pi-model-client.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('Pi model client protocol integration', () => {
  it.each([
    ['openai-compatible', openAiCompletionsSse, null],
    ['openai-compatible', openAiCompletionsSse, 'opencode-go'],
    ['anthropic', anthropicSse, null],
    ['anthropic', anthropicSse, 'opencode-go'],
    ['anthropic', anthropicSse, 'kimi-coding'],
    ['openai-compatible', openAiCompletionsSse, 'kimi-coding'],
    ['openai-responses', responsesSse, null],
    ['openai-responses', responsesSse, 'opencode-go'],
  ] as const)('sends instructions and tool schemas through %s (case %#)', async (kind, sse, catalogProviderId) => {
    const capture = captureFetch(sse());
    const client = new PiModelClient(host({ ...providerFixture(kind), catalogProviderId }, capture.fetch));
    const inputSchema = { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] };
    const tool = { name: 'read_file', description: 'Read a file.', inputSchema };

    await collect(client.stream(requestFixture({ tools: [tool] })));

    const body = capture.body();
    if (kind === 'anthropic') {
      expect(body.system).toEqual([{ type: 'text', text: 'Return JSON.' }]);
      expect(body.tools).toMatchObject([{ name: tool.name, description: tool.description, input_schema: inputSchema }]);
    } else {
      expect(kind === 'openai-responses' ? body.input : body.messages)
        .toContainEqual({ role: 'system', content: 'Return JSON.' });
      const definition = { name: tool.name, description: tool.description, parameters: inputSchema };
      expect(body.tools).toMatchObject([kind === 'openai-responses'
        ? { type: 'function', ...definition }
        : { type: 'function', function: definition }]);
    }
  });

  it.each([
    [null, undefined, 'developer'],
    [null, false, 'system'],
    [null, true, 'developer'],
    ['zai', undefined, 'system'],
    ['zai', false, 'system'],
    ['zai', true, 'developer'],
  ] as const)('sends the configured instruction role for catalog %s with developer support %s', async (
    catalogProviderId, supportsDeveloperRole, role,
  ) => {
    const capture = captureFetch(openAiCompletionsSse());
    const provider = {
      ...providerFixture('openai-compatible', { code: 'glm-5.3-flash', thinkingEnabled: true }),
      catalogProviderId,
      supportsDeveloperRole,
    };
    const client = new PiModelClient(host(provider, capture.fetch));
    const request = requestFixture({ model: 'glm-5.3-flash', thinking: true, reasoningEffort: 'high' });
    request.messages.splice(1, 0, {
      id: 'developer', role: 'developer', content: 'Keep instructions intact.',
      status: 'complete', createdAt: '2026-01-01T00:00:00.000Z',
    });

    await collect(client.stream(request));

    expect(capture.body().messages).toEqual([
      { role, content: 'Return JSON.\n\nKeep instructions intact.' },
      { role: 'user', content: 'Decide.' },
    ]);
    // Disabling the role must not disable reasoning or discard its effort setting.
    if (catalogProviderId === null) expect(capture.body().reasoning_effort).toBe('high');
  });

  it.each([
    ['openai-compatible', openAiCompletionsSse],
    ['anthropic', anthropicSse],
    ['openai-responses', responsesSse],
  ] as const)('recovers from server errors and throttling without replaying the turn for %s', async (kind, sse) => {
    vi.useFakeTimers();
    const bodies: string[] = [];
    const sessions: (string | null)[] = [];
    const fetch: typeof globalThis.fetch = vi.fn(async (_input, init) => {
      bodies.push(String(init?.body));
      sessions.push(new Headers(init?.headers).get('x-opencode-session'));
      return bodies.length <= 2
        ? transientProviderError(bodies.length === 1 ? 500 : 429)
        : new Response(sse(), { headers: { 'Content-Type': 'text/event-stream' } });
    });
    const diagnostics: ModelDiagnostic[] = [];
    const client = new PiModelClient({
      ...host({ ...providerFixture(kind), catalogProviderId: 'opencode-go' }, fetch),
      reportModelDiagnostic: (record) => diagnostics.push(record),
    });
    const request = requestFixture({ sessionId: 'retry-thread' });
    request.messages.push(
      {
        id: 'assistant', role: 'assistant', content: '', status: 'complete', createdAt: '2026-01-01T00:00:02.000Z',
        toolCalls: [{ id: 'call-1', name: 'run_shell_command', arguments: '{"command":"write-result"}' }],
      },
      {
        id: 'tool', role: 'tool', toolCallId: 'call-1', status: 'complete', createdAt: '2026-01-01T00:00:03.000Z',
        content: 'Command completed; stored once.',
      },
    );

    const pending = expect(collect(client.stream(request))).resolves.toContainEqual({ type: 'done', finishReason: 'stop' });
    await vi.advanceTimersByTimeAsync(3_000);
    await pending;
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(new Set(bodies).size).toBe(1);
    expect(bodies[0]).toContain('Command completed; stored once.');
    expect(sessions).toEqual(['retry-thread', 'retry-thread', 'retry-thread']);
    expect(diagnostics.filter((record) => record.phase === 'http.headers').map((record) => record.status)).toEqual([500, 429, 200]);
    expect(diagnostics.filter((record) => record.phase === 'http.started').map((record) => record.attempt)).toEqual([1, 2, 3]);
    expect(diagnostics.map((record) => record.phase)).toEqual(expect.arrayContaining(['model.first_agent_message', 'model.completed', 'model.usage']));
    expect(JSON.stringify(diagnostics)).not.toContain('write-result');
  });

  it.each([
    ['openai-compatible', openAiCompletionsSse],
    ['anthropic', anthropicSse],
    ['openai-responses', responsesSse],
  ] as const)('distinguishes appends, edits and tool changes without logging private content for %s', async (kind, sse) => {
    const diagnostics: ModelDiagnostic[] = [];
    const client = new PiModelClient({
      ...host(providerFixture(kind), captureFetch(sse()).fetch),
      reportModelDiagnostic: record => diagnostics.push(record),
    });
    const request = requestFixture({ stepSnapshot: stepSnapshotFixture('thread', 'first') });
    await collect(client.stream(request));
    request.messages.push(
      { ...request.messages[1], role: 'assistant', id: 'answer', content: 'Understood.' },
      { ...request.messages[1], id: 'second', content: 'private user input' },
    );
    await collect(client.stream(request));
    request.messages[1] = { ...request.messages[1], content: 'corrected input' };
    await collect(client.stream(request));
    request.tools = [{ name: 'search', description: 'private tool', inputSchema: { type: 'object' } }];
    await collect(client.stream(request));
    const changes = diagnostics.filter(record => record.phase === 'model.prefix');
    expect(changes.map(item => item.prefixChange)).toEqual(['initial', 'append', 'history', 'tools']);
    expect(changes.slice(1, 3).map(item => item.sharedInputItems)).toEqual([1, 0]);
    expect(diagnostics.filter(record => record.phase === 'model.completed').at(-1)).toMatchObject({
      providerToolCount: 1, providerToolCall: false, toolCallCount: 0, finishReason: 'stop',
    });
    expect(JSON.stringify(diagnostics)).not.toContain('private');
  });

  it('stops after three retries when the provider keeps failing', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(async () => transientProviderError(500));
    const client = new PiModelClient(host(providerFixture('openai-compatible'), fetch));

    const pending = expect(collect(client.stream(requestFixture()))).rejects.toMatchObject({ status: 500 });
    await vi.advanceTimersByTimeAsync(4_000);
    await pending;
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('cancels immediately during server-requested retry backoff', async () => {
    vi.useFakeTimers();
    const parent = new AbortController();
    const reason = new Error('User stopped the turn.');
    const fetch = vi.fn(async () => transientProviderError(503, '30'));
    const client = new PiModelClient(host(providerFixture('openai-responses'), fetch));

    const pending = expect(collect(client.stream(requestFixture({ signal: parent.signal })))).rejects.toBe(reason);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetch).toHaveBeenCalledOnce();
    parent.abort(reason);
    await pending;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('does not restart a stream after publishing partial output', async () => {
    const partial = `${openAiCompletionsSse().split('\n\n')[0]}\n\n`;
    const fetch = vi.fn(async () => new Response(partial, { headers: { 'Content-Type': 'text/event-stream' } }));
    const client = new PiModelClient(host(providerFixture('openai-compatible'), fetch));
    const deltas: string[] = [];
    const consume = async () => {
      for await (const event of client.stream(requestFixture())) {
        if (event.type === 'item_delta') deltas.push(event.delta);
      }
    };

    await expect(consume()).rejects.toThrow('Stream ended without finish_reason');
    expect(deltas.join('')).toBe('catalog response');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each([
    ['dedicated reasoning', { reasoning_content: 'unfinished thinking' }, true],
    ['legacy think tags', { content: '<think>unfinished thinking' }, false],
  ] as const)('recovers truncated %s with the same tool results and session', async (_kind, delta, emittedReasoning) => {
    vi.useFakeTimers();
    const bodies: string[] = [];
    const sessions: (string | null)[] = [];
    const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(String(init?.body));
      sessions.push(new Headers(init?.headers).get('x-opencode-session'));
      const body = bodies.length === 1
        ? `data: ${JSON.stringify({ choices: [{ delta, finish_reason: null }] })}\n\n`
        : openAiCompletionsSse();
      return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
    });
    const client = new PiModelClient(host({
      ...providerFixture('openai-compatible'), catalogProviderId: 'opencode-go',
    }, fetch));
    const request = requestFixture({ sessionId: 'same-thread', thinking: true });
    request.messages.push(
      {
        id: 'assistant', role: 'assistant', content: '', status: 'complete', createdAt: '2026-01-01T00:00:02.000Z',
        toolCalls: [{ id: 'call-1', name: 'run_shell_command', arguments: '{"command":"write-result"}' }],
      },
      {
        id: 'tool', role: 'tool', toolCallId: 'call-1', status: 'complete', createdAt: '2026-01-01T00:00:03.000Z',
        content: 'Command completed; stored once.',
      },
    );
    const pending = collect(client.stream(request));
    const completed = expect(pending).resolves.toContainEqual({ type: 'done', finishReason: 'stop' });

    await Promise.all([completed, vi.advanceTimersByTimeAsync(1_000)]);
    const events = await pending;
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(new Set(bodies).size).toBe(1);
    expect(bodies[1]).toContain('Command completed; stored once.');
    expect(bodies[1]).not.toContain('unfinished thinking');
    expect(sessions).toEqual(['same-thread', 'same-thread']);
    // Legacy envelopes stay buffered until a valid terminal event resolves the channel.
    expect(events.filter((event) => event.type === 'item_completed' && event.item.status === 'failed'))
      .toMatchObject(emittedReasoning ? [{ item: { kind: 'reasoning', content: 'unfinished thinking' } }] : []);
    const textIds = new Set(events.flatMap((event) => (
      event.type === 'item_started' && event.item.kind === 'agent_message' ? [event.item.id] : []
    )));
    expect(events.flatMap((event) => (
      event.type === 'item_delta' && textIds.has(event.itemId) ? [event.delta] : []
    )).join('')).toBe('catalog response');
    expect(events.filter((event) => event.type === 'assistant_metadata')).toHaveLength(1);
    expect(JSON.stringify(events.find((event) => event.type === 'assistant_metadata'))).not.toContain('unfinished thinking');
    expect(events.filter((event) => event.type === 'tool_calls')).toHaveLength(0);
    expect(events.at(-1)).toEqual({ type: 'done', finishReason: 'stop' });
  });

  it.each([
    ['openai-compatible', openAiCompletionsSse],
    ['anthropic', anthropicSse],
    ['openai-responses', responsesSse],
  ] as const)('retries missing terminal responses before content for %s', async (kind, sse) => {
    vi.useFakeTimers();
    let attempts = 0;
    const fetch = vi.fn(async () => new Response(++attempts === 1 ? '' : sse(), {
      headers: { 'Content-Type': 'text/event-stream' },
    }));
    const client = new PiModelClient(host(providerFixture(kind), fetch));
    const pending = expect(collect(client.stream(requestFixture())))
      .resolves.toContainEqual({ type: 'done', finishReason: 'stop' });

    await vi.advanceTimersByTimeAsync(1_000);
    await pending;
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['openai-compatible', openAiCompletionsSse],
    ['anthropic', anthropicSse],
    ['openai-responses', responsesSse],
  ] as const)('lets custom headers override SDK authentication and identity for %s', async (kind, sse) => {
    const capture = captureFetch(sse());
    const client = new PiModelClient(host({
      ...providerFixture(kind), apiKey: '', catalogProviderId: 'opencode-go',
      requestHeaders: {
        'User-Agent': 'my-client/{{appVersion}}',
        'x-opencode-session': 'my-{{sessionId}}',
        'X-Route': 'custom-route',
        [kind === 'anthropic' ? 'x-api-key' : 'Authorization']: 'custom-credential',
      },
    }, capture.fetch));
    await collect(client.stream(requestFixture({ sessionId: 'thread-1' })));
    expect(capture.headers().get('user-agent')).toBe('my-client/1.2.3');
    expect(capture.headers().get('x-opencode-session')).toBe('my-thread-1');
    expect(capture.headers().get('x-route')).toBe('custom-route');
    expect(capture.headers().get(kind === 'anthropic' ? 'x-api-key' : 'authorization')).toBe('custom-credential');
  });

  it.each([
    ['openai-compatible', openAiCompletionsSse],
    ['anthropic', anthropicSse],
    ['openai-responses', responsesSse],
  ] as const)('allows an empty header configuration to disable the Go preset for %s', async (kind, sse) => {
    const capture = captureFetch(sse());
    const client = new PiModelClient(host({
      ...providerFixture(kind), catalogProviderId: 'opencode-go', requestHeaders: {},
    }, capture.fetch));
    await collect(client.stream(requestFixture({ sessionId: 'thread-1' })));
    expect(capture.headers().get('user-agent')).toMatch(/^pi\b/u);
    expect(capture.headers().get('x-opencode-session')).toBeNull();
  });

  it.each([
    ['openai-compatible', openAiCompletionsSse, '/chat/completions'],
    ['anthropic', anthropicSse, '/messages'],
    ['openai-responses', responsesSse, '/responses'],
  ] as const)('sends Go identity through %s for conversation and auxiliary requests', async (kind, sse, endpoint) => {
    const headers: Headers[] = [];
    const capture = captureFetch(sse());
    const fetch: typeof globalThis.fetch = async (input, init) => {
      headers.push(new Headers(init?.headers));
      return capture.fetch(input, init);
    };
    const client = new PiModelClient(host({
      ...providerFixture(kind),
      catalogProviderId: 'opencode-go',
      baseUrl: 'https://opencode.ai/zen/go/v1',
    }, fetch));

    // Concurrent conversations stay separate; later turns and auxiliary calls retain identity.
    await Promise.all([
      collect(client.stream(requestFixture({ stepSnapshot: stepSnapshotFixture('thread-1', 'turn-1') }))),
      collect(client.stream(requestFixture({ stepSnapshot: stepSnapshotFixture('thread-1', 'turn-2') }))),
      collect(client.stream(requestFixture({ sessionId: 'thread-1' }))),
      collect(client.stream(requestFixture({ sessionId: 'thread-2' }))),
      collect(client.stream(requestFixture({ sessionId: 'explicit', stepSnapshot: stepSnapshotFixture('ignored', 'turn-3') }))),
    ]);

    expect(new URL(capture.url()).pathname).toBe(`/zen/go/v1${endpoint}`);
    expect(headers.map((item) => item.get('x-opencode-session')).sort())
      .toEqual(['explicit', 'thread-1', 'thread-1', 'thread-1', 'thread-2']);
    for (const item of headers) {
      expect(item.get('user-agent')).toBe('setsuna-desktop/1.2.3');
      expect(item.get(kind === 'anthropic' ? 'x-api-key' : 'authorization'))
        .toBe(kind === 'anthropic' ? 'secret' : 'Bearer secret');
    }
  });

  it.each([
    'https://opencode.ai/zen/go/v1',
    'https://opencode.ai/inference/go/v1',
  ])('preserves the Go session during compatibility retries at the saved endpoint %s', async (baseUrl) => {
    const headers: Headers[] = [];
    const urls: string[] = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      headers.push(new Headers(init?.headers));
      urls.push(input instanceof Request ? input.url : String(input));
      return headers.length === 1
        ? providerValidationError('response_format json_schema is not supported')
        : new Response(openAiCompletionsSse(), { headers: { 'Content-Type': 'text/event-stream' } });
    };
    const client = new PiModelClient(host({
      ...providerFixture('openai-compatible'),
      // Legacy configs recover identity from their saved endpoint.
      baseUrl,
    }, fetch));

    await collect(client.stream(requestFixture({
      sessionId: 'retry-thread',
      responseFormat: { type: 'json', schema: { type: 'object', properties: { answer: { type: 'string' } } } },
    })));

    expect(headers).toHaveLength(2);
    expect(urls).toEqual([`${baseUrl}/chat/completions`, `${baseUrl}/chat/completions`]);
    expect(headers.map((item) => item.get('x-opencode-session'))).toEqual(['retry-thread', 'retry-thread']);
    expect(headers.every((item) => item.get('user-agent') === 'setsuna-desktop/1.2.3')).toBe(true);
  });

  it.each([
    { catalogProviderId: null, baseUrl: 'https://opencode.ai/zen/go/v1' },
    { catalogProviderId: undefined, baseUrl: 'https://api.openai.test/v1' },
  ])('keeps SDK identity for non-Go and explicitly custom providers: $baseUrl', async (config) => {
    const capture = captureFetch(openAiCompletionsSse());
    const client = new PiModelClient(host({ ...providerFixture('openai-compatible'), ...config }, capture.fetch));
    await collect(client.stream(requestFixture({ sessionId: 'custom-thread' })));
    expect(capture.headers().get('x-opencode-session')).toBeNull();
    expect(capture.headers().get('user-agent')).toMatch(/^pi\b/u);
  });

  it.each([undefined, {
    'user-agent': 'custom/{{appVersion}}',
    'x-opencode-session': 'custom-{{sessionId}}',
  }])('applies configured or default identity to native compaction: %j', async (requestHeaders) => {
    const compaction = { type: 'compaction', encrypted_content: 'opaque' };
    const capture = captureFetch([
      { type: 'response.output_item.done', item: compaction, output_index: 0 },
      { type: 'response.completed', response: { id: 'compact-1', status: 'completed', output: [compaction], usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 } } },
    ].map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''));
    const client = new PiModelClient(host({
      ...providerFixture('openai-responses'),
      catalogProviderId: 'opencode-go',
      baseUrl: 'https://opencode.ai/zen/go/v1',
      requestHeaders,
    }, capture.fetch));

    const result = await client.compactConversation(requestFixture({ sessionId: 'compacting-thread' }));

    expect(result.kind).toBe('native');
    expect(capture.url()).toBe('https://opencode.ai/zen/go/v1/responses');
    expect(capture.body().input.at(-1)).toEqual({ type: 'compaction_trigger' });
    expect(capture.headers().get('user-agent')).toBe(requestHeaders ? 'custom/1.2.3' : 'setsuna-desktop/1.2.3');
    expect(capture.headers().get('x-opencode-session')).toBe(requestHeaders ? 'custom-compacting-thread' : 'compacting-thread');
    expect(capture.headers().get('authorization')).toBe('Bearer secret');
    expect(capture.headers().get('content-type')).toBe('application/json');
  });

  it('streams Anthropic Messages and injects schema output through the Pi payload hook', async () => {
    const capture = captureFetch(anthropicSse());
    const client = new PiModelClient(host(providerFixture('anthropic'), capture.fetch));

    const events = await collect(client.stream(requestFixture({
      responseFormat: {
        type: 'json',
        name: 'approval',
        schema: { type: 'object', properties: { allow: { type: 'boolean' } }, required: ['allow'] },
      },
    })));

    expect(capture.url()).toBe('https://api.anthropic.test/v1/messages?beta=true');
    expect(capture.headers().get('x-api-key')).toBe('secret');
    expect(capture.body()).toMatchObject({
      model: 'model-code',
      output_config: {
        format: { type: 'json_schema', schema: { type: 'object' } },
      },
    });
    expect(events.find((event) => event.type === 'item_completed')).toMatchObject({
      item: { kind: 'agent_message', content: '{"allow":true}' },
    });
    expect(events.find((event) => event.type === 'usage')).toMatchObject({
      usage: { inputTokens: 5, cachedInputTokens: 1, outputTokens: 2, totalTokens: 7 },
    });
  });

  it('falls back to prompt-constrained JSON when an Anthropic endpoint rejects output_config', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      bodies.push(body);
      return bodies.length === 1
        ? providerValidationError('output_config is not supported')
        : new Response(anthropicSse(), {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          });
    }) as typeof globalThis.fetch;
    const client = new PiModelClient(host(providerFixture('anthropic'), fetch));

    await collect(client.stream(requestFixture({
      responseFormat: {
        type: 'json',
        name: 'approval',
        schema: { type: 'object', properties: { allow: { type: 'boolean' } }, required: ['allow'] },
      },
    })));

    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toHaveProperty('output_config');
    expect(bodies[1]).not.toHaveProperty('output_config');
  });

  it('streams OpenAI Responses and preserves response identity in v3 replay metadata', async () => {
    const capture = captureFetch(responsesSse());
    const client = new PiModelClient(host(providerFixture('openai-responses'), capture.fetch));

    const events = await collect(client.stream(requestFixture({ responseFormat: { type: 'json' } })));

    expect(capture.url()).toBe('https://api.openai.test/v1/responses');
    expect(capture.body()).toMatchObject({
      model: 'model-code',
      text: { format: { type: 'json_object' } },
    });
    expect(events.find((event) => event.type === 'assistant_metadata')).toMatchObject({
      providerMetadata: {
        schemaVersion: 3,
        assistantReplay: { responseId: 'resp-1' },
      },
    });
    expect(events.at(-1)).toMatchObject({ type: 'done' });
  });

  it('uses inferred Pi compatibility and a default effort without a list for synchronized DeepSeek models', async () => {
    const capture = captureFetch(openAiCompletionsSse());
    const base = providerFixture('openai-compatible', {
      code: 'deepseek-v4-flash-vision-exp',
      name: 'DeepSeek V4 Flash Vision Exp',
      thinkingEnabled: true,
      thinkingEfforts: [],
      defaultThinkingEffort: 'high',
    });
    const client = new PiModelClient(host({
      ...base,
      baseUrl: 'https://api.deepseek.com',
    }, capture.fetch));

    const events = await collect(client.stream(requestFixture({
      model: 'deepseek-v4-flash-vision-exp',
      thinking: true,
      responseFormat: {
        type: 'json',
        name: 'approval',
        schema: { type: 'object', properties: { allow: { type: 'boolean' } }, required: ['allow'] },
      },
    })));

    expect(capture.url()).toBe('https://api.deepseek.com/chat/completions');
    expect(capture.headers().get('authorization')).toBe('Bearer secret');
    expect(capture.body()).toMatchObject({
      model: 'deepseek-v4-flash-vision-exp',
      response_format: { type: 'json_object' },
      reasoning_effort: 'high',
    });
    expect(events.find((event) => event.type === 'item_completed')).toMatchObject({
      item: { kind: 'agent_message', content: 'catalog response' },
    });
  });

  it('progressively relaxes unsupported structured output on compatible endpoints', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      bodies.push(body);
      if (bodies.length === 1) {
        return providerValidationError('response_format json_schema is not supported');
      }
      if (bodies.length === 2) {
        return providerValidationError('Unknown parameter: response_format');
      }
      return new Response(openAiCompletionsSse(), {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }) as typeof globalThis.fetch;
    const client = new PiModelClient(host(providerFixture('openai-compatible'), fetch));

    await collect(client.stream(requestFixture({
      responseFormat: {
        type: 'json',
        name: 'approval',
        schema: { type: 'object', properties: { allow: { type: 'boolean' } }, required: ['allow'] },
      },
    })));

    expect(bodies).toHaveLength(3);
    expect(bodies[0]).toMatchObject({
      response_format: { type: 'json_schema' },
    });
    expect(bodies[1]).toMatchObject({
      response_format: { type: 'json_object' },
    });
    expect(bodies[2]).not.toHaveProperty('response_format');
  });

  it('reports provider replay decisions through the optional host diagnostic boundary', async () => {
    const capture = captureFetch(responsesSse());
    const reportReplayDecisions = vi.fn();
    const client = new PiModelClient(host(providerFixture('openai-responses'), capture.fetch, reportReplayDecisions));

    const request = requestFixture({
      messages: [{
        id: 'assistant-history',
        role: 'assistant',
        content: 'Earlier answer',
        status: 'complete',
        createdAt: '2026-01-01T00:00:00.000Z',
      }, {
        id: 'user',
        role: 'user',
        content: 'Continue.',
        status: 'complete',
        createdAt: '2026-01-01T00:00:01.000Z',
      }],
      stepSnapshot: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        threadLastSeq: 42,
        conversationMessageIds: ['assistant-history', 'user'],
        messageIds: ['assistant-history', 'user'],
        toolNames: [],
        selectedSkills: [],
        mcpServerKeys: [],
        mcpServerCount: 0,
        permissionProfile: 'workspace-write',
        featureKeys: [],
        worldState: { threadMessageCount: 2, threadUpdatedAt: '2026-01-01T00:00:01.000Z' },
      },
    });
    await collect(client.stream(request));
    expect(capture.body().prompt_cache_key).toBe('thread-1');

    expect(reportReplayDecisions).toHaveBeenCalledWith({
      afterEventSeq: 42,
      decisions: [expect.objectContaining({
        messageId: 'assistant-history',
        reason: 'metadata_missing',
        strategy: 'semantic',
      })],
      threadId: 'thread-1',
      turnId: 'turn-1',
    });
    for (const threadId of ['thread-1', 'thread-2']) {
      await collect(client.stream({ ...request, stepSnapshot: { ...request.stepSnapshot!, threadId, turnId: 'next-turn' } }));
      expect(capture.body().prompt_cache_key).toBe(threadId);
    }
  });

  it('preserves budget-based and adaptive Anthropic thinking configuration', async () => {
    const budgetCapture = captureFetch(anthropicSse());
    const budgetProvider = providerFixture('anthropic', {
      thinkingEnabled: true,
      thinkingEfforts: ['high'],
      defaultThinkingEffort: 'high',
      maxOutputTokens: 16_384,
    });
    await collect(new PiModelClient(host(budgetProvider, budgetCapture.fetch)).stream(requestFixture({ thinking: true })));
    expect(budgetCapture.body()).toMatchObject({
      max_tokens: 16_384,
      thinking: { type: 'enabled', budget_tokens: 8_192 },
    });

    const adaptiveCapture = captureFetch(anthropicSse());
    const adaptiveProvider = providerFixture('anthropic', {
      thinkingEnabled: true,
      thinkingEfforts: ['adaptive'],
      defaultThinkingEffort: 'adaptive',
    });
    await collect(new PiModelClient(host(adaptiveProvider, adaptiveCapture.fetch)).stream(requestFixture({ thinking: true })));
    expect(adaptiveCapture.body()).toMatchObject({ thinking: { type: 'adaptive' } });

    const shortAdaptiveCapture = captureFetch(anthropicSse());
    const shortAdaptiveProvider = providerFixture('anthropic', {
      thinkingEnabled: true,
      thinkingEfforts: ['adaptive'],
      defaultThinkingEffort: 'adaptive',
      maxOutputTokens: 1_024,
    });
    await collect(new PiModelClient(host(shortAdaptiveProvider, shortAdaptiveCapture.fetch)).stream(requestFixture({
      thinking: true,
    })));
    expect(shortAdaptiveCapture.body()).toMatchObject({
      max_tokens: 1_024,
      thinking: { type: 'adaptive' },
    });

    const catalogCapture = captureFetch(anthropicSse());
    const catalogProvider = {
      ...providerFixture('anthropic', {
        code: 'claude-opus-4-6',
        thinkingEnabled: true,
        thinkingEfforts: ['low', 'medium', 'high', 'max'],
        defaultThinkingEffort: 'high',
      }),
      catalogProviderId: 'anthropic',
    };
    await collect(new PiModelClient(host(catalogProvider, catalogCapture.fetch)).stream(requestFixture({
      model: 'claude-opus-4-6',
      thinking: true,
    })));
    expect(catalogCapture.body()).toMatchObject({
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high' },
    });
    expect(catalogCapture.body().thinking).not.toHaveProperty('budget_tokens');

    const minimalCapture = captureFetch(anthropicSse());
    await collect(new PiModelClient(host(catalogProvider, minimalCapture.fetch)).stream(requestFixture({
      model: 'claude-opus-4-6',
      thinking: true,
      reasoningEffort: 'minimal',
    })));
    expect(minimalCapture.body()).toMatchObject({ output_config: { effort: 'low' } });

    const maxCapture = captureFetch(anthropicSse());
    await collect(new PiModelClient(host(catalogProvider, maxCapture.fetch)).stream(requestFixture({
      model: 'claude-opus-4-6',
      thinking: true,
      reasoningEffort: 'max',
    })));
    expect(maxCapture.body()).toMatchObject({ output_config: { effort: 'max' } });
  });

  it.each([
    {
      label: 'HTTP status',
      fetch: vi.fn(async () => new Response('unauthorized', { status: 401 })) as typeof globalThis.fetch,
      expected: { status: 401 },
    },
    {
      label: 'network code',
      fetch: vi.fn(async () => {
        throw Object.assign(new Error('socket closed'), { code: 'ECONNRESET' });
      }) as typeof globalThis.fetch,
      expected: { code: 'ECONNRESET' },
    },
  ])('preserves safe $label details on provider failures', async ({ fetch, expected }) => {
    vi.useFakeTimers();
    const client = new PiModelClient(host(providerFixture('openai-responses'), fetch));

    let error: unknown;
    const pending = collect(client.stream(requestFixture())).catch((caught) => { error = caught; });
    await vi.advanceTimersByTimeAsync(4_000);
    await pending;

    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject(expected);
    expect(fetch).toHaveBeenCalledTimes('status' in expected ? 1 : 4);
  });

  it('does not send unsupported schema-less structured output to Anthropic', async () => {
    const capture = captureFetch(anthropicSse());
    const client = new PiModelClient(host(providerFixture('anthropic'), capture.fetch));

    await collect(client.stream(requestFixture({ responseFormat: { type: 'json' } })));

    expect(capture.body().output_config).toBeUndefined();
  });

  it('keeps the built-in smoke model local even when a provider is configured', async () => {
    const capture = captureFetch(anthropicSse());
    const provider = providerFixture('openai-compatible', {
      id: 'local-runtime-smoke',
      code: 'local-runtime-smoke',
    });
    const client = new PiModelClient(host({
      ...provider,
      id: 'local-test',
      apiKey: '',
    }, capture.fetch));

    const events = await collect(client.stream(requestFixture({ model: 'local-runtime-smoke' })));

    expect(capture.fetch).not.toHaveBeenCalled();
    expect(events).toContainEqual({ type: 'done', finishReason: 'stop' });
  });
});

function providerFixture(
  kind: ProviderConfigState['provider'],
  modelOverrides: Partial<ProviderModelConfig> = {},
): ModelProviderRuntimeConfig {
  const activeModel = {
    id: 'model-1',
    name: 'Model',
    code: 'model-code',
    enabled: true,
    maxOutputTokens: 4_096,
    thinkingEnabled: false,
    thinkingEfforts: [],
    ...modelOverrides,
  };
  return {
    id: 'provider-1',
    name: 'Provider',
    provider: kind,
    baseUrl: kind === 'anthropic' ? 'https://api.anthropic.test' : 'https://api.openai.test/v1',
    enabled: true,
    apiKey: 'secret',
    models: [activeModel],
    activeModel,
  };
}

function host(
  provider: ModelProviderRuntimeConfig,
  fetch: typeof globalThis.fetch,
  reportReplayDecisions?: NonNullable<ModelProviderRuntimeHost['reportReplayDecisions']>,
): ModelProviderRuntimeHost {
  return {
    appVersion: '1.2.3',
    dataDir: '',
    fetchForRoute: () => fetch,
    readProviderState: async () => ({ activeProviderId: provider.id, providers: [provider] }),
    writeClipboardText: async () => undefined,
    resolveProvider: async () => provider,
    saveProviderState: async (input) => ({ ...input, providers: input.providers as ProviderConfigState[] }),
    ...(reportReplayDecisions ? { reportReplayDecisions } : {}),
  };
}

function requestFixture(overrides: Partial<ModelRequest> = {}): ModelRequest {
  return {
    model: 'model-code',
    providerId: 'provider-1',
    messages: [
      { id: 'system', role: 'system', content: 'Return JSON.', status: 'complete', createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'user', role: 'user', content: 'Decide.', status: 'complete', createdAt: '2026-01-01T00:00:01.000Z' },
    ],
    ...overrides,
  };
}

function stepSnapshotFixture(threadId: string, turnId: string): NonNullable<ModelRequest['stepSnapshot']> {
  return {
    threadId, turnId, threadLastSeq: 1,
    conversationMessageIds: ['user'], messageIds: ['user'], toolNames: [],
    selectedSkills: [], mcpServerKeys: [], mcpServerCount: 0,
    permissionProfile: 'workspace-write', featureKeys: [],
    worldState: { threadMessageCount: 1, threadUpdatedAt: '2026-01-01T00:00:01.000Z' },
  };
}

function captureFetch(sse: string) {
  let capturedUrl = '';
  let capturedInit: RequestInit | undefined;
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    capturedInit = init;
    return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  }) as typeof globalThis.fetch;
  return {
    fetch,
    body: () => JSON.parse(String(capturedInit?.body)) as Record<string, unknown>,
    headers: () => new Headers(capturedInit?.headers),
    url: () => capturedUrl,
  };
}

function providerValidationError(message: string): Response {
  return new Response(JSON.stringify({ error: { message, type: 'invalid_request_error' } }), {
    status: 400,
    headers: { 'Content-Type': 'application/json' },
  });
}

function transientProviderError(status: number, retryAfter = '1'): Response {
  return new Response(JSON.stringify({ error: { type: 'error', message: 'Temporary provider failure.' } }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Retry-After': retryAfter },
  });
}

function anthropicSse(): string {
  return [
    'event: message_start',
    'data: {"type":"message_start","message":{"id":"msg-1","model":"model-code","role":"assistant","content":[],"stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":4,"cache_read_input_tokens":1,"cache_creation_input_tokens":0,"output_tokens":0}}}',
    '',
    'event: content_block_start',
    'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
    '',
    'event: content_block_delta',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"{\\"allow\\":true}"}}',
    '',
    'event: content_block_stop',
    'data: {"type":"content_block_stop","index":0}',
    '',
    'event: message_delta',
    'data: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":2}}',
    '',
    'event: message_stop',
    'data: {"type":"message_stop"}',
    '',
  ].join('\n');
}

function responsesSse(): string {
  return [
    'event: response.created',
    'data: {"type":"response.created","response":{"id":"resp-1","model":"model-code","status":"in_progress","output":[]}}',
    '',
    'event: response.output_item.added',
    'data: {"type":"response.output_item.added","output_index":0,"item":{"id":"msg-1","type":"message","role":"assistant","status":"in_progress","content":[]}}',
    '',
    'event: response.content_part.added',
    'data: {"type":"response.content_part.added","item_id":"msg-1","output_index":0,"content_index":0,"part":{"type":"output_text","text":"","annotations":[]}}',
    '',
    'event: response.output_text.delta',
    'data: {"type":"response.output_text.delta","item_id":"msg-1","output_index":0,"content_index":0,"delta":"{\\"ok\\":true}"}',
    '',
    'event: response.output_text.done',
    'data: {"type":"response.output_text.done","item_id":"msg-1","output_index":0,"content_index":0,"text":"{\\"ok\\":true}"}',
    '',
    'event: response.output_item.done',
    'data: {"type":"response.output_item.done","output_index":0,"item":{"id":"msg-1","type":"message","role":"assistant","status":"completed","content":[{"type":"output_text","text":"{\\"ok\\":true}","annotations":[]}]}}',
    '',
    'event: response.completed',
    'data: {"type":"response.completed","response":{"id":"resp-1","model":"model-code","status":"completed","output":[],"usage":{"input_tokens":3,"output_tokens":2,"total_tokens":5}}}',
    '',
    'data: [DONE]',
    '',
  ].join('\n');
}

function openAiCompletionsSse(): string {
  return [
    'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","created":1,"model":"deepseek-v4-flash","choices":[{"index":0,"delta":{"role":"assistant","content":"catalog response"},"finish_reason":null}]}',
    '',
    'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","created":1,"model":"deepseek-v4-flash","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":2,"completion_tokens":2,"total_tokens":4}}',
    '',
    'data: [DONE]',
    '',
  ].join('\n');
}

async function collect<T>(stream: AsyncIterable<T>): Promise<T[]> {
  const events: T[] = [];
  for await (const event of stream) events.push(event);
  return events;
}
