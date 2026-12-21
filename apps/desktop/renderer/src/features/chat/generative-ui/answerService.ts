import { createContext } from 'react';
import type { ChatAnswerService } from '@setsuna-desktop/renderer-contracts/chat';

export const AnswerServiceContext = createContext<ChatAnswerService | null>(null);
