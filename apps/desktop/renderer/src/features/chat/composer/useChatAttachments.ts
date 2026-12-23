import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { DesktopImageDataResult, RuntimeMessageAttachment } from '@setsuna-desktop/contracts';
import { useToast } from '@setsuna-desktop/renderer-ui';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { maxChatAttachments } from './chatAttachments.js';
import {
  createChatAttachmentStore,
  type ChatAttachmentClient,
  type ChatAttachmentStore,
} from './chatAttachmentStore.js';

export function useChatScreenshot(store: ChatAttachmentStore, onAttach?: () => void) {
  const { t } = useI18n();
  const toast = useToast();
  return useCallback((request: boolean | DesktopImageDataResult, disabled = false) => {
    void store.addScreenshot(async () => {
      let result: DesktopImageDataResult | null;
      if (typeof request === 'boolean') {
        const capture = window.setsunaDesktop?.desktop.captureScreenshot;
        if (!capture) throw new Error(t('chat.composer.screenshotUnavailable'));
        result = await capture(request);
      } else {
        result = request;
      }
      // A locked editor can still copy, save or pin. Never redirect its attachment into another draft.
      if (disabled && result?.ok) throw new Error(t('chat.composer.attachmentAddFailed'));
      return result;
    }, onAttach).catch((error: unknown) => {
      toast.error(error instanceof Error ? error.message : t('chat.composer.attachmentAddFailed'));
    });
  }, [store, onAttach, t, toast]);
}

export function useChatAttachments({ client, store: retainedStore }: {
  client: ChatAttachmentClient;
  store?: ChatAttachmentStore;
}) {
  const { t } = useI18n();
  const [localStore] = useState(() => retainedStore ?? createChatAttachmentStore(client, t));
  const store = retainedStore ?? localStore;
  const { items, sending } = useSyncExternalStore(store.subscribe, store.getSnapshot);

  // Retained stores belong to the conversation session, not the editor's mount.
  useEffect(() => retainedStore ? undefined : () => store.dispose(), [retainedStore, store]);

  return {
    ...store,
    captureScreenshot: useChatScreenshot(store),
    atLimit: items.filter((item) => item.status !== 'removing').length >= maxChatAttachments,
    busy: sending || items.some((item) => item.status === 'preparing'),
    items,
    sending,
    sendableAttachments: items
      .filter((item) => item.status === 'ready' && item.attachment)
      .map((item) => item.attachment as RuntimeMessageAttachment),
  };
}
