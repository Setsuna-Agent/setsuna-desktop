// @vitest-environment happy-dom

import { threadMentionText, type RuntimeMessage } from '@setsuna-desktop/contracts';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { UserMessageContent } from '../../../../../src/features/chat/conversation/messages/ChatUserMessageContent.js';
import { ThreadReferenceNavigation } from '../../../../../src/features/chat/mentions/ThreadReference.js';

afterEach(cleanup);

it('opens the referenced conversation by ID when names match', async () => {
  const openThread = vi.fn();
  const title = '数字2';
  const first = threadMentionText({ id: 'thread-first', title });
  const second = threadMentionText({ id: 'thread-second', title });
  const message: RuntimeMessage = {
    id: 'sent-message', role: 'user', content: `${first} 和 ${second}，请联系第二条对话。`,
    createdAt: '2026-11-30T00:00:00.000Z', status: 'complete',
  };

  render(<ThreadReferenceNavigation value={openThread}>
    <UserMessageContent message={message} streaming={false} />
  </ThreadReferenceNavigation>);

  const secondReference = screen.getAllByRole('button', { name: title })[1];
  await userEvent.click(secondReference);
  expect(openThread).toHaveBeenCalledExactlyOnceWith('thread-second');
});
