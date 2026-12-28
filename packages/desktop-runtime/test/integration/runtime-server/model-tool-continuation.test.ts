import type { DiagnosticFields } from '@setsuna-desktop/contracts';
import { expect, it } from 'vitest';
import { createRuntimeServerTestHarness } from '../../support/runtime-server/harness.js';
import { createOpenAiCaptureServer } from '../../support/runtime-server/shared.js';

it('recovers a missing tool batch once, runs only complete calls and distinguishes ordinary text stops', async () => {
  const diagnostics: { event: string; fields: DiagnosticFields }[] = [];
  const harness = await createRuntimeServerTestHarness((event, fields) => diagnostics.push({ event, fields }));
  const preamble = '我先更新 private-plan。';
  const missing = { content: preamble, finishReason: 'tool_calls' } as const;
  const replies = [
    missing,
    { content: 'Updating now.', name: 'update_plan', arguments: { plan: [{ step: 'private-step', status: 'in_progress' }] } },
    'Updated.',
    preamble,
    missing, missing,
  ];
  let requests = 0;
  const provider = await createOpenAiCaptureServer(body => {
    if (!Array.isArray(body.tools) || !body.tools.length) return 'Background request';
    return replies[requests++] ?? 'Unexpected extra request';
  });
  try {
    await harness.configureOpenAiProvider('test', provider.baseUrl);
    const post = (path: string, body: unknown) => harness.runtimeFetch(path, { method: 'POST', body: JSON.stringify(body) });
    const { id } = await post('/v1/threads', { title: 'Tool continuation' });
    const send = async (input: string) => {
      const { turnId } = await post('/v1/threads/' + id + '/turns', { input });
      const thread = await harness.waitForThread(id, current => !current.activeTurnId && current.turns?.at(-1)?.id === turnId);
      return {
        turn: thread.turns?.at(-1),
        messages: thread.messages.filter(message => message.turnId === turnId),
        records: diagnostics.filter(record => record.fields.turnId === turnId),
      };
    };

    const recovered = await send('Update the private-plan.');
    expect(recovered.messages.flatMap(message => message.toolRuns ?? [])).toMatchObject([{ status: 'success' }]);
    expect(recovered.messages.filter(message => message.role === 'assistant')).toMatchObject([
      { phase: 'commentary', content: preamble },
      { phase: 'commentary', content: 'Updating now.' },
      { phase: 'final_answer', content: 'Updated.' },
    ]);
    expect(recovered.records.filter(record => record.event === 'runtime-model-completed').map(record => record.fields))
      .toMatchObject([
        { finishReason: 'toolUse', providerToolCall: false, toolCallCount: 0 },
        { finishReason: 'toolUse', providerToolCall: true, toolCallCount: 1 },
        { finishReason: 'stop', providerToolCall: false, toolCallCount: 0 },
      ]);
    expect(recovered.records.at(-1)).toMatchObject({ event: 'runtime-turn-completed', fields: { toolsStarted: 1, toolsCompleted: 1 } });

    // Identical words can be a requested example. Text alone must never trigger tool execution.
    const example = await send('Give me an example progress sentence.');
    expect(requests).toBe(4);
    expect(example.messages.at(-1)).toMatchObject({ phase: 'final_answer', content: preamble });
    expect(example.records.at(-1)).toMatchObject({ event: 'runtime-turn-completed', fields: { toolsStarted: 0, toolsCompleted: 0 } });

    const failed = await send('Update the plan again.');
    expect(requests).toBe(6);
    expect(failed.turn?.status).toBe('failed');
    expect(failed.messages.flatMap(message => message.toolRuns ?? [])).toHaveLength(0);
    expect(failed.records.some(record => record.event === 'runtime-turn-completed')).toBe(false);
    expect(JSON.stringify(diagnostics)).not.toMatch(/private-plan|private-step|Updated\./);
  } finally {
    await harness.close();
    await provider.close();
  }
});
