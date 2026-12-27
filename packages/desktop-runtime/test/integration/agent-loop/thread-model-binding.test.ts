import type { RuntimeConfigState } from '@setsuna-desktop/contracts';
import { describe, expect, it, vi } from 'vitest';
import { InMemoryEventBus } from '../../../src/adapters/event/in-memory-event-bus.js';
import { RandomIdGenerator } from '../../../src/adapters/id/random-id-generator.js';
import { AgentLoop } from '../../../src/loop/core/agent-loop.js';
import { effectiveRuntimeThreadModelBinding } from '../../../src/loop/core/runtime-thread-model.js';
import { systemClock } from '../../../src/ports/clock.js';
import { createTestThreadStore } from '../../support/thread-store.js';
import { createGoalEnabledAgentLoop } from '../../support/agent-loop/goal-feature.js';
import {
  MemoryCapturingModelClient,
  mkDataDir,
  TestConfigStore,
  waitForModelRequestCount,
  waitForTurnCompleted,
} from '../../support/agent-loop/shared.js';
import { SteerableModelClient } from '../../support/agent-loop/steering-mailbox.js';

describe('agent loop thread model binding', () => {
  async function createLegacyThread() {
    const ids = new RandomIdGenerator();
    const dataDir = await mkDataDir();
    const threadStore = createTestThreadStore(dataDir, systemClock, ids);
    const thread = await threadStore.createThread({ title: 'Legacy model binding' });
    await threadStore.appendEvent(thread.id, {
      id: ids.id('event'),
      threadId: thread.id,
      turnId: 'legacy_turn',
      type: 'message.created',
      createdAt: systemClock.now().toISOString(),
      payload: {
        message: {
          id: 'legacy_assistant',
          turnId: 'legacy_turn',
          role: 'assistant',
          content: 'Legacy response.',
          createdAt: systemClock.now().toISOString(),
          status: 'streaming',
        },
      },
    });
    await threadStore.appendEvent(thread.id, {
      id: ids.id('event'),
      threadId: thread.id,
      turnId: 'legacy_turn',
      type: 'message.completed',
      createdAt: systemClock.now().toISOString(),
      payload: {
        messageId: 'legacy_assistant',
        providerMetadata: {
          schemaVersion: 2,
          source: {
            providerId: 'provider-a',
            providerKind: 'anthropic',
            model: 'model-a-code',
            endpointFingerprint: 'a'.repeat(64),
          },
          anthropic: {
            contentBlocks: [{ type: 'text', text: 'Legacy response.' }],
          },
        },
      },
    });
    return { dataDir, ids, threadStore, thread };
  }

  it('resumes and steers a reopened legacy conversation without copying its entire request history', async () => {
    const { dataDir, ids, threadStore: original, thread } = await createLegacyThread();
    const threadId = thread.id;
    const createdAt = systemClock.now().toISOString();
    const turnId = 'follow_up';
    const snapshot = {
      threadId, turnId, threadLastSeq: 6, conversationMessageIds: ['legacy_assistant', 'question'],
      messageIds: ['synthetic', 'legacy_assistant', 'question'], selectedSkills: [], toolNames: [],
      mcpServerKeys: [], mcpServerCount: 0, featureKeys: [], permissionProfile: 'workspace-write' as const,
      worldState: { threadMessageCount: 2, threadUpdatedAt: createdAt },
    };
    await original.appendEvents(threadId, [
      { id: 'legacy_end', threadId, turnId: 'legacy_turn', createdAt, type: 'turn.completed', payload: {} },
      { id: 'follow_start', threadId, turnId, createdAt, type: 'turn.started', payload: { input: 'Continue' } },
      { id: 'follow_input', threadId, turnId, createdAt, type: 'message.created', payload: {
        message: { id: 'question', turnId, role: 'user', content: 'Continue', createdAt, status: 'complete' },
      } },
      { id: 'follow_step', threadId, turnId, createdAt, type: 'turn.step_snapshot', payload: { snapshot } },
      { id: 'follow_end', threadId, turnId, createdAt, type: 'turn.completed', payload: {} },
    ]);
    await original.close();
    const threadStore = createTestThreadStore(dataDir, systemClock, ids);
    const modelClient = new SteerableModelClient();
    const loop = createGoalEnabledAgentLoop({
      threadStore, modelClient, eventBus: new InMemoryEventBus(), clock: systemClock, ids,
      configStore: new TestConfigStore(modelConfig()),
    });
    // A full archival read materializes every historical step's message ID lists.
    const archiveRead = vi.spyOn(threadStore, 'getThread');
    try {
      const started = await loop.startTurn(threadId, { input: 'Resume this conversation' });
      await waitForModelRequestCount(modelClient, 1);
      const queued = await loop.queueTurnInput(threadId, { input: 'Change direction', clientId: 'guide' });
      await expect(loop.sendQueuedTurnInputNow(threadId, queued.queuedInputId)).resolves.toMatchObject({
        disposition: 'steered', turnId: started.turnId,
      });
      modelClient.releaseFirstResponse();
      await waitForTurnCompleted(threadStore, threadId, started.turnId!);
      expect(modelClient.requests.map(request => request.model)).toEqual(['model-a-code', 'model-a-code']);
      expect(modelClient.requests[1]?.messages.filter(message => message.clientId === 'guide')).toHaveLength(1);
      expect(archiveRead).not.toHaveBeenCalled();
    } finally {
      modelClient.releaseFirstResponse();
      await loop.shutdown();
      archiveRead.mockRestore();
    }
    const saved = await threadStore.getThread(threadId);
    expect(saved?.queuedTurnInputs).toEqual([]);
    expect(saved?.turns?.find(turn => turn.id === turnId)?.stepSnapshots?.[0]?.snapshot).toEqual(snapshot);
  });

  it('persists a legacy inferred binding before clearing its provider evidence', async () => {
    const { ids, threadStore, thread } = await createLegacyThread();
    const config = modelConfig();
    const legacyThread = await threadStore.getThread(thread.id);
    expect(legacyThread?.messages.find((message) => message.id === 'legacy_assistant')?.providerMetadata?.source).toEqual({
      providerId: 'provider-a',
      providerKind: 'anthropic',
      model: 'model-a-code',
      endpointFingerprint: 'a'.repeat(64),
    });
    expect(legacyThread && effectiveRuntimeThreadModelBinding(config, legacyThread)).toEqual({
      providerId: 'provider-a',
      modelId: 'model-a',
      modelCode: 'model-a-code',
    });
    const modelClient = new MemoryCapturingModelClient();
    const loop = new AgentLoop({
      threadStore,
      modelClient,
      eventBus: new InMemoryEventBus(),
      clock: systemClock,
      ids,
      configStore: new TestConfigStore(config),
    });

    const cleared = await loop.clearThreadContext(thread.id);
    const bindingEvent = (await threadStore.listEvents(thread.id, 0)).find((event) => (
      event.type === 'thread.updated' && event.payload.modelBinding
    ));

    expect(cleared.messages).toEqual([]);
    expect(cleared.modelBinding).toEqual({
      providerId: 'provider-a',
      modelId: 'model-a',
      modelCode: 'model-a-code',
    });
    expect(bindingEvent).toMatchObject({
      type: 'thread.updated',
      payload: { modelBinding: cleared.modelBinding },
    });
    const switched = await threadStore.updateThread(thread.id, {
      modelBinding: {
        providerId: 'provider-b',
        modelId: 'model-b',
        modelCode: 'model-b-code',
      },
    });
    expect(switched.modelBinding).toEqual({
      providerId: 'provider-b',
      modelId: 'model-b',
      modelCode: 'model-b-code',
    });

    await loop.sendTurn(thread.id, {
      input: 'Use the thread model selected after clearing context.',
    });
    expect(modelClient.requests[0]).toMatchObject({
      model: 'model-b-code',
      providerId: 'provider-b',
    });
  });
});

function modelConfig(): RuntimeConfigState {
  return {
    configPath: '/tmp/config.json',
    dataPath: '/tmp',
    storagePath: '/tmp/memories',
    activeProviderId: 'provider-b',
    providers: [
      provider('provider-a', 'model-a', 'model-a-code', 'anthropic'),
      provider('provider-b', 'model-b', 'model-b-code', 'openai-responses'),
    ],
    globalPrompt: '',
    setsunaStyle: 'developer',
    approvalPolicy: 'on-request',
    permissionProfile: 'workspace-write',
  };
}

function provider(
  id: string,
  modelId: string,
  modelCode: string,
  kind: RuntimeConfigState['providers'][number]['provider'],
): RuntimeConfigState['providers'][number] {
  return {
    id,
    name: id,
    provider: kind,
    baseUrl: `https://${id}.example.test`,
    enabled: true,
    apiKeySet: true,
    apiKeyPreview: '***',
    models: [{
      id: modelId,
      name: modelId,
      code: modelCode,
      enabled: true,
      maxOutputTokens: 4_096,
      thinkingEnabled: false,
      thinkingEfforts: [],
    }],
  };
}
