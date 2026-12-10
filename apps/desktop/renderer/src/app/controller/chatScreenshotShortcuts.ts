import { requestChatScreenshot } from '../../features/chat/composer/editor/chatScreenshotTarget.js';
import type { AppKeyboardShortcutHandler } from './useAppKeyboardShortcuts.js';

export function chatScreenshotShortcutHandlers(enabled: boolean) {
  const shortcut = (hideWindow: boolean): AppKeyboardShortcutHandler => ({
    enabled,
    // Forwarded browser shortcuts have no DOM target and use the active conversation.
    execute: (event) => requestChatScreenshot(hideWindow, event && 'target' in event ? event.target : null),
  });
  return { 'chat.screenshot': shortcut(false), 'chat.hideWindowScreenshot': shortcut(true) };
}
