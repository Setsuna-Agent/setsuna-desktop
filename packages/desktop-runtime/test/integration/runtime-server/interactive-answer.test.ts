import { createHash, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { createRuntimeServerTestHarness } from '../../support/runtime-server/harness.js';
import { createOpenAiCaptureServer } from '../../support/runtime-server/shared.js';

it('authorizes only the negotiated visible stream, then restores its versioned values across a runtime restart', async () => {
  const harness = await createRuntimeServerTestHarness();
  const code = 'const [n,setN]=state("n",2);\nview("n", <NumberInput value={n} onChange={setN}/>);';
  const text = '```setsuna-ui v1 calculator\n' + code + '\n```';
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const provider = await createOpenAiCaptureServer(text, () => gate);
  const post = (path: string, input: unknown) => harness.runtimeFetch(path, { method: 'POST', body: JSON.stringify(input) });
  const api = (path: string, input: unknown) => post('/v1/features/interactive-answer/' + path, input);
  try {
    await harness.configureOpenAiProvider('calculator', provider.baseUrl);
    const thread = await post('/v1/threads', { title: 'Calculator' });
    const { turnId } = await post(`/v1/threads/${thread.id}/turns`, {
      input: 'Show a calculator', acceptedResponseFormats: ['setsuna-ui@1'],
    });
    const streaming = await harness.waitForThread(thread.id, current =>
      current.messages.some(m => m.role === 'assistant' && m.content === text));
    const message = streaming.messages.find(m => m.role === 'assistant')!;
    expect(message.responseFormats).toEqual(['setsuna-ui@1']);
    expect(JSON.stringify(await provider.nextBody)).toContain('```setsuna-ui v1');
    const source = { threadId: thread.id, turnId, messageId: message.id };
    const block = { ...source, blockId: 'calculator', digest: createHash('sha256').update(code).digest('hex') };
    const read = { ...source, finished: true, images: false };
    expect(await api('message/read', { ...read, finished: false })).toEqual({ images: [], blocks: [] });
    await expect(api('message/read', read)).rejects.toThrow();
    const update = { ...block, requestId: randomUUID(), expectedRevision: 0, values: { n: 5 } };
    await expect(api('state/save', update)).rejects.toThrow();
    release();
    await harness.waitForCompletedTurn(thread.id, turnId);
    expect(await api('state/save', update)).toMatchObject({ revision: 1 });
    await harness.server.close();
    await harness.startRuntimeServer(harness.runtimeDataDir);
    expect(await api('message/read', read)).toMatchObject({ blocks: [{ blockId: block.blockId, digest: block.digest, revision: 1, values: { n: 5 } }] });
    // A fork copies the visible answer but has no authority over the original turn.
    const fork = await post(`/v1/threads/${thread.id}/fork`, { messageId: message.id, target: 'workspace' });
    const copy = { ...read, threadId: fork.id };
    expect(await api('message/read', { ...copy, finished: false, images: true })).toEqual({ images: [], blocks: [] });
    await expect(api('message/read', copy)).rejects.toThrow();
    await expect(api('state/save', { ...update, threadId: fork.id })).rejects.toThrow();
    expect(await api('state/reset', { ...block, expectedRevision: 1, requestId: randomUUID() }))
      .toMatchObject({ revision: 2, values: {} });
    await expect(api('state/save', update)).rejects.toThrow();
    // Regeneration has its own HTTP route and reuses the user message, but creates a new answer.
    const user = streaming.messages.find(m => m.role === 'user')!;
    const next = await post(`/v1/threads/${thread.id}/messages/${user.id}/regenerate`, {
      content: 'Show the updated calculator', acceptedResponseFormats: ['setsuna-ui@1'],
    });
    const regenerated = await harness.waitForCompletedTurn(thread.id, next.turnId);
    const reply = regenerated.messages.find(m => m.role === 'assistant' && m.turnId === next.turnId)!;
    expect(await api('message/read', { ...read, turnId: next.turnId, messageId: reply.id }))
      .toMatchObject({ blocks: [{ revision: 0, values: {} }] });
    await expect(api('message/read', read)).rejects.toThrow();
  } finally {
    release();
    await harness.close();
    await provider.close();
  }
});
