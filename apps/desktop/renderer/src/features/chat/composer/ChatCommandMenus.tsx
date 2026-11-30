import { Button } from '@setsuna-desktop/renderer-ui';
import { chatDesignTitle } from '@setsuna-desktop/feature-design/contracts';
import { LoaderCircle, PanelsTopLeft } from 'lucide-react';
import { Fragment, memo } from 'react';
import { PresetAvatar } from '../../../shared/ui/icon-avatars/PresetAvatar.js';
import { BrowserFavicon } from '../../../composition/BrowserWorkspaceFeatureBoundary.js';
import { CollaborationFeatureAvatar } from '../../../composition/CollaborationFeatureBoundary.js';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { WorkspaceEntryIcon } from '../../workspace/WorkspaceEntryIcon.js';
import { chatMentionItemKey, type ChatMentionItem } from '../mentions/chatMentionItems.js';
import { useActiveOptionScroll } from './useActiveOptionScroll.js';

const sectionTitles = {
  agent: 'feature.collaboration.settings.role',
  design: 'feature.design.documents',
  app: 'chat.command.apps',
  'browser-tab': 'chat.command.browserTabs',
  workspace: 'chat.command.projectFiles',
} as const;

export const ChatMentionCommandMenu = memo(function ChatMentionCommandMenu({
  activeIndex, compact = false, items, hasProject, loadError, loading, onHover, onSelect,
}: {
  activeIndex: number;
  compact?: boolean;
  items: ChatMentionItem[];
  hasProject: boolean;
  loadError: string;
  loading: boolean;
  onHover: (index: number) => void;
  onSelect: (item: ChatMentionItem) => void;
}) {
  const { t } = useI18n();
  const activeItem = items[activeIndex];
  const { activeOptionRef, scrollContainerRef } = useActiveOptionScroll<HTMLDivElement, HTMLButtonElement>(
    activeItem ? chatMentionItemKey(activeItem) : null,
  );
  const hasFiles = items.some((item) => item.kind === 'workspace');
  const showSectionTitles = items.some((item) => item.kind !== (compact ? items[0]?.kind : 'workspace'));
  return (
    <div className="chat-command-menu chat-project-entry-command-menu" role="listbox" aria-label={t('chat.command.mentions')}>
      <div ref={scrollContainerRef} className="chat-command-menu__list">
        {items.map((item, index) => {
          const { icon, name, title, description } = mentionOption(item);
          return <Fragment key={chatMentionItemKey(item)}>
            {showSectionTitles && (index === 0 || items[index - 1].kind !== item.kind) ? (
              <div className="chat-command-menu__title">{t(sectionTitles[item.kind])}</div>
            ) : null}
            <Button variant="ghost"
              ref={index === activeIndex ? activeOptionRef : undefined}
              type="button"
              className={`chat-command-menu__item ${index === activeIndex ? 'is-active' : ''}`}
              role="option"
              aria-selected={index === activeIndex}
              title={title}
              onMouseDown={(event) => { event.preventDefault(); onSelect(item); }}
              onMouseMove={() => onHover(index)}
            >
              {icon}
              <span className="chat-command-menu__item-main">
                <span className="chat-command-menu__item-title">{name}</span>
                {description ? <span className="chat-command-menu__item-desc">{description}</span> : null}
              </span>
            </Button>
          </Fragment>;
        })}
        {!hasFiles && (hasProject || !items.length) ? <>
          <div className="chat-command-menu__title">{t('chat.command.projectFiles')}</div>
          <div className="chat-command-menu__state">
            {!hasProject ? t('chat.command.chooseProject') : loading ? <>
              <LoaderCircle className="chat-command-menu__state-icon is-spinning" size={14} />
              <span>{t('chat.command.searchingFiles')}</span>
            </> : loadError || t('chat.command.noFiles')}
          </div>
        </> : hasFiles && loadError ? <div className="chat-command-menu__state">{loadError}</div> : null}
      </div>
    </div>
  );
});

function mentionOption(item: ChatMentionItem) {
  const className = 'chat-command-menu__item-icon';
  switch (item.kind) {
    case 'agent': {
      const { name, avatar } = item.agent;
      return { name: item.label, title: item.label, icon: <span className={className}>
        <CollaborationFeatureAvatar identity={{ displayName: item.label, avatarSeed: name, avatar }} size={15} />
      </span> };
    }
    case 'design':
      return { name: chatDesignTitle(item.owner), title: item.owner.directory ?? item.owner.ref.path,
        description: item.owner.directory, icon: <PanelsTopLeft size={15} className={className} /> };
    case 'app':
      return { name: item.app.name, title: item.app.name,
        icon: <PresetAvatar avatar={item.app.avatar} color={item.app.avatarColor} variant="inline" className={className} /> };
    case 'workspace':
      return { name: item.entry.name, title: item.entry.path, description: item.entry.parent,
        icon: <WorkspaceEntryIcon className={className} path={item.entry.path} type={item.entry.kind} /> };
    case 'browser-tab':
      return { name: item.tab.title || item.tab.url, title: item.tab.url, description: item.tab.url,
        icon: <span className={className}><BrowserFavicon faviconUrl={item.tab.faviconUrl ?? null} loading={false} /></span> };
  }
}
