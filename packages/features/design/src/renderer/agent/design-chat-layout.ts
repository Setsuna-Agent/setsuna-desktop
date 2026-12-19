import { createContext } from 'react';

export const DesignChatPanelContext = createContext<{
  visible: boolean;
  questionHost?: HTMLElement | null;
  showCanvas?(): void;
  showChat?(): void;
}>({ visible: true });
export const DesignChatFullscreenContext = createContext(false);
