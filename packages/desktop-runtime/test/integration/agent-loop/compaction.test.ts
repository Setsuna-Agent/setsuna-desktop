import { UsageTrackingModelClient } from '../../../src/adapters/model/usage-tracking-model-client.js';
import type { ModelRequest, ModelStreamEvent, RuntimeConfigState, RuntimeMessage } from '@setsuna-desktop/contracts';
import { describe, expect, it } from 'vitest';
import { InMemoryEventBus } from '../../../src/adapters/event/in-memory-event-bus.js';
import { RandomIdGenerator } from '../../../src/adapters/id/random-id-generator.js';
import { createTestThreadStore } from '../../support/thread-store.js';
import { AgentLoop } from '../../../src/loop/core/agent-loop.js';
import { systemClock } from '../../../src/ports/clock.js';
import {
  AutoCompactionModelClient,
  BlockingContextCompactionModelClient,
  ContextCompactionModelClient,
  LateLargeToolResultHost,
  longAgentLoopTestTimeoutMs,
  LongToolChainCompactionModelClient,
  LongToolChainModelClient,
  RemoteCompactionModelClient,
} from '../../support/agent-loop/compaction.js';
import {
  CapturingToolHost,
  CapturingUsageStore,
  ContextWindowConfigStore,
  HooksConfigStore,
  mkDataDir,
  nodeEvalHook
} from '../../support/agent-loop/shared.js';

describe('agent loop context compaction', () => {
  it('rebuilds an automatic summary when an older form is answered during generation', async () => {
    const ids = new RandomIdGenerator();
    const store = createTestThreadStore(await mkDataDir(), systemClock, ids);
    const thread = await store.createThread({ title: 'Form answered during compaction' });
    const base = { threadId: thread.id, turnId: 'prior', createdAt: thread.createdAt };
    const form = { id: 'form_call', name: 'request_user_input', arguments: '{}' };
    await store.appendEvents(thread.id, [{
      ...base, id: 'old_input', type: 'message.created', payload: { message: {
        id: 'input', role: 'user', turnId: base.turnId, createdAt: base.createdAt, status: 'complete', content: 'older context '.repeat(6000),
      } },
    }, {
      ...base, id: 'old_form', type: 'message.created', payload: { message: {
        id: 'question', role: 'assistant', turnId: base.turnId, createdAt: base.createdAt, status: 'complete', content: '', toolCalls: [form],
        toolRuns: [{ ...form, status: 'pending_approval', approvalStatus: 'pending', approvalId: 'approval', interruptedUserInput: true,
          userInput: { message: 'Which release?', requestedSchema: { type: 'object', properties: {} } } }],
      } },
    }]);
    const answer = 'Use release A17.';
    let answered = false;
    const summaries: string[] = [];
    const loop = new AgentLoop({
      threadStore: store, ids, eventBus: new InMemoryEventBus(), clock: systemClock, configStore: new ContextWindowConfigStore(16_000),
      modelClient: { stream: async function* (request): AsyncGenerator<ModelStreamEvent> {
        if (request.messages.some((message) => message.id === 'context_compaction_system')) {
          const history = request.messages.map((message) => message.content).join('\n');
          summaries.push(history);
          if (!answered) {
            answered = true;
            await store.appendEvents(thread.id, [{
              ...base, id: 'resolved', type: 'approval.resolved', payload: { approvalId: 'approval', messageId: 'question', decision: 'approve', source: 'user' },
            }, {
              ...base, id: 'recorded_reply', type: 'message.created', payload: { message: {
                id: 'answer', role: 'tool', turnId: base.turnId, createdAt: base.createdAt, status: 'complete', content: answer, toolName: form.name, toolCallId: form.id,
              } },
            }]);
          }
          yield { type: 'text_delta', text: history.includes(answer) ? answer : 'The question is pending.' };
        } else {
          yield { type: 'text_delta', text: 'Continued current turn.' };
        }
        yield { type: 'done', finishReason: 'stop' };
      } },
    });
    await loop.sendTurn(thread.id, { input: 'Continue working.' });
    expect(summaries[0]).not.toContain(answer);
    expect(summaries.at(-1)).toContain(answer);
    const saved = await store.getThread(thread.id);
    expect(saved?.turns?.at(-1)?.status).toBe('completed');
    expect(saved?.messages.find((message) => message.id === 'question')?.toolRuns?.[0]?.interruptedUserInput).toBeUndefined();
    expect((await store.listEvents(thread.id)).filter((event) => event.type === 'thread.context_compacted')).toHaveLength(1);
  });

  it.each(['manual', 'automatic'] as const)('records both failed summary attempts during %s compaction', async (mode) => {
    const ids = new RandomIdGenerator();
    const threadStore = createTestThreadStore(await mkDataDir(), systemClock, ids);
    const thread = await threadStore.createThread({ title: 'Failed compaction usage' });
    const messages: RuntimeMessage[] = ['older context '.repeat(10_000), 'Recent reply', 'Continue'].map((content, index) => ({
      id: `history_${index}`, role: index === 1 ? 'assistant' : 'user', content,
      createdAt: thread.createdAt, status: 'complete', turnId: 'history_turn',
    }));
    for (const message of messages) {
      await threadStore.appendEvent(thread.id, {
        id: ids.id('event'), threadId: thread.id, type: 'message.created',
        createdAt: message.createdAt, payload: { message },
      });
    }
    const usageStore = new CapturingUsageStore();
    const usages = [
      { inputTokens: 8_000, outputTokens: 4_096, totalTokens: 12_096 },
      { inputTokens: 7_904, outputTokens: 8_192, totalTokens: 16_096 },
    ];
    let attempts = 0;
    const loop = new AgentLoop({
      threadStore, ids, clock: systemClock, eventBus: new InMemoryEventBus(),
      configStore: new ContextWindowConfigStore(16_000),
      modelClient: new UsageTrackingModelClient({ stream: async function* (request): AsyncGenerator<ModelStreamEvent> {
        expect(request.messages.some((message) => message.id === 'context_compaction_system')).toBe(true);
        expect(request.maxOutputTokens).toBeLessThan(16_000);
        const usage = usages[attempts++]!;
        yield { type: 'text_delta', text: '{"summary":"Truncated summary' };
        yield { type: 'usage', usage };
        yield { type: 'token_count', usage };
        yield { type: 'done', finishReason: 'length' };
      } }, { clock: systemClock, recorder: usageStore }),
    });

    await expect(mode === 'manual'
      ? loop.compactThreadContext(thread.id)
      : loop.sendTurn(thread.id, { input: 'Continue after old history' }))
      .rejects.toThrow('original history was retained');

    const events = await threadStore.listEvents(thread.id, 0);
    const counts = events.filter((event) => event.type === 'token.count');
    const turnId = events.find((event) => event.type === 'thread.context_compacting')?.turnId;
    expect(events.find((event) => event.type === 'thread.context_compacting')?.payload.maxContextTokens).toBe(16_000);
    expect(attempts).toBe(2);
    expect(counts.map((event) => event.payload.usage)).toEqual(usages);
    expect(usageStore.records).toMatchObject(usages.map((usage) => ({ ...usage, threadId: thread.id, turnId, createdAt: expect.any(String) })));
    expect(counts.reduce((total, event) => total + (event.payload.usage.totalTokens ?? 0), 0)).toBe(28_192);
    expect(events.some((event) => event.type === 'thread.context_compacted')).toBe(false);
    const saved = await threadStore.getThread(thread.id);
    expect(saved?.messages.filter((message) => message.id.startsWith('history_'))).toEqual(messages);
    expect(saved?.turns?.find((turn) => turn.id === turnId)?.tokenCounts?.map((count) => count.usage)).toEqual(usages);
  });

  it('carries the original request through repeated mid-turn compactions and completes the tool chain', async () => {
    const ids = new RandomIdGenerator();
    const threadStore = createTestThreadStore(await mkDataDir(), systemClock, ids);
    const thread = await threadStore.createThread({ title: 'Repeated compaction handoff' });
    const input = 'Evaluate Feature architecture and keep the existing UI copy.';
    let compactions = 0;
    const requests: ModelRequest[] = [];
    const loop = new AgentLoop({
      threadStore, eventBus: new InMemoryEventBus(), clock: systemClock, ids,
      configStore: new ContextWindowConfigStore(32_000),
      modelClient: { stream: async function* (request): AsyncGenerator<ModelStreamEvent> {
        if (request.messages.some((message) => message.id === 'context_compaction_system')) {
          compactions += 1;
          yield { type: 'text_delta', text: JSON.stringify({ summary: 'Completed evidence remains verified.', decisions: ['Keep existing UI copy.'], open_items: ['Finish the architecture evaluation after remaining evidence.'] }) };
          yield { type: 'done', finishReason: 'stop' };
          return;
        }
        requests.push(request);
        if (requests.length <= 12) {
          yield { type: 'tool_calls', toolCalls: [{ id: `call_${requests.length}`, name: 'workspace_read_file', arguments: '{"path":"scope.ts"}' }] };
          yield { type: 'done', finishReason: 'tool_calls' };
        } else {
          yield { type: 'text_delta', text: 'Architecture evaluation completed from the collected evidence.' };
          yield { type: 'done', finishReason: 'stop' };
        }
      } },
      toolHost: { listTools: async () => [{ name: 'workspace_read_file', description: 'Read a file', inputSchema: { type: 'object' } }], runTool: async () => ({ content: 'evidence '.repeat(3000) }) },
    });
    await loop.sendTurn(thread.id, { input });
    expect(compactions).toBeGreaterThanOrEqual(2);
    expect(requests).toHaveLength(13);
    expect(requests.every((request) => request.messages.some((message) => message.role === 'user' && message.content === input))).toBe(true);
    expect(requests.filter((request) => request.messages.some((message) => message.contextCompaction)).every((request) =>
      request.stepSnapshot!.contextWindow!.estimatedTokens < request.stepSnapshot!.contextWindow!.autoCompactTokenLimit)).toBe(true);
    const saved = await threadStore.getThread(thread.id);
    expect(saved?.turns?.at(-1)?.status).toBe('completed');
    expect(saved?.messages.at(-1)?.content).toContain('Architecture evaluation completed');
  });
  it('uses the model client to compact context manually', async () => {
      const ids = new RandomIdGenerator();
      const threadStore = createTestThreadStore(await mkDataDir(), systemClock, ids);
      const thread = await threadStore.createThread({ title: 'Context compaction' });
      for (let index = 0; index < 12; index += 1) {
        await threadStore.appendEvent(thread.id, {
          id: ids.id('event'),
          threadId: thread.id,
          type: 'message.created',
          createdAt: `2026-06-26T00:00:${String(index).padStart(2, '0')}.000Z`,
          payload: {
            message: {
              id: `msg_${index}`,
              role: index % 2 ? 'assistant' : 'user',
              content: `message ${index}`,
              createdAt: `2026-06-26T00:00:${String(index).padStart(2, '0')}.000Z`,
              status: 'complete',
            },
          },
        });
      }
      const modelClient = new ContextCompactionModelClient();
      const loop = new AgentLoop({
        threadStore,
        modelClient,
        eventBus: new InMemoryEventBus(),
        clock: systemClock,
        ids,
        configStore: new DedicatedCompactionHooksConfigStore({
          PreCompact: [{
            matcher: 'manual',
            hooks: [{
              type: 'command',
              command: nodeEvalHook("let input = ''; process.stdin.on('data', (chunk) => input += chunk); process.stdin.on('end', () => { const payload = JSON.parse(input); if (payload.hook_event_name !== 'PreCompact' || payload.trigger !== 'manual') process.exit(1); process.stdout.write(JSON.stringify({ systemMessage: 'pre compact warning' })); });"),
              timeoutSec: 5,
            }],
          }],
          PostCompact: [{
            matcher: 'manual',
            hooks: [{
              type: 'command',
              command: nodeEvalHook("let input = ''; process.stdin.on('data', (chunk) => input += chunk); process.stdin.on('end', () => { const payload = JSON.parse(input); if (payload.hook_event_name !== 'PostCompact' || payload.trigger !== 'manual') process.exit(1); process.stdout.write(JSON.stringify({ systemMessage: 'post compact warning' })); });"),
              timeoutSec: 5,
            }],
          }],
          SessionStart: [{
            matcher: 'compact',
            hooks: [{
              type: 'command',
              command: nodeEvalHook("let input = ''; process.stdin.on('data', (chunk) => input += chunk); process.stdin.on('end', () => { const payload = JSON.parse(input); if (payload.source !== 'compact') process.exit(1); process.stdout.write('context from compact hook'); });"),
              timeoutSec: 5,
            }],
          }],
        }),
      });
  
      const compacted = await loop.compactThreadContext(thread.id);
      const events = await threadStore.listEvents(thread.id, 0);
      const compactingEvent = events.find((event) => event.type === 'thread.context_compacting');
      const compactedEvent = events.find((event) => event.type === 'thread.context_compacted');
      const compactTurnId = compactingEvent?.turnId;
  
      expect(modelClient.requests).toHaveLength(1);
      expect(modelClient.requests[0]).toMatchObject({
        model: 'background-summary-model',
        providerId: 'background-provider',
        maxOutputTokens: 8192,
        toolChoice: 'none',
      });
      expect(compactingEvent?.turnId).toBeTruthy();
      expect(compactedEvent?.turnId).toBe(compactingEvent?.turnId);
      expect(events).toContainEqual(expect.objectContaining({
        turnId: compactTurnId,
        type: 'turn.started',
        payload: expect.objectContaining({ taskKind: 'compact' }),
      }));
      expect(events).toContainEqual(expect.objectContaining({
        turnId: compactTurnId,
        type: 'turn.completed',
        payload: expect.objectContaining({ taskKind: 'compact' }),
      }));
      expect(events).toContainEqual(expect.objectContaining({
        type: 'hook.completed',
        payload: expect.objectContaining({
          eventName: 'PreCompact',
          matcher: 'manual',
          status: 'completed',
          entries: [{ kind: 'warning', text: 'pre compact warning' }],
        }),
      }));
      expect(events).toContainEqual(expect.objectContaining({
        type: 'hook.completed',
        payload: expect.objectContaining({
          eventName: 'PostCompact',
          matcher: 'manual',
          status: 'completed',
          entries: [{ kind: 'warning', text: 'post compact warning' }],
        }),
      }));
      const compactedSummary = compacted.messages.find((message) => message.contextCompaction);
      expect(compacted.messages.find((message) => message.id === 'msg_0')?.visibility).not.toBe('transcript');
      expect(compacted.messages.find((message) => message.id === 'msg_1')?.visibility).toBe('transcript');
      expect(compactedSummary?.contextCompaction?.triggerScopes).toEqual(['manual']);
      expect(compactedSummary?.turnId).toBe(compactedEvent?.turnId);
      expect(compactedSummary?.content).toContain('模型整理后的上下文摘要');
  
      await loop.sendTurn(thread.id, { input: 'continue after compact' });
      expect(modelClient.requests).toHaveLength(2);
      expect(modelClient.requests[1]?.messages.map((message) => message.content).join('\n')).toContain('context from compact hook');
    });

  it('keeps only the nearest reused-id tool transaction across a manual compaction boundary', async () => {
    const ids = new RandomIdGenerator();
    const threadStore = createTestThreadStore(await mkDataDir(), systemClock, ids);
    const thread = await threadStore.createThread({ title: 'Repeated tool id compaction' });
    const messages: RuntimeMessage[] = [
      {
        id: 'old_user',
        role: 'user',
        content: 'Inspect both files.',
        createdAt: '2026-06-26T00:10:00.000Z',
        status: 'complete',
      },
      {
        id: 'assistant_first',
        role: 'assistant',
        content: '',
        createdAt: '2026-06-26T00:10:01.000Z',
        status: 'complete',
        toolCalls: [{ id: 'call_0', name: 'read_file', arguments: '{"file_path":"one.txt"}' }],
      },
      {
        id: 'tool_first',
        role: 'tool',
        toolCallId: 'call_0',
        toolName: 'read_file',
        content: 'one',
        createdAt: '2026-06-26T00:10:02.000Z',
        status: 'complete',
      },
      {
        id: 'assistant_second',
        role: 'assistant',
        content: '',
        createdAt: '2026-06-26T00:10:03.000Z',
        status: 'complete',
        toolCalls: [{ id: 'call_0', name: 'read_file', arguments: '{"file_path":"two.txt"}' }],
      },
      {
        id: 'tool_second',
        role: 'tool',
        toolCallId: 'call_0',
        toolName: 'read_file',
        content: 'two',
        createdAt: '2026-06-26T00:10:04.000Z',
        status: 'complete',
      },
      ...Array.from({ length: 7 }, (_, index): RuntimeMessage => ({
        id: `recent_reused_${index}`,
        role: index % 2 ? 'assistant' : 'user',
        content: `recent ${index}`,
        createdAt: `2026-06-26T00:10:${String(index + 5).padStart(2, '0')}.000Z`,
        status: 'complete',
      })),
    ];
    for (const message of messages) {
      await threadStore.appendEvent(thread.id, {
        id: ids.id('event'),
        threadId: thread.id,
        type: 'message.created',
        createdAt: message.createdAt,
        payload: { message },
      });
    }
    const loop = new AgentLoop({
      threadStore,
      modelClient: new ContextCompactionModelClient(),
      eventBus: new InMemoryEventBus(),
      clock: systemClock,
      ids,
    });

    const compacted = await loop.compactThreadContext(thread.id);
    const summary = compacted.messages.find((message) => message.contextCompaction);

    expect(summary?.contextCompaction?.compactedMessageCount).toBe(2);
    expect(compacted.messages.find((message) => message.id === 'assistant_first')?.visibility).toBe('transcript');
    expect(compacted.messages.find((message) => message.id === 'tool_first')?.visibility).toBe('transcript');
    expect(compacted.messages.find((message) => message.id === 'assistant_second')?.visibility).not.toBe('transcript');
    expect(compacted.messages.find((message) => message.id === 'tool_second')?.visibility).not.toBe('transcript');
  });
  
  it('lets PreCompact hooks stop manual context compaction before the model call', async () => {
      const ids = new RandomIdGenerator();
      const threadStore = createTestThreadStore(await mkDataDir(), systemClock, ids);
      const thread = await threadStore.createThread({ title: 'PreCompact stop' });
      for (let index = 0; index < 12; index += 1) {
        await threadStore.appendEvent(thread.id, {
          id: ids.id('event'),
          threadId: thread.id,
          type: 'message.created',
          createdAt: `2026-06-26T00:01:${String(index).padStart(2, '0')}.000Z`,
          payload: {
            message: {
              id: `stop_msg_${index}`,
              role: index % 2 ? 'assistant' : 'user',
              content: `message ${index}`,
              createdAt: `2026-06-26T00:01:${String(index).padStart(2, '0')}.000Z`,
              status: 'complete',
            },
          },
        });
      }
      const modelClient = new ContextCompactionModelClient();
      const loop = new AgentLoop({
        threadStore,
        modelClient,
        eventBus: new InMemoryEventBus(),
        clock: systemClock,
        ids,
        configStore: new HooksConfigStore({
          PreCompact: [{
            matcher: 'manual',
            hooks: [{
              type: 'command',
              command: nodeEvalHook("process.stdout.write(JSON.stringify({ continue: false, stopReason: 'manual compact paused' }));"),
              timeoutSec: 5,
            }],
          }],
        }),
      });
  
      const compacted = await loop.compactThreadContext(thread.id);
      const events = await threadStore.listEvents(thread.id, 0);
  
      expect(modelClient.requests).toHaveLength(0);
      expect(compacted.messages.some((message) => message.contextCompaction)).toBe(false);
      expect(events.some((event) => event.type === 'thread.context_compacted')).toBe(false);
      expect(events).toContainEqual(expect.objectContaining({
        type: 'turn.completed',
        payload: expect.objectContaining({ taskKind: 'compact' }),
      }));
      expect(events).toContainEqual(expect.objectContaining({
        type: 'hook.completed',
        payload: expect.objectContaining({
          eventName: 'PreCompact',
          status: 'stopped',
          message: 'manual compact paused',
          entries: [{ kind: 'stop', text: 'manual compact paused' }],
        }),
      }));
    });
  
  it('registers manual context compaction as an active cancellable compact task', async () => {
      const ids = new RandomIdGenerator();
      const threadStore = createTestThreadStore(await mkDataDir(), systemClock, ids);
      const thread = await threadStore.createThread({ title: 'Cancellable context compaction' });
      for (let index = 0; index < 12; index += 1) {
        await threadStore.appendEvent(thread.id, {
          id: ids.id('event'),
          threadId: thread.id,
          type: 'message.created',
          createdAt: `2026-06-26T00:02:${String(index).padStart(2, '0')}.000Z`,
          payload: {
            message: {
              id: `cancel_compact_msg_${index}`,
              role: index % 2 ? 'assistant' : 'user',
              content: `message ${index}`,
              createdAt: `2026-06-26T00:02:${String(index).padStart(2, '0')}.000Z`,
              status: 'complete',
            },
          },
        });
      }
      const modelClient = new BlockingContextCompactionModelClient();
      const loop = new AgentLoop({
        threadStore,
        modelClient,
        eventBus: new InMemoryEventBus(),
        clock: systemClock,
        ids,
      });
  
      const compacting = loop.compactThreadContext(thread.id);
      await modelClient.started;
      const turnId = loop.activeTurnId(thread.id);
  
      expect(turnId).toBeTruthy();
      await expect(loop.cancelTurn(thread.id, turnId!)).resolves.toBe(true);
      await expect(compacting).rejects.toMatchObject({ name: 'AbortError' });
      expect(loop.activeTurnId(thread.id)).toBeNull();
  
      const events = await threadStore.listEvents(thread.id, 0);
      expect(events).toContainEqual(expect.objectContaining({
        turnId,
        type: 'turn.started',
        payload: expect.objectContaining({ taskKind: 'compact' }),
      }));
      expect(events).toContainEqual(expect.objectContaining({
        turnId,
        type: 'turn.cancelled',
        payload: expect.objectContaining({ taskKind: 'compact' }),
      }));
    });
  
  it('automatically compacts oversized context before the next model request', async () => {
      const ids = new RandomIdGenerator();
      const threadStore = createTestThreadStore(await mkDataDir(), systemClock, ids);
      const thread = await threadStore.createThread({ title: 'Automatic context compaction' });
      const oversizedHistory = 'older context '.repeat(90_000);
      for (let index = 0; index < 9; index += 1) {
        await threadStore.appendEvent(thread.id, {
          id: ids.id('event'),
          threadId: thread.id,
          type: 'message.created',
          createdAt: `2026-06-26T00:00:${String(index).padStart(2, '0')}.000Z`,
          payload: {
            message: {
              id: `msg_${index}`,
              role: index % 2 ? 'assistant' : 'user',
              content: index === 0 ? oversizedHistory : `recent message ${index}`,
              createdAt: `2026-06-26T00:00:${String(index).padStart(2, '0')}.000Z`,
              status: 'complete',
            },
          },
        });
      }
      const modelClient = new AutoCompactionModelClient();
      const loop = new AgentLoop({
        threadStore,
        modelClient,
        eventBus: new InMemoryEventBus(),
        clock: systemClock,
        ids,
      });
  
      await loop.sendTurn(thread.id, { input: 'continue after history' });
      const saved = await threadStore.getThread(thread.id);
      const events = await threadStore.listEvents(thread.id, 0);
      const compactedEvent = events.find((event) => event.type === 'thread.context_compacted' && event.turnId);
      const mainRequest = modelClient.requests.find((request) => request.stepSnapshot);
  
      const summaryRequests = modelClient.requests.filter((request) => request.toolChoice === 'none');
      expect(summaryRequests.length).toBeGreaterThan(0);
      expect(summaryRequests.every((request) => request.model === 'local-runtime-smoke')).toBe(true);
      expect(modelClient.requests.filter((request) => request.stepSnapshot)).toEqual([mainRequest]);
      expect(modelClient.requests.at(-1)).toBe(mainRequest);
      expect(events.some((event) => event.type === 'thread.context_compacting' && event.turnId)).toBe(true);
      expect(compactedEvent?.turnId).toBeTruthy();
      const savedCompactionSummary = saved?.messages.find((message) => message.contextCompaction);
      expect(saved?.messages.some((message) => message.id === 'msg_0' && message.visibility === 'transcript')).toBe(true);
      expect(savedCompactionSummary?.turnId).toBe(compactedEvent?.turnId);
      expect(savedCompactionSummary?.contextCompaction?.triggerScopes).toEqual(['total']);
      expect(savedCompactionSummary?.contextCompaction?.autoCompactTokenLimit).toBeGreaterThan(0);
      expect(savedCompactionSummary?.contextCompaction?.tokensUntilCompaction).toBeGreaterThan(0);
      expect(saved?.contextCompaction?.tokensUntilCompaction).toBe(savedCompactionSummary?.contextCompaction?.tokensUntilCompaction);
      expect(savedCompactionSummary?.content).toContain('<context_compaction_summary');
      expect(saved?.messages.some((message) => message.content === 'continue after history')).toBe(true);
      expect(mainRequest?.messages.some((message) => message.contextCompaction?.triggerScopes?.includes('total'))).toBe(true);
      expect(mainRequest?.stepSnapshot?.contextWindow).toMatchObject({
        compactionHash: expect.stringMatching(/^sha256:/),
        compactionSummaryMessageIds: [savedCompactionSummary?.id],
      });
      expect(mainRequest?.stepSnapshot?.contextWindow?.tokensUntilCompaction).toBeGreaterThan(0);
      expect(mainRequest?.stepSnapshot?.contextWindow?.tokensUntilCompaction).toBeLessThanOrEqual(savedCompactionSummary?.contextCompaction?.tokensUntilCompaction ?? 0);
      expect(mainRequest?.messages.map((message) => message.content).join('\n')).not.toContain(oversizedHistory.slice(0, 200));
    });
  
  it('uses the active model context window when deciding automatic compaction', async () => {
      const ids = new RandomIdGenerator();
      const threadStore = createTestThreadStore(await mkDataDir(), systemClock, ids);
      const thread = await threadStore.createThread({ title: 'Small window automatic context compaction' });
      const smallWindowHistory = 'older context '.repeat(6000);
      for (let index = 0; index < 3; index += 1) {
        await threadStore.appendEvent(thread.id, {
          id: ids.id('event'),
          threadId: thread.id,
          type: 'message.created',
          createdAt: `2026-06-26T00:00:${String(index).padStart(2, '0')}.000Z`,
          payload: {
            message: {
              id: `small_window_msg_${index}`,
              role: index % 2 ? 'assistant' : 'user',
              content: index === 0 ? smallWindowHistory : `recent message ${index}`,
              createdAt: `2026-06-26T00:00:${String(index).padStart(2, '0')}.000Z`,
              status: 'complete',
            },
          },
        });
      }
      const modelClient = new AutoCompactionModelClient();
      const loop = new AgentLoop({
        threadStore,
        modelClient,
        eventBus: new InMemoryEventBus(),
        clock: systemClock,
        ids,
        configStore: new DedicatedCompactionContextWindowConfigStore(16_000),
      });
  
      await loop.sendTurn(thread.id, { input: 'continue after small-window history' });
      const saved = await threadStore.getThread(thread.id);
      const events = await threadStore.listEvents(thread.id, 0);
      const compactingEvent = events.find((event) => event.type === 'thread.context_compacting' && event.turnId);
      const mainRequest = modelClient.requests.find((request) => request.stepSnapshot);
  
      expect(modelClient.requests.map((request) => request.model)).toEqual(['background-summary-model', 'local-runtime-smoke']);
      expect(modelClient.requests[0]).toMatchObject({
        providerId: 'background-provider',
      });
      expect(compactingEvent?.payload).toMatchObject({
        maxContextTokens: 16_000,
        maxContextTokensK: 16,
      });
      expect(saved?.messages.find((message) => message.contextCompaction)?.contextCompaction).toMatchObject({
        autoCompactTokenLimit: 13600,
        maxContextTokens: 16_000,
        maxContextTokensK: 16,
        tokensUntilCompaction: expect.any(Number),
        triggerScopes: ['total'],
      });
      expect(mainRequest?.messages.some((message) => message.contextCompaction?.maxContextTokens === 16_000)).toBe(true);
      expect(mainRequest?.stepSnapshot?.contextWindow).toMatchObject({
        autoCompactTokenLimit: 13600,
        maxContextTokens: 16_000,
        maxContextTokensK: 16,
        compactionHash: expect.stringMatching(/^sha256:/),
      });
      expect(mainRequest?.messages.map((message) => message.content).join('\n')).not.toContain(smallWindowHistory.slice(0, 200));
    });
  
  it.each([false, true])('resumes native history after reopening on another provider (delete archived source: %s)', async (deleteSource) => {
      const ids = new RandomIdGenerator();
      const dataDir = await mkDataDir();
      const threadStore = createTestThreadStore(dataDir, systemClock, ids);
      const thread = await threadStore.createThread({ title: 'Remote automatic context compaction' });
      const smallWindowHistory = 'remote older context '.repeat(6000);
      for (let index = 0; index < 3; index += 1) {
        await threadStore.appendEvent(thread.id, {
          id: ids.id('event'),
          threadId: thread.id,
          type: 'message.created',
          createdAt: `2026-06-26T00:03:${String(index).padStart(2, '0')}.000Z`,
          payload: {
            message: {
              id: `remote_compact_msg_${index}`,
              role: index % 2 ? 'assistant' : 'user',
              content: index === 0 ? smallWindowHistory : `recent remote message ${index}`,
              createdAt: `2026-06-26T00:03:${String(index).padStart(2, '0')}.000Z`,
              status: 'complete',
            },
          },
        });
      }
      const modelClient = new RemoteCompactionModelClient();
      const usageStore = new CapturingUsageStore();
      const loop = new AgentLoop({
        threadStore,
        modelClient: new UsageTrackingModelClient(modelClient, { clock: systemClock, recorder: usageStore }),
        eventBus: new InMemoryEventBus(),
        clock: systemClock,
        ids,
        configStore: new NativeContextWindowConfigStore(16_000),

      });
  
      await loop.sendTurn(thread.id, { input: 'continue after remote compaction' });
      const saved = await threadStore.getThread(thread.id);
      const events = await threadStore.listEvents(thread.id, 0);
      const mainRequest = modelClient.requests.find((request) => request.stepSnapshot);
  
      expect(modelClient.compactRequests).toHaveLength(1);
      expect(modelClient.compactRequests[0]).toMatchObject({
        model: 'local-runtime-smoke',
        providerId: 'test',
      });
      expect(modelClient.compactRequests[0].messages.map((message) => message.content).join('\n')).toContain(smallWindowHistory.slice(0, 200));
      expect(modelClient.requests.map((request) => request.model)).toEqual(['local-runtime-smoke']);
      expect(saved?.messages.find((message) => message.contextCompaction)?.contextCompaction).toMatchObject({
        source: 'remote',
        triggerScopes: ['total'],
      });
      expect(mainRequest?.stepSnapshot?.contextWindow).toMatchObject({
        compactionHash: expect.stringMatching(/^sha256:/),
        compactionSummaryMessageIds: [expect.any(String)],
      });
      expect(events.filter((event) => event.type === 'token.count')).toMatchObject([
        {
          payload: {
            usage: {
              provider: 'openai-responses',
              model: 'gpt-compact',
              inputTokens: 10,
              outputTokens: 2,
              totalTokens: 12,
            },
          },
        },
      ]);
      expect(usageStore.records).toMatchObject([
        {
          threadId: thread.id,
          provider: 'openai-responses',
          model: 'gpt-compact',
          inputTokens: 10,
          outputTokens: 2,
          totalTokens: 12,
          source: 'compaction',
        },
        { source: 'conversation', result: 'success' },
      ]);
      expect(mainRequest?.messages.some((message) => message.contextCompaction?.nativeSourceMessageIds?.includes('remote_compact_msg_0'))).toBe(true);
      expect(mainRequest?.messages.map((message) => message.content).join('\n')).not.toContain(smallWindowHistory.slice(0, 200));
      if (deleteSource) await threadStore.deleteMessages(thread.id, { messageIds: ['remote_compact_msg_0'] });
      await threadStore.close();
      const reopened = createTestThreadStore(dataDir, systemClock, ids);
      const nextLoop = new AgentLoop({
        threadStore: reopened, modelClient, ids, clock: systemClock, eventBus: new InMemoryEventBus(),
        configStore: new ContextWindowConfigStore(256_000),
      });
      await nextLoop.sendTurn(thread.id, { input: 'Continue with the replacement provider' });
      const resumed = modelClient.requests.at(-1)!;
      expect(resumed.messages.find((message) => message.id === 'remote_compact_msg_0')?.content).toBe(deleteSource ? undefined : smallWindowHistory);
      expect(resumed.messages.find((message) => message.id === 'remote_compact_msg_2')?.content).toBe('recent remote message 2');
      expect(resumed.messages.some((message) => message.contextCompaction?.nativeSourceMessageIds)).toBe(false);
      expect(modelClient.compactRequests).toHaveLength(1);
    });
  
  it('bounds oversized tool results during a long tool chain without context compaction', async () => {
      const toolCallBatches = 5;
      const ids = new RandomIdGenerator();
      const threadStore = createTestThreadStore(await mkDataDir(), systemClock, ids);
      const thread = await threadStore.createThread({ title: 'Mid-turn context compaction', projectId: 'project_1' });
      const modelClient = new LongToolChainCompactionModelClient(toolCallBatches);
      const toolHost = new LateLargeToolResultHost(toolCallBatches);
      const loop = new AgentLoop({
        threadStore,
        modelClient,
        eventBus: new InMemoryEventBus(),
        clock: systemClock,
        ids,
        toolHost,
      });
  
      await loop.sendTurn(thread.id, { input: 'read the huge generated report' });
      const saved = await threadStore.getThread(thread.id);
      const events = await threadStore.listEvents(thread.id, 0);
      const mainRequests = modelClient.requests.filter((request) => request.stepSnapshot);
      const followUpRequest = mainRequests.at(-1)!;
  
      // 输出预算在源头裁剪超大工具结果,上下文不再溢出,因此不触发 mid-turn 压缩。
      expect(modelClient.requests.map((request) => request.model)).toEqual([
        ...Array.from({ length: toolCallBatches + 1 }, () => 'local-runtime-smoke'),
      ]);
      expect(toolHost.calls).toHaveLength(toolCallBatches);
      expect(events.some((event) => event.type === 'thread.context_compacted' && event.turnId)).toBe(false);
      expect(events.some((event) => event.type === 'thread.context_compacting' && event.turnId)).toBe(false);
      // 超大结果以截断信封进入模型上下文:头部保留、中部省略、完整文本不落盘。
      const truncatedToolMessage = followUpRequest.messages.find((message) =>
        message.role === 'tool' && message.content.includes('Warning: tool output was truncated.'));
      expect(truncatedToolMessage).toBeTruthy();
      expect(truncatedToolMessage?.content).toContain('original_estimated_tokens:');
      expect(followUpRequest.messages.map((message) => message.content).join('\n')).toContain('BEGIN_HUGE_TOOL_OUTPUT');
      expect(followUpRequest.messages.map((message) => message.content).join('\n')).not.toContain(toolHost.largeContent);
      const savedToolMessages = saved?.messages.filter((message) => message.role === 'tool') ?? [];
      expect(savedToolMessages.at(-1)?.content).toContain('Warning: tool output was truncated.');
      expect(saved?.messages.at(-1)?.content).toContain('Final answer after summarized tool result.');
    });
  
  it('lets PreCompact hooks stop automatic compaction and complete the turn without model calls', async () => {
      const ids = new RandomIdGenerator();
      const threadStore = createTestThreadStore(await mkDataDir(), systemClock, ids);
      const thread = await threadStore.createThread({ title: 'Automatic context compaction stop' });
      const oversizedHistory = 'older context '.repeat(90_000);
      for (let index = 0; index < 9; index += 1) {
        await threadStore.appendEvent(thread.id, {
          id: ids.id('event'),
          threadId: thread.id,
          type: 'message.created',
          createdAt: `2026-06-26T00:02:${String(index).padStart(2, '0')}.000Z`,
          payload: {
            message: {
              id: `auto_stop_msg_${index}`,
              role: index % 2 ? 'assistant' : 'user',
              content: index === 0 ? oversizedHistory : `recent message ${index}`,
              createdAt: `2026-06-26T00:02:${String(index).padStart(2, '0')}.000Z`,
              status: 'complete',
            },
          },
        });
      }
      const modelClient = new AutoCompactionModelClient();
      const loop = new AgentLoop({
        threadStore,
        modelClient,
        eventBus: new InMemoryEventBus(),
        clock: systemClock,
        ids,
        configStore: new HooksConfigStore({
          PreCompact: [{
            matcher: 'auto',
            hooks: [{
              type: 'command',
              command: nodeEvalHook("process.stdout.write(JSON.stringify({ continue: false, stopReason: 'auto compact paused' }));"),
              timeoutSec: 5,
            }],
          }],
        }),
      });
  
      await loop.sendTurn(thread.id, { input: 'continue after history' });
      const saved = await threadStore.getThread(thread.id);
      const events = await threadStore.listEvents(thread.id, 0);
  
      expect(modelClient.requests).toHaveLength(0);
      expect(events.some((event) => event.type === 'thread.context_compacted')).toBe(false);
      expect(saved?.messages.map((message) => message.role).slice(-2)).toEqual(['user', 'assistant']);
      expect(saved?.messages.at(-1)?.content).toBe('auto compact paused');
      expect(events).toContainEqual(expect.objectContaining({
        type: 'hook.completed',
        payload: expect.objectContaining({
          eventName: 'PreCompact',
          matcher: 'auto',
          status: 'stopped',
          message: 'auto compact paused',
        }),
      }));
    });
  
  it('keeps tools available until the model ends a long tool chain', async () => {
      const toolCallBatches = 5;
      const ids = new RandomIdGenerator();
      const threadStore = createTestThreadStore(await mkDataDir(), systemClock, ids);
      const thread = await threadStore.createThread({ title: 'Long tool chain', projectId: 'project_1' });
      const modelClient = new LongToolChainModelClient(toolCallBatches);
      const toolHost = new CapturingToolHost();
      const loop = new AgentLoop({
        threadStore,
        modelClient,
        eventBus: new InMemoryEventBus(),
        clock: systemClock,
        ids,
        toolHost,
      });
  
      await loop.sendTurn(thread.id, { input: 'keep inspecting files' });
      const saved = await threadStore.getThread(thread.id);
      const events = await threadStore.listEvents(thread.id, 0);
  
      expect(events.some((event) => event.type === 'runtime.error')).toBe(false);
      expect(events.some((event) => event.type === 'turn.completed')).toBe(true);
      expect(modelClient.requests).toHaveLength(toolCallBatches + 1);
      expect(modelClient.requests.every((request) => request.toolChoice !== 'none')).toBe(true);
      expect(modelClient.requests.every((request) => request.tools?.some((tool) => tool.name === 'workspace_read_file'))).toBe(true);
      expect(modelClient.requests.every((request) => (request.stepSnapshot?.contextWindow?.toolDefinitionTokens ?? 0) > 0)).toBe(true);
      expect(toolHost.calls).toHaveLength(toolCallBatches);
      expect(events.some((event) =>
        event.type === 'tool.completed'
        && event.payload.status === 'error'
        && event.payload.content.includes('budget')
      )).toBe(false);
      expect(saved?.messages.at(-1)?.content).toBe('Final answer after the available tool results.');
      expect(saved?.messages.at(-1)?.status).toBe('complete');
    }, longAgentLoopTestTimeoutMs);
});

class DedicatedCompactionHooksConfigStore extends HooksConfigStore {
  override async getConfig(): Promise<RuntimeConfigState> {
    return withDedicatedCompactionModel(await super.getConfig());
  }
}

class DedicatedCompactionContextWindowConfigStore extends ContextWindowConfigStore {
  override async getConfig(): Promise<RuntimeConfigState> {
    return withDedicatedCompactionModel(await super.getConfig());
  }
}

function withDedicatedCompactionModel(config: RuntimeConfigState): RuntimeConfigState {
  return {
    ...config,
    providers: [
      ...config.providers,
      {
        id: 'background-provider',
        name: 'Background provider',
        provider: 'openai-compatible',
        baseUrl: 'https://background.example/v1',
        enabled: true,
        apiKeySet: true,
        apiKeyPreview: '***',
        models: [{
          id: 'background-summary-model',
          name: 'Background summary model',
          code: 'background-summary-model',
          enabled: true,
          maxOutputTokens: 8_192,
          thinkingEnabled: false,
          thinkingEfforts: [],
        }],
      },
    ],
    taskModels: {
      ...(config.taskModels ?? {}),
      contextCompaction: {
        providerId: 'background-provider',
        modelId: 'background-summary-model',
      },
    },
  };
}

class NativeContextWindowConfigStore extends ContextWindowConfigStore {
  override async getConfig(): Promise<RuntimeConfigState> {
    const config = await super.getConfig();
    config.providers[0]!.provider = 'openai-responses';
    return config;
  }
}
