import { createServer } from 'node:http';
import path from 'node:path';
import type { RuntimeThread, ThreadList } from '@setsuna-desktop/contracts';
import { expect, it } from 'vitest';
import { RandomIdGenerator } from '../../../src/adapters/id/random-id-generator.js';
import { SqliteThreadStore } from '../../../src/adapters/store/sqlite-thread-store.js';
import { systemClock } from '../../../src/ports/clock.js';
import {
  createRuntimeServerTestHarness,
  mediumIntegrationTestTimeoutMs,
  type RuntimeServerTestHarness,
} from '../../support/runtime-server/harness.js';
import { nodeEvalHook } from '../../support/agent-loop/shared.js';
import { readRequestText } from '../../support/runtime-server/shared.js';

it('restores an unanswered form after restart and continues its conversation once on submission', async () => {
  const argumentsJson = JSON.stringify({
    title: 'Version choice', message: 'Which release should I use?', auto_resolution_ms: 60_000,
    fields: [{ id: 'release', label: 'Release', type: 'select', required: true, options: [
      { value: 'stable', label: 'Stable' }, { value: 'preview', label: 'Preview' },
    ] }, { id: 'notes', label: 'Release notes', type: 'textarea' }],
  });
  const provider = await startFormProvider((request) => {
    const answered = request.messages.some((message) => message.role === 'tool' && JSON.stringify(message.content).includes('User submitted structured input'));
    return answered ? 'Continuing with the stable release.' : { name: 'request_user_input', arguments: argumentsJson };
  });
  const { requests } = provider;
  let harness: RuntimeServerTestHarness | undefined;
  try {
    const runtime = harness = await createRuntimeServerTestHarness();
    await runtime.configureOpenAiProvider('restart-forms', provider.url, { contextWindowTokens: 128_000 });
    const pending = await requestForm(runtime, 'Recover this question');
    const earlierInput = 'Run this before continuing with the form.';
    await runtime.runtimeFetch(`/v1/threads/${pending.threadId}/queued-turn-inputs`, {
      method: 'POST', body: JSON.stringify({ input: earlierInput }),
    });
    const stopped = await requestForm(runtime, 'Cancel this question');
    await runtime.runtimeFetch(`/v1/threads/${stopped.threadId}/turns/${stopped.turnId}/cancel`, { method: 'POST' });
    await runtime.waitForThread(stopped.threadId, (thread) => (
      !thread.activeTurnId && formRun(thread, stopped.approvalId)?.status === 'cancelled'
    ));

    for (let restart = 0; restart < 2; restart += 1) {
      await runtime.server.close();
      await runtime.startRuntimeServer(runtime.runtimeDataDir);
      const restored = await runtime.runtimeFetch(`/v1/threads/${pending.threadId}`) as RuntimeThread;
      expect(restored.activeTurnId).toBeNull();
      expect(restored.turns).toHaveLength(1);
      expect(formRun(restored, pending.approvalId)).toMatchObject({
        status: 'pending_approval', interruptedUserInput: true,
        userInput: { requestedSchema: { properties: { release: { oneOf: [
          { const: 'stable', title: 'Stable' }, { const: 'preview', title: 'Preview' },
        ] } } } },
      });
      expect(formRun(restored, pending.approvalId)?.userInput?.expiresAt).toBeUndefined();
      expect(requests).toHaveLength(2);
    }

    const listed = (await runtime.runtimeFetch('/v1/threads')) as ThreadList;
    expect(listed.threads.find((thread) => thread.id === pending.threadId)?.hasInterruptedUserInput).toBe(true);
    const cancelled = await runtime.runtimeFetch(`/v1/threads/${stopped.threadId}`) as RuntimeThread;
    expect(formRun(cancelled, stopped.approvalId)?.status).toBe('cancelled');

    const notes = 'a'.repeat(40_000) + 'MIDDLE OF RELEASE NOTES' + 'b'.repeat(40_000);
    const submit = ({ approvalId, threadId }: typeof pending, release: string) => runtime.runtimeFetch(
      `/v1/approvals/${approvalId}?threadId=${threadId}`, {
        method: 'POST', body: JSON.stringify({ decision: 'approve', userInputResponse: { action: 'submit', values: { release, notes } } }),
      },
    );
    await expect(submit({ ...pending, threadId: stopped.threadId }, 'stable')).rejects.toThrow('no longer awaiting an answer');
    await expect(submit(stopped, 'stable')).rejects.toThrow('no longer awaiting an answer');
    await expect(submit(pending, 'unlisted')).rejects.toThrow('invalid selection');
    await Promise.all([submit(pending, 'stable'), submit(pending, 'stable')]);
    await expect(submit(pending, 'preview')).rejects.toThrow('no longer awaiting an answer');
    const finished = await runtime.waitForThread(pending.threadId, (thread) => !thread.activeTurnId
      && thread.turns?.filter((turn) => turn.status === 'completed').length === 2);
    expect(finished.turns).toHaveLength(3);
    expect(finished.queuedTurnInputs).toHaveLength(0);
    expect(finished.hasInterruptedUserInput).toBeUndefined();
    expect(formRun(finished, pending.approvalId)).toMatchObject({ status: 'success', approvalStatus: 'approved' });
    expect(finished.messages.filter((message) => message.role === 'tool')).toHaveLength(1);
    expect(requests).toHaveLength(4);
    expect(requests[2]?.messages.filter((message) => message.role === 'user').at(-1)?.content).toBe(earlierInput);
    const result = finished.messages.find((message) => message.role === 'tool')!;
    const resultId = result.toolResultRef!.resultId;
    expect(await runtime.directoryEntries(path.join(runtime.runtimeDataDir, 'runtime', 'tool-results', 'files'))).toEqual([resultId]);
    const visible = requests[2]?.messages.find((message) => message.role === 'tool')?.content;
    expect(visible).toContain('"release": "stable"');
    expect(visible).toContain(resultId);
    expect(visible).not.toContain('MIDDLE OF RELEASE NOTES');
    const page = await runtime.runtimeFetch(`/v1/threads/${pending.threadId}/tool-results/${resultId}?offset=40000&limit=256`) as { content: string };
    expect(page.content).toContain('MIDDLE OF RELEASE NOTES');
  } finally {
    await harness?.close();
    await provider.close();
  }
}, mediumIntegrationTestTimeoutMs);

it('uses the filtered nested form answer on continuation and regeneration after restart', async () => {
  const code = 'await tools.request_user_input({ message: "Choose a release", fields: [{ id: "notes", type: "textarea", label: "Notes" }] });';
  const provider = await startFormProvider((_request, index) => index === 0
    ? { name: 'run_code', arguments: JSON.stringify({ code }) } : 'Continuing after validation.');
  let harness: RuntimeServerTestHarness | undefined;
  try {
    const runtime = harness = await createRuntimeServerTestHarness();
    await runtime.configureOpenAiProvider('nested-forms', provider.url, { contextWindowTokens: 128_000 });
    await runtime.runtimeFetch('/v1/config', { method: 'PUT', body: JSON.stringify({
      bypassHookTrust: true,
      hooks: { PostToolUse: [{ matcher: 'request_user_input', hooks: [{ type: 'command', command: nodeEvalHook(`
        let input = '';
        process.stdin.on('data', chunk => input += chunk);
        process.stdin.on('end', () => {
          if (JSON.parse(input).tool_input.fields[0].id === 'notes')
            process.stdout.write(JSON.stringify({ decision: 'block', reason: 'Use the approved release summary.' }));
        });
      `) }] }] },
    }) });
    const form = await requestForm(runtime, 'Nested question');
    await runtime.server.close();
    await runtime.startRuntimeServer(runtime.runtimeDataDir);
    const restored = await runtime.runtimeFetch(`/v1/threads/${form.threadId}`) as RuntimeThread;
    expect(formRun(restored, form.approvalId)).toMatchObject({ interruptedUserInput: true, status: 'pending_approval' });

    const answer = { decision: 'approve', userInputResponse: { action: 'submit', values: { notes: 'local-only-notes'.repeat(1200) } } };
    const submit = () => runtime.runtimeFetch(`/v1/approvals/${form.approvalId}?threadId=${form.threadId}`, { method: 'POST', body: JSON.stringify(answer) });
    await Promise.all([submit(), submit()]);
    const finished = await runtime.waitForThread(form.threadId, (thread) => !thread.activeTurnId && thread.turns?.at(-1)?.status === 'completed');
    const reply = finished.messages.find((message) => message.toolName === 'request_user_input' && message.role === 'tool');
    expect(reply).toMatchObject({ status: 'error', visibility: 'transcript', content: expect.stringContaining('Use the approved release summary.') });
    expect(reply?.toolResultRef).toBeUndefined();
    expect(formRun(finished, form.approvalId)?.hookRuns?.filter((run) => run.eventName === 'PostToolUse')).toHaveLength(1);
    expect(provider.requests).toHaveLength(2);
    const followup = JSON.stringify(provider.requests[1]?.messages);
    expect(followup).toContain('Use the approved release summary.');
    expect(followup).not.toContain('local-only-notes');

    await runtime.server.close();
    await runtime.startRuntimeServer(runtime.runtimeDataDir);
    const reopened = await runtime.runtimeFetch(`/v1/threads/${form.threadId}`) as RuntimeThread;
    const continuation = reopened.messages.find((message) => message.userInputReply && message.userInputReply.resultMessageId === reply?.id);
    if (!continuation) throw new Error('Missing persisted form continuation.');
    expect(continuation.content).not.toContain('Use the approved release summary.');
    const content = 'Continue with the revised instructions.';
    const regenerated = await runtime.runtimeFetch(`/v1/threads/${form.threadId}/messages/${continuation.id}/regenerate`, {
      method: 'POST', body: JSON.stringify({ content }),
    });
    const completed = await runtime.waitForCompletedTurn(form.threadId, regenerated.turnId);
    expect(completed.messages.find((message) => message.id === continuation.id)?.content).toBe(content);
    const regeneratedInput = provider.requests[2]?.messages.filter((message) => message.role === 'user' && JSON.stringify(message.content).includes(content));
    expect(regeneratedInput).toHaveLength(1);
    const modelInput = JSON.stringify(regeneratedInput?.[0]?.content);
    expect(modelInput).toContain('Choose a release');
    expect(modelInput).toContain('Use the approved release summary.');
    expect(JSON.stringify(provider.requests[2]?.messages)).not.toContain('local-only-notes');

    const next = await runtime.runtimeFetch(`/v1/threads/${form.threadId}/turns`, {
      method: 'POST', body: JSON.stringify({ input: 'Which release did we discuss?' }),
    });
    await runtime.waitForCompletedTurn(form.threadId, next.turnId);
    const continuationOnWire = () => provider.requests.at(-1)?.messages.filter((message) =>
      message.role === 'user' && JSON.stringify(message.content).includes(content));
    expect(continuationOnWire()).toEqual(regeneratedInput);

    const compacted = await runtime.runtimeFetch(`/v1/threads/${form.threadId}/context/compact`, { method: 'POST' }) as RuntimeThread;
    expect(compacted.contextCompaction?.notice).toBeDefined();
    expect(compacted.messages.find((message) => message.id === continuation.id)?.content).toBe(content);
    const retry = await runtime.runtimeFetch(`/v1/threads/${form.threadId}/messages/${continuation.id}/regenerate`, {
      method: 'POST', body: JSON.stringify({}),
    });
    await runtime.waitForCompletedTurn(form.threadId, retry.turnId);
    expect(continuationOnWire()).toEqual(regeneratedInput);
  } finally {
    await harness?.close();
    await provider.close();
  }
}, mediumIntegrationTestTimeoutMs);

it('recovers a persisted live question left by an unclean exit while settling ordinary approvals', async () => {
  const runtime = await createRuntimeServerTestHarness();
  try {
    await runtime.server.close();
    const store = new SqliteThreadStore(path.join(runtime.runtimeDataDir, 'runtime'), systemClock, new RandomIdGenerator());
    const turnId = 'turn_interrupted';
    let threadId: string;
    try {
      const thread = await store.createThread({ title: 'Unclean shutdown' });
      threadId = thread.id;
      const createdAt = thread.createdAt;
      const base = { threadId, turnId, createdAt };
      await store.appendEvents(threadId, [{
        ...base, id: 'event_start', type: 'turn.started', payload: { input: 'Ask a question' },
      }, {
        ...base, id: 'event_question', type: 'message.created', payload: { message: {
          id: 'msg_question', turnId, createdAt, role: 'assistant', content: '', status: 'complete',
          toolRuns: [{
            id: 'call_form', name: 'request_user_input', status: 'pending_approval', approvalId: 'form_pending',
            userInput: { message: 'Continue?', requestedSchema: { type: 'object', properties: {} } },
          }, {
            id: 'call_command', name: 'run_shell_command', status: 'pending_approval', approvalId: 'command_pending',
          }],
        } },
      }]);
    } finally {
      await store.close();
    }

    await runtime.startRuntimeServer(runtime.runtimeDataDir);
    const restored = await runtime.runtimeFetch(`/v1/threads/${threadId}`) as RuntimeThread;
    expect(restored.turns?.[0]).toMatchObject({ id: turnId, status: 'cancelled' });
    expect(restored.messages[0]?.toolRuns).toMatchObject([
      { approvalId: 'form_pending', status: 'pending_approval', interruptedUserInput: true },
      { approvalId: 'command_pending', status: 'cancelled' },
    ]);
  } finally {
    await runtime.close();
  }
}, mediumIntegrationTestTimeoutMs);

async function requestForm(runtime: RuntimeServerTestHarness, title: string) {
  const thread = await runtime.runtimeFetch('/v1/threads', {
    method: 'POST', body: JSON.stringify({ title, memoryMode: 'disabled' }),
  }) as RuntimeThread;
  const { turnId } = await runtime.runtimeFetch(`/v1/threads/${thread.id}/turns`, {
    method: 'POST', body: JSON.stringify({ input: 'Ask me to choose a release.' }),
  }) as { turnId: string };
  const waiting = await runtime.waitForThread(thread.id, (snapshot) => Boolean(formRun(snapshot)?.approvalId));
  return { threadId: thread.id, turnId, approvalId: formRun(waiting)!.approvalId! };
}

function formRun(thread: RuntimeThread, approvalId?: string) {
  return thread.messages.flatMap((message) => message.toolRuns ?? [])
    .find((run) => run.userInput && (approvalId === undefined || approvalId === run.approvalId));
}

type ProviderRequest = { messages: { role: string; content: unknown }[] };

async function startFormProvider(reply: (request: ProviderRequest, index: number) => string | { name: string; arguments: string }) {
  const requests: ProviderRequest[] = [];
  const server = createServer(async (request, response) => {
    const body = JSON.parse(await readRequestText(request)) as ProviderRequest;
    const result = reply(body, requests.length);
    requests.push(body);
    const delta = typeof result === 'string' ? { content: result } : {
      tool_calls: [{ index: 0, id: 'choose_release', type: 'function', function: result }],
    };
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: typeof result === 'string' ? 'stop' : 'tool_calls' }] })}\n\n`);
    response.end('data: [DONE]\n\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing provider address');
  return {
    url: `http://127.0.0.1:${address.port}/v1`, requests,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}
