import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { RuntimeMessageAttachment } from '@setsuna-desktop/contracts';
import { useToast } from '@setsuna-desktop/renderer-ui';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { maxChatAttachments } from './chatAttachments.js';
import {
  createChatAttachmentStore,
  type ChatAttachmentClient,
  type ChatAttachmentStore,
} from './chatAttachmentStore.js';

export function useChatAttachments({ client, store: retainedStore }: {
  client: ChatAttachmentClient;
  store?: ChatAttachmentStore;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [localStore] = useState(() => retainedStore ?? createChatAttachmentStore(client, t));
  const store = retainedStore ?? localStore;
  const { items, sending } = useSyncExternalStore(store.subscribe, store.getSnapshot);

  // Retained stores belong to the conversation session, not the editor's mount.
  useEffect(() => retainedStore ? undefined : () => store.dispose(), [retainedStore, store]);

  const captureScreenshot = useCallback((hideWindow: boolean) => {
    const capture = window.setsunaDesktop?.desktop.captureScreenshot;
    if (!capture) { toast.error(t('chat.composer.screenshotUnavailable')); return; }
    void store.addScreenshot(() => capture(hideWindow)).catch((error: unknown) => {
      toast.error(error instanceof Error ? error.message : t('chat.composer.attachmentAddFailed'));
    });
  }, [store, t, toast]);

  return {
    ...store,
    captureScreenshot,
    atLimit: items.filter((item) => item.status !== 'removing').length >= maxChatAttachments,
    busy: sending || items.some((item) => item.status === 'preparing'),
    items,
    sending,
    sendableAttachments: items
      .filter((item) => item.status === 'ready' && item.attachment)
      .map((item) => item.attachment as RuntimeMessageAttachment),
  };
}
