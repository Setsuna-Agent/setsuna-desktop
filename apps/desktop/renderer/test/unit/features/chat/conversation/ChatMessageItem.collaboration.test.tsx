// @vitest-environment happy-dom

import { ToastProvider } from '@setsuna-desktop/renderer-ui';
import {
  collaborationSpawnResultEnvelope, createNoopCollaborationRendererStateService, type CollaborationTask,
} from '@setsuna-desktop/feature-collaboration/contracts';
import { collaborationRendererFeature } from '@setsuna-desktop/feature-collaboration/renderer';
import { provideHostCapability } from '@setsuna-desktop/feature-core/capability';
import { defineRendererFeatureHost, rendererFeatureEventFeedCapability, rendererFeatureOperationTransportCapability } from '@setsuna-desktop/feature-core/renderer';
import { chatToolResultResolverSlot, registerChatToolResult } from '@setsuna-desktop/renderer-contracts/chat';
import { settingsPageSlot } from '@setsuna-desktop/renderer-contracts/settings';
import type { ReactElement } from 'react';
import { applyRuntimeEventToThread, type AnswerRuntimeApprovalInput, type RuntimeMessage, type RuntimeThread, type RuntimeToolRun } from '@setsuna-desktop/contracts';
import { act, cleanup, fireEvent, render as renderComponent, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CollaborationFeatureNavigationBoundary, CollaborationFeatureServiceBoundary } from '../../../../../src/composition/CollaborationFeatureBoundary.js';
import { MessageItem } from '../../../../../src/features/chat/conversation/ChatMessageItem.js';
import { ChatThreadProvider } from '../../../../../src/features/chat/conversation/ChatThreadProvider.js';
import type { AnswerApprovalHandler } from '../../../../../src/features/chat/tool-runs/runtime-tool-run-types.js';
import type { ChatDisplayItem } from '../../../../../src/features/chat/conversation/chatMessageDisplay.js';
import { updateThreadApprovalRun } from '../../../../../src/services/runtime-client/runtimeThreadState.js';
import { RendererKernelProvider } from '../../../../../src/kernel/renderer-plugins/RendererKernelProvider.js';
import { createRendererPluginRuntime } from '../../../../../src/kernel/renderer-plugins/runtime.js';

const runtime = createRendererPluginRuntime();
const render = (ui: ReactElement) => renderComponent(ui, {
  wrapper: ({ children }) => <RendererKernelProvider runtime={runtime}><ToastProvider>{children}</ToastProvider></RendererKernelProvider>,
});
const single = { role: 'worker', name: 'Mika' };
const batch = { dispatches: [
  { toolCallId: 'spawn', toolName: 'spawn_agent', task: '检查配置文件', target: { role: 'worker', name: 'Mika' } },
  { toolCallId: 'verify', toolName: 'spawn_agent', task: '核对测试结果', target: { role: 'explorer' } },
] };

beforeAll(async () => {
  const owner = { pluginId: 'core.fixture', scopeId: 'fixture:chat' };
  runtime.declareRoot(owner, { slot: chatToolResultResolverSlot, fallback: { resolve: () => null } });
  runtime.declareRoot(owner, { slot: settingsPageSlot });
  registerChatToolResult(runtime.createRegistrar(owner), {
    id: 'test.persistent-result-view', resultKind: 'test.persistent-result', major: 1,
    payload: { parse: (value) => value }, presentation: 'replace', workHistoryPresentation: 'persistent',
    render: () => <div className="subagent-task-card" />,
  });
  const { composition } = await defineRendererFeatureHost({ required: [collaborationRendererFeature], optional: [] }).activate({
    createUiRegistrar: (featureOwner, track) => runtime.createRegistrar(featureOwner, track),
    hostMessages: { 'en-US': {} },
    hostCapabilities: [
      provideHostCapability(rendererFeatureOperationTransportCapability, { call: async () => { throw new Error('Unexpected host call'); } }),
      provideHostCapability(rendererFeatureEventFeedCapability, { subscribe: () => ({ dispose() {} }) }),
    ],
  });
  runtime.commitInitial();
  return async () => {
    await composition.dispose();
    await runtime.dispose();
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('MessageItem collaboration updates', () => {
  it.each([
    { scope: 'single', preview: single, region: /Mika/u, decision: 'approve', action: '允许这一次' },
    { scope: 'batch', preview: batch, region: /2 项子代理任务/u, decision: 'approve', action: '允许这 2 项' },
    { scope: 'single', preview: single, region: /Mika/u, decision: 'reject', action: '拒绝' },
    { scope: 'batch', preview: batch, region: /2 项子代理任务/u, decision: 'reject', action: '拒绝' },
  ] as const)('closes only the $scope delegation row after $decision and keeps its record accessible', async ({ preview, region, action, decision }) => {
    const preceding = 'dispatches' in preview ? [] : [assistantSegment('inspect', [toolRun('read_before_spawn', 'read_file')])];
    const event = { threadId: 'parent', turnId: 'turn_collaboration_tools', createdAt: '2026-08-21T00:00:00.000Z' };
    const tool = { toolCallId: 'spawn', toolName: 'spawn_agent' };
    const request = {
      ...event, ...tool, id: 'dispatch_approval', status: 'pending' as const, reason: '检查配置文件',
      argumentsPreview: JSON.stringify(preview),
    };
    const initial: RuntimeThread = {
      id: event.threadId, title: '', createdAt: event.createdAt, updatedAt: event.createdAt,
      archived: false, messageCount: preceding.length + 1, lastMessagePreview: '', lastSeq: 0,
      messages: [...preceding, { ...assistantSegment('delegate', []), content: '请 Agent 核对配置。' }],
    };
    const view = render(conversation(initial.messages, false, () => undefined));
    if (preceding.length && decision === 'approve') fireEvent.click(view.getByRole('button', { name: /^工作中/ }));
    let thread = applyRuntimeEventToThread(initial, { ...event, id: 'requested', seq: 1, type: 'approval.requested', payload: { approval: request } });
    const onAnswer = vi.fn((id: string, input: AnswerRuntimeApprovalInput): void => {
      thread = updateThreadApprovalRun(thread, id, input, event.createdAt)!;
      view.rerender(conversation(thread.messages, false, onAnswer));
    });
    view.rerender(conversation(thread.messages, false, onAnswer));
    const row = view.getByText('等待授权：启动子代理').closest('details')!;
    expect(row.open).toBe(true);
    setDisclosureOpen(row, false);
    view.rerender(conversation(thread.messages, false, onAnswer));
    expect(row.open).toBe(false);
    expect(view.getByRole('button', { name: /^工作中/, expanded: true })).toBeDefined();
    setDisclosureOpen(row, true);
    const approval = view.getByRole('region', { name: region });
    fireEvent.click(within(approval).getByRole('button', { name: action }));
    await waitFor(() => expect(onAnswer).toHaveBeenCalledExactlyOnceWith(request.id, { decision }));
    expect(view.getByRole('button', { name: /^工作中/, expanded: true })).toBeDefined();
    expect(view.queryByRole('region', { name: region })).toBeNull();
    expect(row.open).toBe(false);

    thread = applyRuntimeEventToThread(thread, { ...event, id: 'resolved', seq: 2, type: 'approval.resolved', payload: { approvalId: request.id, decision } });
    thread = applyRuntimeEventToThread(thread, { ...event, id: 'finished', seq: 3, type: 'tool.completed', payload: {
      ...tool, status: decision === 'approve' ? 'success' : 'rejected', argumentsPreview: '{"prompt":"检查配置文件"}', content: decision,
    } });
    if ('dispatches' in preview) {
      view.rerender(conversation(thread.messages, false, onAnswer));
      expect(view.queryByText('已启动子代理 2 次')).toBeNull();
      thread = applyRuntimeEventToThread(thread, { ...event, id: 'peer-finished', seq: 4, type: 'tool.completed', payload: {
        toolCallId: 'verify', toolName: 'spawn_agent', status: decision === 'approve' ? 'success' : 'rejected', content: decision,
      } });
    }
    view.rerender(conversation([...thread.messages, assistantSegment('after', [toolRun('read_after', 'read_file')])], true, onAnswer));
    expect(view.getByRole('button', { name: /^已处理/, expanded: true })).toBeDefined();
    expect(view.queryByRole('region', { name: region })).toBeNull();
    const started = 'dispatches' in preview ? '已启动子代理 2 次' : '已启动子代理';
    expect(view.getByText(decision === 'approve' ? started : '已拒绝 启动子代理').closest('details')).toBe(row);
    setDisclosureOpen(row, true);
    const record = within(view.getByRole('region', { name: region }));
    expect(record.getAllByText(decision === 'approve' ? '已允许' : '已拒绝')).toHaveLength('dispatches' in preview ? 2 : 1);
    expect(record.queryByRole('button', { name: action })).toBeNull();
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });

  it('keeps a manually closed work history closed when a pending resume is cancelled externally', async () => {
    const onAnswer = vi.fn();
    const pending: RuntimeToolRun = {
      id: 'resume', name: 'resume_agent', status: 'pending_approval', approvalId: 'resume_request', approvalStatus: 'pending',
      approvalReason: '继续检查', argumentsPreview: '{"thread_id":"child"}',
    };
    const view = render(messageItem([pending], false, onAnswer));
    expect(view.getByRole('button', { name: '允许这一次' })).toBeDefined();
    fireEvent.click(view.getByRole('button', { name: /^工作中/, expanded: true }));
    await waitFor(() => expect(view.queryByRole('button', { name: '允许这一次' })).toBeNull());
    view.rerender(messageItem([{ ...pending, status: 'cancelled', approvalStatus: 'cancelled' }], true, onAnswer));
    fireEvent.click(view.getByRole('button', { name: /^已处理/, expanded: false }));
    const row = view.getByText(/已取消.*子代理/).closest('details')!;
    expect(row.open).toBe(false);
    setDisclosureOpen(row, true);
    const history = within(view.getByRole('region', { name: /已取消/ }));
    expect(history.queryByRole('button', { name: '允许这一次' })).toBeNull();
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('keeps both child links inside their approved batch and an unrelated spawn independently accessible', () => {
    const makeTask = (name: string): CollaborationTask => ({
      id: `task-${name}`, childThreadId: `child-${name}`, identity: { displayName: name, avatarSeed: name },
      objective: 'Check files', title: name, status: 'running', createdAt: '', updatedAt: '',
    });
    const spawn = (id: string, task: CollaborationTask): RuntimeToolRun => ({
      ...toolRun(id, 'spawn_agent'), data: collaborationSpawnResultEnvelope({
        ...task, parentThreadId: 'parent', taskId: task.id, turnId: `turn-${task.id}`,
      }),
    });
    const first = makeTask('Mika'), second = makeTask('Scout'), independent = makeTask('Sol');
    const approved: RuntimeToolRun = { ...spawn('spawn', first), approvalId: 'batch', approvalStatus: 'approved',
      approvalArgumentsPreview: JSON.stringify(batch) };
    const unrelated = spawn('separate', independent);
    const peer = spawn('verify', second);
    const base = createNoopCollaborationRendererStateService();
    const controller = base.controller('parent');
    const snapshot = { ...controller.snapshot(), state: { tasks: [first, second, independent], executions: [] } };
    const service = { ...base, controller: () => ({ ...controller, snapshot: () => snapshot }) };
    const open = vi.fn();
    const conversation = (threadId: string, secondRun = peer) => (
      <CollaborationFeatureServiceBoundary service={service}>
        <CollaborationFeatureNavigationBoundary onOpenTask={open} onOpenList={vi.fn()}>
          <ChatThreadProvider threadId={threadId}>{messageItem([approved, unrelated, secondRun], true)}</ChatThreadProvider>
        </CollaborationFeatureNavigationBoundary>
      </CollaborationFeatureServiceBoundary>
    );
    const view = render(conversation('parent'));
    fireEvent.click(view.getByRole('button', { name: /^已处理/, expanded: false }));
    const row = view.getByText('已启动子代理 2 次').closest('details')!;
    expect(view.queryByRole('button', { name: 'Mika' })).toBeNull();
    expect(view.queryByRole('button', { name: 'Scout' })).toBeNull();
    fireEvent.click(view.getByRole('button', { name: 'Sol' }));
    expect(open).toHaveBeenLastCalledWith('parent', independent);
    setDisclosureOpen(row, true);
    const card = () => within(view.getByRole('region', { name: /2 项子代理任务/u }));
    fireEvent.click(card().getByRole('button', { name: 'Mika' }));
    expect(open).toHaveBeenLastCalledWith('parent', first);
    fireEvent.click(card().getByRole('button', { name: 'Scout' }));
    expect(open).toHaveBeenLastCalledWith('parent', second);

    view.rerender(conversation('fork'));
    expect(card().getByRole('heading', { name: 'Scout' })).toBeDefined();
    expect(card().queryByRole('button', { name: 'Scout' })).toBeNull();

    const failed = { ...peer, status: 'error' as const, data: undefined, resultPreview: 'Unknown agent role: explorer.' };
    view.rerender(conversation('parent', failed));
    const failedMember = within(card().getByText('核对测试结果').parentElement!);
    expect(failedMember.getByText(failed.resultPreview)).toBeDefined();
    expect(failedMember.queryByRole('button')).toBeNull();
    fireEvent.click(card().getByRole('button', { name: 'Mika' }));
    expect(open).toHaveBeenLastCalledWith('parent', first);
  });

  it('keeps tool chunks around a subagent card as uniquely keyed siblings', async () => {
    const keyWarnings: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...values: unknown[]) => {
      const message = values.map(String).join(' ');
      if (message.includes('same key') || message.includes('unique "key"')) keyWarnings.push(message);
    });
    const readBefore = toolRun('read_before_spawn', 'workspace_read_file');
    const persistentResult = persistentToolRun('spawn_runtime');
    const readAfter = toolRun('read_after_spawn', 'workspace_read_file');
    const view = render(messageItem([readBefore, persistentResult]));

    view.rerender(messageItem([readBefore, persistentResult, readAfter]));

    const bodyChildren = [...(view.container.querySelector('.chat-work-history__details-content')?.children ?? [])];
    expect(bodyChildren.map((element) => (
      element.querySelector('.subagent-task-card') ? 'subagent' : 'tools'
    ))).toEqual(['tools', 'subagent', 'tools']);
    expect(keyWarnings).toEqual([]);

    view.rerender(messageItem([readBefore, persistentResult, readAfter], true));
    expect(view.container.querySelector('.subagent-task-card')).not.toBeNull();
    // 自动收起后工具明细在动画结束时卸载，子代理卡片始终保留。
    await waitFor(() => expect(view.container.querySelectorAll('.chat-tool-run')).toHaveLength(0));
    expect(view.container.querySelectorAll('.subagent-task-card')).toHaveLength(1);
  });
});

// happy-dom exposes the native details property and toggle event separately from summary clicks.
function setDisclosureOpen(row: HTMLDetailsElement, open: boolean) {
  act(() => {
    row.open = open;
    fireEvent(row, new Event('toggle'));
  });
}

function messageItem(toolRuns: RuntimeToolRun[], completed = false, onAnswerApproval: AnswerApprovalHandler = async () => undefined) {
  return conversation([assistantSegment('assistant_collaboration_tools', toolRuns)], completed, onAnswerApproval);
}

function assistantSegment(id: string, toolRuns: RuntimeToolRun[]): RuntimeMessage {
  return {
    id,
    turnId: 'turn_collaboration_tools',
    role: 'assistant',
    content: '',
    createdAt: '2026-08-21T00:00:00.000Z',
    status: 'complete',
    phase: 'commentary',
    toolRuns,
  };
}

function conversation(messages: RuntimeMessage[], completed: boolean, onAnswerApproval: AnswerApprovalHandler) {
  const turnId = messages[0].turnId;
  const segments: RuntimeMessage[] = completed ? [...messages, {
    id: 'assistant_collaboration_answer', turnId, role: 'assistant', content: 'Done.',
    createdAt: '2026-08-21T00:00:01.000Z', status: 'complete', phase: 'final_answer',
  }] : messages;
  const item: Extract<ChatDisplayItem, { type: 'assistant' }> = {
    type: 'assistant',
    id: 'assistant_item',
    handledSteerMessageIds: [],
    messageIds: segments.map((segment) => segment.id),
    segments,
    steerMessages: [],
    turnId,
  };
  return (
    <MessageItem
      activeAssistantItemId={item.id}
      activeTurnId={completed ? null : turnId ?? null}
      selectionMode={false}
      item={item}
      onAnswerApproval={onAnswerApproval}
      onWorkHistoryExpandedChange={() => undefined}
      pluginUses={[]}
      selected={false}
    />
  );
}

function persistentToolRun(id: string): RuntimeToolRun {
  return {
    ...toolRun(id, 'spawn_agent'),
    data: { resultKind: 'test.persistent-result', resultMajor: 1, payload: {} },
  };
}

function toolRun(id: string, name: string): RuntimeToolRun {
  return {
    id,
    name,
    status: 'success',
    argumentsPreview: '{}',
  };
}
