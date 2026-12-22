// @vitest-environment happy-dom

import type { RuntimeThread } from '@setsuna-desktop/contracts';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ChatPromptInput } from '../../../../../src/features/chat/composer/editor/ChatPromptInput.js';
import { usePromptSuggestion } from '../../../../../src/features/chat/hooks/usePromptSuggestion.js';

afterEach(cleanup);

it('keeps a late prediction out of another conversation and only submits explicitly accepted, editable text', async () => {
  const submit = vi.fn();
  let finishOld!: (question: string) => void;
  const pending = new Promise<string>(resolve => { finishOld = resolve; });
  const client = { getPromptSuggestion: vi.fn((id: string) => id === 'old' ? pending : Promise.resolve('怎么验证缓存失效？')) };
  function Composer({ id }: { id: string }) {
    const turnId = 'turn-' + id;
    const thread: RuntimeThread = {
      id, title: id, createdAt: '', updatedAt: '', archived: false, lastSeq: 5, messageCount: 2, lastMessagePreview: '答复',
      turns: [{ id: turnId, taskKind: 'regular', status: 'completed', items: [] }],
      messages: [
        { id: 'user', turnId, role: 'user', createdAt: '', content: '提问' },
        { id: 'reply', turnId, role: 'assistant', createdAt: '', phase: 'final_answer', status: 'complete', content: '答复' },
      ],
    };
    const suggestion = usePromptSuggestion(client, thread, true);
    return <ChatPromptInput key={id} suggestion={suggestion} onSubmit={submit} />;
  }

  const view = render(<Composer id="old" />);
  expect(client.getPromptSuggestion).toHaveBeenCalledWith('old', 'turn-old');
  await act(async () => view.rerender(<Composer id="new" />));
  await act(async () => { finishOld('怎么查看旧订单？'); await pending; });
  const input = screen.getByRole('textbox');
  fireEvent.keyDown(input, { key: 'Tab', shiftKey: true });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(submit).not.toHaveBeenCalled();

  fireEvent.keyDown(input, { key: 'Tab' });
  expect(submit).not.toHaveBeenCalled();
  fireEvent.paste(input, { clipboardData: { files: [], getData: () => ' 请给出例子。' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(submit).toHaveBeenCalledExactlyOnceWith('怎么验证缓存失效？ 请给出例子。');
});

it('leaves a draft typed before the prediction arrived intact on Tab and Enter', () => {
  const submit = vi.fn();
  const view = render(<ChatPromptInput onSubmit={submit} />);
  const input = screen.getByRole('textbox');
  fireEvent.paste(input, { clipboardData: { files: [], getData: () => '我想换一个话题' } });
  view.rerender(<ChatPromptInput onSubmit={submit} suggestion="怎么验证缓存失效？" />);
  fireEvent.keyDown(input, { key: 'Tab' });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(submit).toHaveBeenCalledExactlyOnceWith('我想换一个话题');
});
