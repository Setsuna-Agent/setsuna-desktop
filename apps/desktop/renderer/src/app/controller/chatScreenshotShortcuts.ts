import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { DesktopImageDataResult } from '@setsuna-desktop/contracts';
import { formatKeyboardShortcutBinding, useToast } from '@setsuna-desktop/renderer-ui';
import type { useChatComposerSession } from '../../features/chat/hooks/useChatComposerSession.js';
import { requestChatScreenshot } from '../../features/chat/composer/editor/chatScreenshotTarget.js';
import { useChatScreenshot } from '../../features/chat/composer/useChatAttachments.js';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { useKeyboardShortcuts } from '../../shared/shortcuts/KeyboardShortcutsProvider.js';
import type { AppKeyboardShortcutHandler } from './useAppKeyboardShortcuts.js';

export function chatScreenshotShortcutHandlers(enabled: boolean, fallback?: (hideWindow: boolean) => void) {
  const shortcut = (hideWindow: boolean): AppKeyboardShortcutHandler => ({
    enabled,
    allowInModal: true,
    allowInTerminal: true,
    execute: (event) => {
      // System shortcuts have no keydown target. Browser guests belong to the active workspace.
      const origin = !event ? document.activeElement : 'target' in event ? event.target : null;
      if (!requestChatScreenshot(hideWindow, origin)) fallback?.(hideWindow);
    },
  });
  return { 'chat.screenshot': shortcut(false), 'chat.hideWindowScreenshot': shortcut(true) };
}

type ScreenshotDraft = Pick<ReturnType<typeof useChatComposerSession>, 'attachmentStore' | 'draftSendIntent' | 'retrievingQueuedInput'>;

export function useChatScreenshotShortcuts(
  { attachmentStore: store, draftSendIntent, retrievingQueuedInput }: ScreenshotDraft,
  enabled: boolean,
  openChat?: () => void,
) {
  const { bindingsFor, platform, recording } = useKeyboardShortcuts();
  const { t } = useI18n();
  const toast = useToast();
  const currentStore = useRef(store);
  currentStore.current = store;
  const onAttach = useCallback(() => {
    if (currentStore.current === store) openChat?.();
  }, [openChat, store]);
  const captureScreenshot = useChatScreenshot(store, onAttach);
  // Off the chat page there is no mounted composer to enforce the retained draft's attachment policy.
  const capture = useCallback((request: boolean | DesktopImageDataResult) => {
    captureScreenshot(request, draftSendIntent === 'review' || retrievingQueuedInput);
  }, [captureScreenshot, draftSendIntent, retrievingQueuedInput]);
  const handlers = useMemo(() => chatScreenshotShortcutHandlers(enabled, capture), [enabled, capture]);

  useEffect(() => window.setsunaDesktop?.desktop.onScreenshotShortcut?.(request => {
    if ('result' in request) {
      capture(request.result);
      return;
    }
    if (!enabled || recording || document.body.inert) return;
    handlers[request.hideWindow ? 'chat.hideWindowScreenshot' : 'chat.screenshot'].execute();
  }), [capture, enabled, handlers, recording]);

  // Route and draft changes must not release and re-register the system shortcuts.
  useEffect(() => {
    const sync = window.setsunaDesktop?.desktop.setScreenshotShortcuts;
    if (!sync) return;
    let active = true;
    void sync({
      capture: bindingsFor('chat.screenshot'),
      hideWindow: bindingsFor('chat.hideWindowScreenshot'),
      recording,
    }).then(failed => {
      if (!active || !failed.length || !document.hasFocus()) return;
      const shortcuts = failed.map(binding => formatKeyboardShortcutBinding(binding, platform)).join(', ');
      toast.error(t('shortcuts.screenshotRegistrationFailed', { shortcuts }));
    }).catch(() => {
      if (active) toast.error(t('chat.composer.screenshotUnavailable'));
    });
    return () => { active = false; };
  }, [bindingsFor, platform, recording, t, toast]);

  return handlers;
}
