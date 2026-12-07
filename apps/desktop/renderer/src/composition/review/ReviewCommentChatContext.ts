import { createContext } from 'react';
import type { InlineChatInputSources } from '../../features/chat/composer/inline/useInlineChatInput.js';
import type { ChatTurnActions } from '../../features/chat/hooks/useChatTurnActions.js';

export type ReviewCommentChat = {
  identity: string;
  threadId: string | null;
  editor: InlineChatInputSources;
  sendInput: ChatTurnActions['sendInput'];
};

export const ReviewCommentChatContext = createContext<ReviewCommentChat | null>(null);
