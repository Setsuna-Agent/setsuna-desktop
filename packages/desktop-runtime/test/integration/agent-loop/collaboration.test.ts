import type { ModelStreamEvent, RuntimeConfigInput } from '@setsuna-desktop/contracts';
import { describe, expect, it, vi } from 'vitest';
import { InMemoryApprovalGate } from '../../../src/adapters/approval/in-memory-approval-gate.js';
import { InMemoryEventBus } from '../../../src/adapters/event/in-memory-event-bus.js';
import { RandomIdGenerator } from '../../../src/adapters/id/random-id-generator.js';
import { FileConfigStore } from '../../../src/adapters/store/file-config-store.js';
import { createTestThreadStore } from '../../support/thread-store.js';
import { AgentLoop } from '../../../src/loop/core/agent-loop.js';
import { systemClock } from '../../../src/ports/clock.js';
import type { ModelClient } from '../../../src/ports/model-client.js';
import {
  CollaborationJoinModelClient,
  CollaborationToolModelClient,
  MultiAgentConfigStore,
  bindTestCollaborationFeature,
} from '../../support/agent-loop/collaboration.js';
import {
  mkDataDir,
  SingleToolCallModelClient,
  waitForApprovalToolRun,
  waitForTestState,
  waitForTurnCancelled,
  waitForTurnCompleted
} from '../../support/agent-loop/shared.js';

describe('agent loop collaboration tools', () => {
  it('delegates across child threads by default without an explicit collaboration flag', async () => {
      const ids = new RandomIdGenerator();
      const threadStore = createTestThreadStore(await mkDataDir(), systemClock, ids);
      const parent = await threadStore.createThread({ title: 'Parent collaboration loop', projectId: 'project_1' });
      const modelClient = new CollaborationToolModelClient();
      const loop = new AgentLoop({
        threadStore,
        modelClient,
        eventBus: new InMemoryEventBus(),
        clock: systemClock,
        ids,
        configStore: new MultiAgentConfigStore(),
      });
      bindTestCollaborationFeature(loop, threadStore);
  
      await loop.sendTurn(parent.id, { input: 'coordinate child agent work' });
  
      const children = await threadStore.listThreads({ includeArchived: true, parentThreadId: parent.id });
      const child = children[0] ? await threadStore.getThread(children[0].id) : null;
      const parentEvents = await threadStore.listEvents(parent.id, 0);
      const childEvents = child ? await threadStore.listEvents(child.id, 0) : [];
  
      expect(child).toMatchObject({ parentThreadId: parent.id, projectId: 'project_1' });
      expect(parentEvents.filter((event) => event.type === 'item.completed').map((event) => event.payload.item.kind)).toEqual(expect.arrayContaining([
        'collab_tool_call',
      ]));
      expect(parentEvents.filter((event) => event.type === 'tool.completed').map((event) => event.payload.toolName)).toEqual([
        'spawn_agent',
        'send_input',
        'resume_agent',
        'wait',
        'close_agent',
      ]);
      expect(childEvents.filter((event) => event.type === 'mailbox.delivered').map((event) => event.payload.deliveryMode)).toEqual([
        'queue_only',
      ]);
      expect(childEvents.filter((event) => event.type === 'turn.started').map((event) => event.payload.taskKind)).toEqual([
        'subagent',
        'subagent',
      ]);
      const childRequests = modelClient.requests.filter((request) => request.messages.some((message) => (
        message.content === 'Inspect auth as child' || message.content.includes('<mailbox_message')
      )));
      expect(childRequests).toHaveLength(2);
      expect(childRequests.every((request) => (request.tools ?? []).every((tool) => tool.name === 'send_input'))).toBe(true);
      expect(childRequests.every((request) => request.messages.every((message) => message.id !== 'desktop_collaboration_mode'))).toBe(true);
      expect(child?.messages.some((message) => message.role === 'assistant' && message.content.includes('Child resumed with mailbox.'))).toBe(true);
      const waitResultMessage = modelClient.requests
        .flatMap((request) => request.messages)
        .find((message) => message.role === 'tool' && message.toolName === 'wait');
      expect(waitResultMessage?.content).toContain('Child resumed with mailbox.');
      expect((await threadStore.getThread(parent.id))?.messages.at(-1)?.content).toBe('Parent completed collaboration.');
    });
  
  async function setupDispatchApproval(modelClient: ModelClient, config: RuntimeConfigInput) {
    const dataDir = await mkDataDir();
    const configStore = new FileConfigStore(dataDir);
    await configStore.saveConfig(config);
    const ids = new RandomIdGenerator();
    const threadStore = createTestThreadStore(dataDir, systemClock, ids);
    const parent = await threadStore.createThread({ title: 'Manual collaboration' });
    const approvalGate = new InMemoryApprovalGate(systemClock, ids);
    const loop = new AgentLoop({
      threadStore, modelClient, approvalGate, ids, clock: systemClock, eventBus: new InMemoryEventBus(),
      configStore,
    });
    bindTestCollaborationFeature(loop, threadStore);
    return { parent, loop, threadStore, approvalGate, configStore };
  }

  it('honors a human refusal when automatic delegation is switched off during model generation', async () => {
    // The target is still visible to the approver when the prompt exceeds the tool argument preview limit.
    const prompt = 'Inspect independently. '.repeat(100).trim();
    const modelClient = new SingleToolCallModelClient({
      id: 'attempt_spawn', name: 'spawn_agent', arguments: JSON.stringify({ prompt, role: 'worker', name: 'Mika' }),
    });
    const { parent, loop, threadStore, approvalGate, configStore } = await setupDispatchApproval(modelClient, {
      features: { multi_agent: true }, approvalReviewer: 'automatic',
    });
    const review = vi.fn(async () => ({ assessment: { status: 'allowed' as const, rationale: 'Allowed' } }));
    loop.bindApprovalReviewControl({ available: true, review });
    const stream = modelClient.stream.bind(modelClient);
    vi.spyOn(modelClient, 'stream').mockImplementationOnce(async function* (request) {
      await configStore.saveConfig({ features: { multi_agent: false, multi_agent_v2: true } });
      yield* stream(request);
    });
    try {
      const { turnId } = await loop.startTurn(parent.id, { input: 'Inspect this task' });
      const request = await approvalGate.waitForPendingApproval();
      expect(modelClient.requests[0].tools?.some((tool) => tool.name === 'spawn_agent')).toBe(true);
      const pending = await waitForApprovalToolRun(threadStore, parent.id, request.id);
      expect(pending).toMatchObject({
        status: 'pending_approval', approvalReviewer: 'user', approvalReason: prompt,
        availableApprovalDecisions: [{ type: 'approve' }, { type: 'reject' }],
      });
      expect(JSON.parse(pending!.argumentsPreview!)).toMatchObject({ role: 'worker', name: 'Mika' });
      expect(await threadStore.listThreads({ parentThreadId: parent.id })).toEqual([]);
      await approvalGate.answerApproval(request.id, { decision: 'reject' });
      await waitForTurnCompleted(threadStore, parent.id, turnId!);
      expect(await threadStore.listThreads({ parentThreadId: parent.id })).toEqual([]);
      expect(modelClient.requests[1].messages.find((message) => message.toolCallId === 'attempt_spawn')).toMatchObject({ role: 'tool', status: 'error' });
      expect((await threadStore.getThread(parent.id))?.messages.at(-1)?.content).toBe('tool handled');
      expect(review).not.toHaveBeenCalled();
    } finally {
      await loop.shutdown();
      await threadStore.close();
    }
  });

  it.each(['approve', 'reject', 'cancel'] as const)('handles two independent spawns with one %s decision', async (decision) => {
    let firstResponse = true;
    const modelClient: ModelClient = { async *stream(): AsyncGenerator<ModelStreamEvent> {
      if (firstResponse) {
        firstResponse = false;
        yield { type: 'tool_calls', toolCalls: [
          { id: 'inspect', name: 'spawn_agent', arguments: '{"prompt":"Inspect the files","name":"Mika"}' },
          { id: 'invalid', name: 'resume_agent', arguments: '{"thread_id":"missing","content":"Unrelated task"}' },
          { id: 'profiles', name: 'list_agent_profiles', arguments: '{}' },
          { id: 'verify', name: 'spawn_agent', arguments: '{"prompt":"Verify the configuration","name":"Mika"}' },
        ] };
        yield { type: 'done', finishReason: 'tool_calls' };
        return;
      }
      yield { type: 'text_delta', text: 'Done.' };
      yield { type: 'done', finishReason: 'stop' };
    } };
    const { parent, loop, threadStore, approvalGate, configStore } = await setupDispatchApproval(modelClient, { features: { multi_agent: false } });
    try {
      const { turnId } = await loop.startTurn(parent.id, { input: 'Inspect and verify independently' });
      const request = await approvalGate.waitForPendingApproval();
      const pending = await waitForApprovalToolRun(threadStore, parent.id, request.id);
      expect(JSON.parse(pending!.argumentsPreview!)).toMatchObject({ dispatches: [
        { toolCallId: 'inspect', task: 'Inspect the files', target: { name: 'Mika' } },
        { toolCallId: 'verify', task: 'Verify the configuration', target: { name: 'Mika' } },
      ] });
      expect(await threadStore.listThreads({ parentThreadId: parent.id })).toHaveLength(0);
      if (decision === 'cancel') {
        await loop.cancelTurn(parent.id, turnId!);
        await waitForTurnCancelled(threadStore, parent.id);
      } else {
        // Changing defaults for future work cannot undo an explicit refusal for a listed sibling.
        if (decision === 'reject') await configStore.saveConfig({ features: { multi_agent: true } });
        await approvalGate.answerApproval(request.id, { decision });
        await waitForTurnCompleted(threadStore, parent.id, turnId!);
      }
      const events = await threadStore.listEvents(parent.id);
      expect(events.filter((event) => event.type === 'approval.requested')).toHaveLength(1);
      expect(events.filter((event) => event.type === 'approval.resolved')).toHaveLength(1);
      expect(await threadStore.listThreads({ parentThreadId: parent.id })).toHaveLength(decision === 'approve' ? 2 : 0);
      const parentHistory = await threadStore.getThread(parent.id);
      const recorded = parentHistory?.messages.flatMap((message) => message.toolRuns ?? []).find((run) => run.approvalId === request.id);
      expect(recorded).toMatchObject({
        approvalStatus: { approve: 'approved', reject: 'rejected', cancel: 'cancelled' }[decision],
        approvalArgumentsPreview: request.argumentsPreview,
      });
      if (decision !== 'cancel') {
        const status = decision === 'approve' ? 'success' : 'rejected';
        expect(events.filter((event) => event.type === 'tool.completed').map(({ payload }) => [payload.toolCallId, payload.status])).toEqual([
          ['inspect', status], ['invalid', 'error'], ['profiles', 'success'], ['verify', status],
        ]);
      }
    } finally {
      await loop.shutdown();
      await threadStore.close();
    }
  });

  it('requires fresh approval for a later model response under full access, even with the legacy flag', async () => {
    const modelClient = new CollaborationToolModelClient();
    const stream = modelClient.stream.bind(modelClient);
    vi.spyOn(modelClient, 'stream').mockImplementation(async function* (request) {
      for await (const event of stream(request)) {
        if (event.type === 'tool_calls' && event.toolCalls.some((call) => call.name === 'resume_agent')) {
          yield { ...event, toolCalls: [...event.toolCalls, { id: 'extra', name: 'spawn_agent', arguments: '{"prompt":"Check the change"}' }] };
        } else yield event;
      }
    });
    const { parent, loop, threadStore, approvalGate } = await setupDispatchApproval(modelClient, {
      features: { multi_agent_v2: false }, approvalPolicy: 'full', permissionProfile: 'danger-full-access',
    });
    try {
      const { turnId } = await loop.startTurn(parent.id, { input: 'Coordinate child agent work' });
      const spawn = await approvalGate.waitForPendingApproval();
      expect(spawn.toolName).toBe('spawn_agent');
      expect(modelClient.requests[0].tools?.some((tool) => tool.name === 'spawn_agent')).toBe(true);
      await approvalGate.answerApproval(spawn.id, { decision: 'approve' });

      // Sending a clue to the child is part of its approved work. Resuming it is a new dispatch.
      const resume = await approvalGate.waitForPendingApproval();
      expect(resume).toMatchObject({ toolName: 'resume_agent', reviewer: 'user' });
      await approvalGate.answerApproval(resume.id, { decision: 'reject' });
      await waitForTurnCompleted(threadStore, parent.id, turnId!);

      const children = await threadStore.listThreads({ parentThreadId: parent.id, includeArchived: true });
      expect(children).toHaveLength(1);
      expect(JSON.parse(resume.argumentsPreview!)).toMatchObject({ dispatches: [
        { toolName: 'resume_agent', task: 'resume with queued clue', target: { thread_id: children[0].id } },
        { toolName: 'spawn_agent', task: 'Check the change' },
      ] });
      const childEvents = await threadStore.listEvents(children[0].id);
      expect(childEvents.filter((event) => event.type === 'turn.started')).toHaveLength(1);
      expect(childEvents.filter((event) => event.type === 'mailbox.delivered')).toHaveLength(1);
      const events = await threadStore.listEvents(parent.id);
      const spawnResult = events.find((event) => event.type === 'tool.completed' && event.payload.toolCallId === spawn.toolCallId);
      expect(spawnResult?.payload).toMatchObject({ data: { payload: { identity: { avatarSeed: spawn.toolCallId } } } });
      expect(events.filter((event) => event.type === 'approval.requested')).toHaveLength(2);
      expect(events.filter((event) => event.type === 'tool.completed').map(({ payload }) => [payload.toolName, payload.status])).toEqual([
        ['spawn_agent', 'success'], ['send_input', 'success'], ['resume_agent', 'rejected'], ['spawn_agent', 'rejected'],
        ['wait', 'success'], ['close_agent', 'success'],
      ]);
    } finally {
      await loop.shutdown();
      await threadStore.close();
    }
  });

  it('finishes unattended work without spawning or waiting for a human when automatic collaboration is off', async () => {
    const modelClient = new SingleToolCallModelClient({
      id: 'unattended_spawn', name: 'spawn_agent', arguments: '{"prompt":"Inspect independently"}',
    });
    const { parent, loop, threadStore, approvalGate } = await setupDispatchApproval(modelClient, { features: { multi_agent: false } });
    try {
      const { turnId } = await loop.startTurn(parent.id, { input: 'Inspect this task' }, { unattended: true });
      await waitForTurnCompleted(threadStore, parent.id, turnId!);
      expect(modelClient.requests[0].tools?.some((tool) => tool.name === 'spawn_agent') ?? false).toBe(false);
      expect(modelClient.requests[1].messages.find((message) => message.toolCallId === 'unattended_spawn')).toMatchObject({ status: 'error' });
      expect(await threadStore.listThreads({ parentThreadId: parent.id })).toEqual([]);
      await expect(approvalGate.listApprovals()).resolves.toEqual({ approvals: [] });
    } finally {
      await loop.shutdown();
      await threadStore.close();
    }
  });

  it('keeps the parent turn active until spawned child research is collected', async () => {
      const ids = new RandomIdGenerator();
      const threadStore = createTestThreadStore(await mkDataDir(), systemClock, ids);
      const parent = await threadStore.createThread({ title: 'Parent waits for research' });
      const modelClient = new CollaborationJoinModelClient();
      const loop = new AgentLoop({
        threadStore,
        modelClient,
        eventBus: new InMemoryEventBus(),
        clock: systemClock,
        ids,
        configStore: new MultiAgentConfigStore(),
      });
      bindTestCollaborationFeature(loop, threadStore);
  
      const started = await loop.startTurn(parent.id, { input: 'research this with a child' });
      await modelClient.childStarted;
      await waitForTestState(
        () => modelClient.parentRequests.length,
        (count) => count >= 2,
        (count) => `Timed out waiting for premature parent answer; requests=${count}`,
      );
      const waitingThread = await waitForTestState(
        () => threadStore.getThread(parent.id),
        (thread) => Boolean(thread?.messages.some((message) => message.phase === 'commentary' && message.content.includes('will not wait'))),
        (thread) => `Timed out waiting for the persisted commentary; messages=${thread?.messages.length ?? 0}`,
      );
      const waitingEvents = await threadStore.listEvents(parent.id, 0);
  
      expect(loop.activeTurnId(parent.id)).toBe(started.turnId);
      expect(waitingEvents.some((event) => event.type === 'turn.completed' && event.turnId === started.turnId)).toBe(false);
      expect(waitingThread?.messages.some((message) => message.phase === 'final_answer')).toBe(false);
  
      modelClient.finishChild();
      await waitForTurnCompleted(threadStore, parent.id, started.turnId!);
      const completed = await threadStore.getThread(parent.id);
  
      expect(modelClient.parentRequests).toHaveLength(3);
      const collaborationResult = modelClient.parentRequests[2].messages.find((message) => (
        message.content.includes('<collaboration_results>')
        && message.content.includes('Detailed child research.')
      ));
      expect(collaborationResult).toMatchObject({ role: 'user', promptSource: 'collaboration' });
      expect(completed?.messages.at(-1)?.content).toBe('Parent incorporated the child research.');
    });
});
