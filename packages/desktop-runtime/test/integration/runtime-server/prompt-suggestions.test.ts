import { expect, it, vi } from 'vitest';
import { createRuntimeServerTestHarness } from '../../support/runtime-server/harness.js';
import { createOpenAiCaptureServer } from '../../support/runtime-server/shared.js';

it('shares one bounded follow-up request across readers without replaying earlier turns or modifying the transcript', async () => {
  const harness = await createRuntimeServerTestHarness();
  const predictions: Record<string, unknown>[] = [];
  const question = '为什么偶尔读到旧值？';
  const answer = '检查读取时序。' + '日志🙂"\n'.repeat(5200) + '还需验证缓存失效。';
  const suggestion = '怎么验证缓存失效？';
  const provider = await createOpenAiCaptureServer(body => {
    if (!body.response_format) return JSON.stringify(body.messages).includes(question) ? answer : 'Earlier reply';
    predictions.push(body);
    return JSON.stringify({ question: suggestion });
  });
  const post = (path: string, body: unknown) => harness.runtimeFetch(path, { method: 'POST', body: JSON.stringify(body) });
  try {
    await harness.configureOpenAiProvider('chat', provider.baseUrl, { maxOutputTokens: 48_000, contextWindowTokens: 128_000 });
    const { id } = await post('/v1/threads', { title: 'Caching', memoryMode: 'disabled' });
    const turns = `/v1/threads/${id}/turns`;
    const first = await post(turns, { input: 'Private earlier question' });
    await harness.waitForCompletedTurn(id, first.turnId);
    await expect(harness.runtimeFetch(`${turns}/${first.turnId}/prompt-suggestion`)).resolves.toBeNull();

    await harness.runtimeFetch('/v1/config', { method: 'PUT', body: JSON.stringify({ features: { promptSuggestions: true } }) });
    const { turnId } = await post(turns, { input: question });
    await harness.waitForCompletedTurn(id, turnId);
    const read = () => harness.runtimeFetch(`${turns}/${turnId}/prompt-suggestion`);
    await expect(Promise.all([read(), read()])).resolves.toEqual([suggestion, suggestion]);
    expect(provider.requestHeaders).toHaveLength(3);
    expect(predictions).toHaveLength(1);
    const request = predictions[0]!;
    expect(request.model).toBe('chat-model');
    expect(request.tools).toBeUndefined();
    const outputLimit = Number(request.max_tokens ?? request.max_completion_tokens);
    expect(outputLimit).toBe(256);
    const messages = request.messages as Array<{ content: string }>;
    const data = JSON.parse(messages.at(-1)!.content);
    expect(data.question).toBe(question);
    expect(data.answer).toMatch(/^检查读取时序。.*还需验证缓存失效。$/su);
    expect(data.answer).not.toContain('�');
    expect(JSON.stringify(messages)).not.toContain('Private earlier question');
    const inputBytes = Buffer.byteLength(messages.map(message => message.content).join('')) + Buffer.byteLength(JSON.stringify(request.response_format));
    expect(Math.ceil(inputBytes / 4) + outputLimit).toBeLessThanOrEqual(10_000);

    const snapshot = await harness.runtimeFetch(`/v1/threads/${id}`);
    expect(snapshot.messages.at(-1).content).toBe(answer);
    expect(JSON.stringify(snapshot)).not.toContain(suggestion);
    const { usage } = await post('/v1/features/usage/query', { threadId: id });
    expect(usage.records).toContainEqual(expect.objectContaining({ source: 'prompt-suggestion', turnId, requestCount: 1 }));
    await harness.server.close();
    await harness.startRuntimeServer(harness.runtimeDataDir);
    await expect(read()).resolves.toBeNull();
    expect(provider.requestHeaders).toHaveLength(3);
  } finally {
    await harness.close();
    await provider.close();
  }
});

it('uses the dedicated provider and its smaller window for a short follow-up without switching the chat model', async () => {
  const harness = await createRuntimeServerTestHarness();
  const answer = '明天有雨。' + '有阵雨。'.repeat(800) + '出门记得带伞。';
  const chat = await createOpenAiCaptureServer(answer);
  const predictor = await createOpenAiCaptureServer(JSON.stringify({ question: '后天呢' }));
  const post = (path: string, body: unknown) => harness.runtimeFetch(path, { method: 'POST', body: JSON.stringify(body) });
  try {
    await harness.runtimeFetch('/v1/config', { method: 'PUT', body: JSON.stringify({
      features: { promptSuggestions: true }, activeProviderId: 'chat',
      taskModels: { promptSuggestions: { providerId: 'go', modelId: 'flash' } },
      providers: [{
        id: 'chat', name: 'Chat', provider: 'openai-compatible', baseUrl: chat.baseUrl, apiKey: 'sk-test', enabled: true,
        models: [{ id: 'main', code: 'chat-model', name: 'Chat', enabled: true, contextWindowTokens: 128_000 }],
      }, {
        id: 'go', name: 'Go', catalogProviderId: 'opencode-go', provider: 'openai-compatible',
        baseUrl: predictor.baseUrl, apiKey: 'sk-test', enabled: true,
        models: [{
          id: 'flash', code: 'deepseek-v4.1-flash', name: 'Flash', enabled: true, contextWindowTokens: 2048,
          thinkingEnabled: true, thinkingEfforts: ['low', 'high', 'max'], defaultThinkingEffort: 'high',
        }],
      }],
    }) });
    const { id } = await post('/v1/threads', { title: 'Weather', memoryMode: 'disabled' });
    const turns = `/v1/threads/${id}/turns`;
    const { turnId } = await post(turns, { input: '明天呢' });
    const thread = await harness.waitForCompletedTurn(id, turnId);
    await expect(harness.runtimeFetch(`${turns}/${turnId}/prompt-suggestion`)).resolves.toBe('后天呢');
    expect(thread.modelBinding).toMatchObject({ providerId: 'chat', modelId: 'main' });
    expect(chat.requestHeaders).toHaveLength(1);
    expect(predictor.requestHeaders).toHaveLength(1);
    const prediction = await predictor.nextBody;
    expect(prediction).toMatchObject({ model: 'deepseek-v4.1-flash', max_tokens: 512, reasoning_effort: 'low' });
    const messages = prediction.messages as Array<{ content: string }>;
    expect(JSON.parse(messages.at(-1)!.content).answer).toMatch(/^明天有雨。.*\[…\].*出门记得带伞。$/su);
  } finally {
    await harness.close();
    await Promise.all([chat.close(), predictor.close()]);
  }
});

it('leaves the answer intact and never retries a failed prediction at the provider', async () => {
  const harness = await createRuntimeServerTestHarness();
  let outputLimit: unknown;
  const provider = await createOpenAiCaptureServer(body => {
    if (body.response_format) {
      outputLimit = body.max_tokens ?? body.max_completion_tokens;
      throw new Error('Prediction unavailable');
    }
    return '还需验证缓存失效。';
  });
  const post = (path: string, body: unknown) => harness.runtimeFetch(path, { method: 'POST', body: JSON.stringify(body) });
  try {
    await harness.configureOpenAiProvider('chat', provider.baseUrl, { maxOutputTokens: 128 });
    await harness.runtimeFetch('/v1/config', { method: 'PUT', body: JSON.stringify({ features: { promptSuggestions: true } }) });
    const { id } = await post('/v1/threads', { title: 'Caching', memoryMode: 'disabled' });
    const turns = `/v1/threads/${id}/turns`;
    const { turnId } = await post(turns, { input: '为什么读到旧值？' });
    const thread = await harness.waitForCompletedTurn(id, turnId);
    expect(thread.messages.at(-1)?.content).toBe('还需验证缓存失效。');
    await expect(harness.runtimeFetch(`${turns}/${turnId}/prompt-suggestion`)).resolves.toBeNull();
    expect(provider.requestHeaders).toHaveLength(2);
    expect(outputLimit).toBe(128);
  } finally {
    await harness.close();
    await provider.close();
  }
});

it('finishes the user turn while prediction is pending and cancels it when the experiment is disabled', async () => {
  const harness = await createRuntimeServerTestHarness();
  let started!: () => void;
  let release!: () => void;
  const predicting = new Promise<void>(resolve => { started = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const provider = await createOpenAiCaptureServer(
    body => body.response_format ? '{"question":"怎么验证缓存失效？"}' : '还需验证缓存失效。',
    async body => {
      if (!body.response_format) return;
      started();
      await gate;
    },
  );
  const enable = (promptSuggestions: boolean) => harness.runtimeFetch('/v1/config', {
    method: 'PUT', body: JSON.stringify({ features: { promptSuggestions } }),
  });
  try {
    await harness.configureOpenAiProvider('chat', provider.baseUrl);
    await enable(true);
    const { id } = await harness.runtimeFetch('/v1/threads', {
      method: 'POST', body: JSON.stringify({ title: 'Caching', memoryMode: 'disabled' }),
    });
    const { turnId } = await harness.runtimeFetch(`/v1/threads/${id}/turns`, {
      method: 'POST', body: JSON.stringify({ input: '为什么读到旧值？' }),
    });
    await predicting;
    await harness.waitForCompletedTurn(id, turnId);
    const result = harness.runtimeFetch(`/v1/threads/${id}/turns/${turnId}/prompt-suggestion`);
    await enable(false);
    await vi.waitFor(async () => {
      const { usage } = await harness.runtimeFetch('/v1/features/usage/query', {
        method: 'POST', body: JSON.stringify({ threadId: id }),
      });
      expect(usage.records).toContainEqual(expect.objectContaining({ turnId, source: 'prompt-suggestion', result: 'cancelled' }));
    });
    release();
    await expect(result).resolves.toBeNull();
  } finally {
    release();
    await harness.close();
    await provider.close();
  }
});
