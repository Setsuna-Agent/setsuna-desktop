import type { WorkspaceProject } from '@setsuna-desktop/contracts';
import { designFileKey } from '@setsuna-desktop/feature-design/contracts';
import type { DesignConversation } from '@setsuna-desktop/feature-design/contracts';
import { DesignChatFullscreenContext, type DesignChatBinding, type DesignClient } from '@setsuna-desktop/feature-design/renderer';
import { Button, IconButton, NewChatIcon, useToast } from '@setsuna-desktop/renderer-ui';
import { Archive, ChevronLeft } from 'lucide-react';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { DesignChatRuntime } from './DesignChatHost.js';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { notifyDesignConversationArchiveChanged, observeDesignConversationArchives } from '../../services/runtime-client/designConversationArchives.js';
import { DesignConversationPanel } from './DesignConversationPanel.js';
import { DesignChatHistory } from './DesignChatHistory.js';

export type DesignChatProps = {
  binding: DesignChatBinding;
  conversations: NonNullable<DesignClient['conversations']>;
  project?: WorkspaceProject;
  runtime: DesignChatRuntime;
};

export default function DesignChatSidebar({ binding, conversations, project, runtime }: DesignChatProps) {
  const { t } = useI18n();
  const toast = useToast();
  const fullscreen = useContext(DesignChatFullscreenContext);
  const { ref, documentId } = binding;
  const owner = useMemo(() => ({ ref, documentId }), [ref, documentId]);
  const preference = 'design-chat:' + JSON.stringify([designFileKey(ref), documentId]);
  const [history, setHistory] = useState<DesignConversation[]>([]);
  const [selected, setSelected] = useState<string | null>();
  const [showList, setShowList] = useState(false);
  const browsing = showList && !fullscreen;
  const [busy, setBusy] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const version = useRef(0);
  const reload = useCallback(async () => {
    const current = ++version.current;
    try {
      const items = await conversations.list(owner);
      if (current !== version.current) return;
      setHistory(items);
      setSelected((previous) => {
        if (previous === null || items.some((item) => item.id === previous)) return previous;
        const stored = localStorage.getItem(preference);
        return items.find(({ id }) => id === stored)?.id ?? items.find((item) => !item.legacy)?.id ?? null;
      });
    } catch (error) {
      if (current !== version.current) return;
      setSelected((previous) => previous ?? null);
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }, [conversations, owner, preference, project?.id, toast]);
  useEffect(() => {
    const refresh = () => void reload();
    refresh();
    const unsubscribe = observeDesignConversationArchives(refresh);
    return () => { ++version.current; unsubscribe(); };
  }, [reload]);
  useEffect(() => {
    if (busy && selected) localStorage.setItem(preference, selected);
  }, [busy, preference, selected]);
  const select = (id: string | null) => {
    setSelected(id);
    if (id) localStorage.setItem(preference, id);
    else localStorage.removeItem(preference);
  };
  function openChat(id: string | null) {
    select(id);
    setShowList(false);
  }

  // Browsing keeps the draft alive. Only an explicit “Add to chat” may reopen it and move the caret.
  const subscribePicks = useMemo<DesignChatBinding['subscribePicks']>(() => {
    const subscribe = binding.subscribePicks;
    if (!browsing || !subscribe) return subscribe;
    return (begin) => subscribe((intent) => {
      if (intent !== 'append') return;
      const insert = begin(intent);
      if (!insert) return;
      return (reference) => {
        flushSync(() => setShowList(false));
        insert(reference);
      };
    });
  }, [binding.subscribePicks, browsing]);

  const currentChat = useMemo(() => history.find((item) => item.id === selected), [history, selected]);
  const historyLabel = t('feature.design.chat.history');
  const newLabel = t(fullscreen ? 'feature.design.chat.new' : 'sidebar.newChat');
  const navigationDisabled = busy || archiving || selected === undefined;
  async function archiveSelected() {
    if (!selected || navigationDisabled) return;
    setArchiving(true);
    try {
      await runtime.client.updateThread(selected, { archived: true });
      ++version.current;
      setHistory((items) => items.filter(({ id }) => id !== selected));
      select(history.find(({ id, legacy }) => !legacy && id !== selected)?.id ?? null);
      if (!fullscreen) setShowList(true);
      notifyDesignConversationArchiveChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setArchiving(false);
    }
  }
  const archiveButton = selected && <IconButton label={t('sidebar.archiveChat')} disabled={navigationDisabled}
    onClick={() => void archiveSelected()}><Archive size={15} /></IconButton>;

  return <section className="design-chat-sidebar" data-fullscreen={fullscreen || undefined} aria-label={t('feature.design.chat.title')}>
    {(fullscreen || browsing) && <nav className="design-chat-sidebar__navigation" aria-label={historyLabel}>
      <Button className="design-chat-sidebar__new" variant={fullscreen ? 'secondary' : 'primary'} size="small" icon={<NewChatIcon size={16} />}
        title={newLabel} autoFocus={browsing && selected === null} disabled={navigationDisabled} onClick={() => openChat(null)}>
        <span className="design-chat-sidebar__label">{newLabel}</span>
      </Button>
      <DesignChatHistory key={fullscreen ? 'fullscreen' : 'panel'} history={history} selected={selected} fullscreen={fullscreen} busy={busy}
        disabled={navigationDisabled} onOpen={openChat} archiveButton={archiveButton} />
    </nav>}
    <div className="design-chat-sidebar__detail" hidden={browsing}>
      {!fullscreen && <header className="design-chat-sidebar__bar">
        <IconButton label={t('feature.design.chat.backToList')} disabled={archiving || (busy && !currentChat)}
          onClick={() => setShowList(true)}><ChevronLeft size={16} aria-hidden="true" /></IconButton>
        <h2 className="design-chat-sidebar__label" title={currentChat?.title}>{currentChat?.title ?? newLabel}</h2>
        {archiveButton}
      </header>}
      {selected !== undefined && <DesignConversationPanel conversations={conversations} readOnly={archiving || !!currentChat?.legacy}
        browsing={browsing}
        binding={{ ...binding, subscribePicks }} project={project} runtime={runtime} threadId={selected}
        reload={reload} onBusy={setBusy} create={async () => {
          const next = await conversations.create(owner);
          setHistory((items) => [next, ...items.filter((item) => item.id !== next.id)]);
          return next.id;
        }} onCreated={select} />}
    </div>
  </section>;
}
