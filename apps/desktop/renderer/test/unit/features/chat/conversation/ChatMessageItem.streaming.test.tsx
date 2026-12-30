// @vitest-environment happy-dom

import { applyRuntimeEventToThread, type RuntimeMessage, type RuntimeThread } from '@setsuna-desktop/contracts';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MessageItem } from '../../../../../src/features/chat/conversation/ChatMessageItem.js';
import { activeAssistantRunItemId, chatDisplayItemRenderKey, createChatDisplayItems, createChatRenderWindow } from '../../../../../src/features/chat/conversation/chatMessageDisplay.js';
import { withRendererPluginTestHost } from '../../../support/RendererPluginTestHost.js';
import { toolRun } from '../tool-runs/RuntimeToolRuns.support.js';

afterEach(cleanup);

describe('assistant transcript streaming', () => {
  it('keeps work open between message completion and turn completion, including a restored snapshot', () => {
    const onExpandedChange = vi.fn();
    const event = { threadId: 'thread', turnId: 'turn_1', createdAt: '2026-09-12T00:00:00.000Z' };
    const thread: RuntimeThread = {
      id: event.threadId, title: '', createdAt: event.createdAt, updatedAt: event.createdAt,
      archived: false, messageCount: 2, lastMessagePreview: '', lastSeq: 0, activeTurnId: event.turnId,
      messages: [
        { id: 'work', turnId: event.turnId, role: 'assistant', createdAt: event.createdAt, status: 'complete', phase: 'commentary', content: 'Inspecting changes' },
        { id: 'answer', turnId: event.turnId, role: 'assistant', createdAt: event.createdAt, status: 'streaming', content: 'Done' },
      ],
    };
    const panel = ({ messages, activeTurnId = null }: RuntimeThread) => {
      const items = createChatDisplayItems(messages);
      return withRendererPluginTestHost(<MessageItem
        item={items[0]!} activeTurnId={activeTurnId} activeAssistantItemId={activeAssistantRunItemId(items, activeTurnId)}
        selectionMode={false} selected={false} pluginUses={[]}
        onAnswerApproval={vi.fn()} onWorkHistoryExpandedChange={onExpandedChange}
      />);
    };
    const view = render(panel(thread));
    const answered = applyRuntimeEventToThread(thread, {
      ...event, id: 'answered', seq: 1, type: 'message.completed', payload: { messageId: 'answer', phase: 'final_answer' },
    });
    view.rerender(panel(answered));
    expect(onExpandedChange).toHaveBeenLastCalledWith(expect.any(String), true);
    view.unmount();

    const restored = render(panel(answered));
    expect(restored.getByText('Inspecting changes')).toBeDefined();
    const completed = applyRuntimeEventToThread(answered, {
      ...event, id: 'completed', seq: 2, type: 'turn.completed', payload: {},
    });
    restored.rerender(panel(completed));
    expect(onExpandedChange).toHaveBeenLastCalledWith(expect.any(String), false);
    fireEvent.click(restored.getByRole('button', { name: /已处理/, expanded: false }));
    expect(onExpandedChange).toHaveBeenLastCalledWith(expect.any(String), true);
  });

  it('preserves open tool output across compaction and successive assistant segments', () => {
    const onExpandedChange = vi.fn();
    const history: RuntimeMessage[] = [{
      id: 'assistant_first', turnId: 'turn_1', role: 'assistant',
      createdAt: '2026-09-12T00:00:00.000Z', status: 'complete', content: 'Inspecting the architecture',
      toolRuns: [
        { ...toolRun('shell_first', 'exec_command', { cmd: 'git status --short' }), resultPreview: 'Stdout:\ncommand output' },
        toolRun('read_first', 'read_file', { file_path: 'src/first.ts' }),
      ],
    }];
    const panel = (messages: RuntimeMessage[], compacting = false) => {
      const items = createChatRenderWindow(createChatDisplayItems(messages), { activeTurnId: 'turn_1' }).items;
      const item = items[0]!;
      return withRendererPluginTestHost(<MessageItem
        key={chatDisplayItemRenderKey(item)}
        item={item}
        activeTurnId="turn_1"
        activeAssistantItemId={activeAssistantRunItemId(items, 'turn_1')}
        contextCompactionRunning={compacting}
        selectionMode={false}
        onAnswerApproval={vi.fn()}
        onWorkHistoryExpandedChange={onExpandedChange}
        pluginUses={[]}
        selected={false}
      />);
    };
    const view = render(panel(history));
    const root = view.container.querySelector<HTMLDetailsElement>('.chat-tool-runs > details')!;
    act(() => { root.open = true; fireEvent(root, new Event('toggle')); });
    const command = root.querySelector<HTMLDetailsElement>('details.chat-tool-run--shell')!;
    act(() => { command.open = true; fireEvent(command, new Event('toggle')); });
    const output = view.getByText('command output');
    const firstFile = view.getByText('first.ts');
    const expectHistoryPreserved = () => {
      expect(onExpandedChange).toHaveBeenLastCalledWith(expect.any(String), true);
      expect(root.isConnected && root.open).toBe(true);
      expect(command.isConnected && command.open).toBe(true);
      expect(view.getByText('command output')).toBe(output);
      expect(view.getByText('first.ts')).toBe(firstFile);
    };
    view.rerender(panel(history, true));
    expectHistoryPreserved();
    history[0] = { ...history[0]!, visibility: 'transcript' };
    history.push({
      id: 'compaction', turnId: 'turn_1', role: 'user', content: 'Context summary',
      createdAt: '2026-09-12T00:00:01.000Z', status: 'complete',
      contextCompaction: {
        compactedMessageCount: 174, compactedTokens: 128, keptRecentMessageCount: 2,
        maxContextTokensK: 256, originalMessageCount: 176, originalTokens: 512,
        transcriptAfterMessageId: 'assistant_first',
      },
    });
    view.rerender(panel(history));
    expectHistoryPreserved();
    // The next streamed call crosses the history window while the reader has an earlier command open.
    history.push(...Array.from({ length: 159 }, (_, index): RuntimeMessage => ({
      id: `inspect_${index}`, turnId: 'turn_1', role: 'assistant', content: '', status: 'complete',
      createdAt: '2026-09-12T00:00:01.500Z',
      toolRuns: [toolRun(`read_${index}`, 'read_file', { file_path: `src/file_${index}.ts` })],
    })));
    for (let index = 0; index < 3; index += 1) {
      const next: RuntimeMessage = {
        id: `assistant_${index}`, turnId: 'turn_1', role: 'assistant', content: '',
        createdAt: '2026-09-12T00:00:02.000Z', status: 'streaming',
      };
      view.rerender(panel([...history, next]));
      expectHistoryPreserved();
      next.toolRuns = [toolRun(`shell_${index}`, 'exec_command', { cmd: `echo ${index}` }, 'running')];
      view.rerender(panel([...history, next]));
      expectHistoryPreserved();
      history.push({ ...next, status: 'complete', toolRuns: next.toolRuns.map((run) => ({ ...run, status: 'success' })) });
      view.rerender(panel(history));
      expectHistoryPreserved();
    }
    // A standalone compaction marker splits the transcript, but the earlier work still belongs to this turn.
    view.rerender(panel([...history, { ...history[1]!, id: 'marker', turnId: undefined }, {
      id: 'after_marker', turnId: 'turn_1', role: 'assistant', content: '', status: 'streaming',
      createdAt: '2026-09-12T00:00:03.000Z',
    }]));
    expect(view.queryByRole('button', { name: /已处理|工作中/ })).toBeNull();
    expectHistoryPreserved();
  });
});
