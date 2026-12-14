import { Button, Dropdown } from '@setsuna-desktop/renderer-ui';
import type { WorkspaceProject } from '@setsuna-desktop/contracts';
import { MoreHorizontal, Search } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { ProjectIcon } from '../../shared/ui/ProjectIcon.js';
import { threadMenuItems, type ThreadMenuOptions } from '../thread-menu/threadMenuItems.js';

export function AppChatToolbarTitle({ project, title, menu, menuOpen, onMenuOpenChange, onFindCurrentContent }: {
  project?: WorkspaceProject | null;
  title: ReactNode;
  menu?: ThreadMenuOptions;
  menuOpen?: boolean;
  onMenuOpenChange?: (open: boolean) => void;
  onFindCurrentContent?: () => void;
}) {
  const { t } = useI18n();
  const findOnClose = useRef(false);
  const items = menu ? threadMenuItems(menu, t) : [];
  if (onFindCurrentContent) {
    items.unshift({
      key: 'find',
      label: t('shortcuts.command.findInChat'),
      icon: <Search size={14} />,
      onClick: () => { findOnClose.current = true; },
    });
  }

  return (
    <span className="app-chat-toolbar-title" title={project?.path ?? project?.name}>
      {project ? <ProjectIcon icon={project.icon} className="app-chat-toolbar-title__project-icon" size={15} /> : null}
      <span className="app-chat-toolbar-title__label">{title}</span>
      {menu ? <Dropdown placement="bottomLeft" open={menuOpen} onOpenChange={onMenuOpenChange} menu={{ items }}
        onCloseAutoFocus={(event) => {
          if (!findOnClose.current) return;
          findOnClose.current = false;
          if (!onFindCurrentContent) return;
          // Let the search field take focus after the menu releases it.
          event.preventDefault();
          onFindCurrentContent();
        }}>
        <Button variant="ghost"
          className="app-chat-toolbar-title__more"
          type="button"
          aria-label={t('sidebar.chatActions')}
        >
          <MoreHorizontal size={15} aria-hidden="true" />
        </Button>
      </Dropdown> : null}
    </span>
  );
}
