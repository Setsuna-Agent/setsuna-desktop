import { chatCancelTarget } from '../../features/chat/hooks/useChatCancelTarget.js';
import type { useShortcutTarget } from '../../shared/shortcuts/useShortcutTarget.js';
import type { AppKeyboardShortcutEvent, AppKeyboardShortcutHandler } from './useAppKeyboardShortcuts.js';

export function chatCancelShortcut(
  getTarget: ReturnType<typeof useShortcutTarget>,
  main?: () => void,
): AppKeyboardShortcutHandler {
  // The native shortcut bridge only forwards guest events, which have no renderer focus target.
  const resolve = (event?: AppKeyboardShortcutEvent) => event && 'target' in event
    ? chatCancelTarget(getTarget(event), main) : main;
  return {
    allowInModal: true,
    allowInTerminal: true,
    enabled: (event) => Boolean(resolve(event)),
    execute: (event) => void resolve(event)?.(),
  };
}
