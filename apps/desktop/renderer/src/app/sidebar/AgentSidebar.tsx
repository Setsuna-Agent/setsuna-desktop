import { Button, Dropdown, IconButton, NewChatIcon, Tooltip } from '@setsuna-desktop/renderer-ui';
import type { RuntimeThreadSummary, WorkspaceProject } from '@setsuna-desktop/contracts';
import {
  ArrowDownWideNarrow,
  ChevronDown,
  Clock3,
  FolderClosed,
  FolderPlus,
} from 'lucide-react';
import {
  useEffect,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { AppSidebar, AppSidebarResizeHandle } from '../../shared/ui/AppSidebar.js';
import { ShortcutTooltip } from '../../shared/ui/ShortcutTooltip.js';
import { AppNavigationIcon } from '../layout/AppNavigationIcon.js';
import { SidebarCollapsibleContent } from './SidebarCollapsibleContent.js';
import { SidebarHoverCardGroup } from './SidebarHoverCard.js';
import { SidebarMenuOpenContext } from './SidebarMenuContext.js';
import { RecentSidebarThreadList, SidebarThreadList } from './SidebarThreadList.js';
import { PinnedSection } from './PinnedSection.js';
import { SidebarProjectList, type SidebarProjectListProps } from './SidebarProjectList.js';
import { useSidebarNavigationHint } from './useSidebarNavigationHint.js';
import { SidebarOrderProvider } from './SidebarOrderProvider.js';
import { useSidebarSortMode } from './useSidebarSortMode.js';

export function AgentSidebar({
  assistantEntries,
  collapsed = false,
  activeView,
  globalThreads,
  pinnedThreads,
  pinnedProjects,
  projects,
  projectsCollapsed,
  sessionsCollapsed,
  width,
  maxWidth,
  minWidth,
  onCloseMenus,
  onCreateCurrentThread,
  onCreateGlobalThread,
  onOpenDesign,
  onResizeStep,
  onResizeStart,
  onCreateProject,
  onToggleProjectsCollapsed,
  onToggleSessionsCollapsed,
  ...projectListProps
}: SidebarProjectListProps & {
  /** Feature-provided shortcuts below the new chat and design rows. */
  assistantEntries?: ReactNode;
  collapsed?: boolean;
  activeView: 'chat' | 'design' | 'capabilities' | 'pull-requests';
  globalThreads: RuntimeThreadSummary[];
  pinnedThreads: RuntimeThreadSummary[];
  pinnedProjects: WorkspaceProject[];
  projectsCollapsed: boolean;
  sessionsCollapsed: boolean;
  width: number;
  maxWidth: number;
  minWidth: number;
  onCloseMenus: () => void;
  onCreateCurrentThread: () => void;
  onCreateGlobalThread: () => void;
  onOpenDesign: () => void;
  onResizeStep: (delta: number) => void;
  onResizeStart: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onCreateProject: () => void;
  onToggleProjectsCollapsed: () => void;
  onToggleSessionsCollapsed: () => void;
}) {
  const { t } = useI18n();
  const [scrolled, setScrolled] = useState(false);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [recentCollapsed, setRecentCollapsed] = useState(false);
  const { sortMode, changeSortMode, bodyRef } = useSidebarSortMode(onCloseMenus);
  const byProject = sortMode === 'project';
  const navigationHint = useSidebarNavigationHint(activeView === 'chat' && !collapsed);
  const { activeThreadId, pinnedProjectIds, pinnedThreadIds, projectActionMenuId, threadActionMenuId } = projectListProps;
  const menuOpen = Boolean(sortMenuOpen || threadActionMenuId || projectActionMenuId);
  useEffect(() => {
    // Portalled menus outlive their hidden anchor when a preview is dismissed.
    if (collapsed && menuOpen) {
      setSortMenuOpen(false);
      onCloseMenus();
    }
  }, [collapsed, menuOpen, onCloseMenus]);
  const threadListProps = {
    menuThreadId: threadActionMenuId,
    runningThreadId: projectListProps.runningThreadId,
    selectedThreadId: byProject && projectListProps.activeProjectId ? null : activeThreadId,
    threadMenu: projectListProps.threadMenu,
    onArchive: projectListProps.onArchiveThread,
    onOpenInNewWindow: projectListProps.onOpenThreadInNewWindow,
    onRename: projectListProps.onRenameThread,
    onSelect: projectListProps.onSelectThread,
    onToggleMenu: projectListProps.onToggleThreadActions,
    onTogglePin: projectListProps.onToggleThreadPin,
  };
  const unpinnedProjects = byProject ? projects.filter((project) => !pinnedProjectIds.has(project.id)) : [];
  const newGlobalChat = (
    <IconButton className="agent-sidebar-icon-button" label={t('app.newChat')} onClick={onCreateGlobalThread}>
      <NewChatIcon size={14} />
    </IconButton>
  );
  const sortLabel = t('sidebar.sortMode');
  const createLabel = t(byProject ? 'sidebar.createProject' : 'sidebar.newChat');
  const CreateIcon = byProject ? FolderPlus : NewChatIcon;
  const sortActions = <>
    {/* placement 指对齐边；左边缘对齐让菜单从按钮下方向右展开。 */}
    <Tooltip title={sortLabel} disabled={sortMenuOpen}>
      <Dropdown placement="bottomLeft" open={sortMenuOpen} onOpenChange={setSortMenuOpen} menu={{ items: [
        {
          key: 'project', label: t('sidebar.sortByProject'), icon: <FolderClosed size={14} aria-hidden="true" />,
          checked: byProject, onClick: () => changeSortMode('project'),
        },
        {
          key: 'recent', label: t('sidebar.sortByRecent'), icon: <Clock3 size={14} aria-hidden="true" />,
          checked: !byProject, onClick: () => changeSortMode('recent'),
        },
      ] }}>
        <IconButton className="agent-sidebar-icon-button desktop-agent-sidebar__sort-button" label={sortLabel} title="">
          <ArrowDownWideNarrow size={14} aria-hidden="true" />
        </IconButton>
      </Dropdown>
    </Tooltip>
    <ShortcutTooltip commandId={byProject ? 'app.addProject' : 'app.newChat'} label={createLabel}>
      <Button variant="ghost" className="agent-sidebar-icon-button" aria-label={createLabel}
        onClick={byProject ? onCreateProject : onCreateCurrentThread}>
        <CreateIcon size={14} aria-hidden="true" />
      </Button>
    </ShortcutTooltip>
  </>;

  const sidebar = (
    <AppSidebar
      className="app-sidebar--list desktop-agent-sidebar"
      aria-hidden={collapsed || undefined}
      data-navigation-hint={navigationHint || undefined}
      data-menu-open={menuOpen || undefined}
      data-scrolled={scrolled || undefined}
    >
      <div className="desktop-agent-sidebar__top-actions">
        <ShortcutTooltip commandId="app.newChat" label={t('app.newChat')} placement="right">
          <Button variant="ghost" className="app-sidebar__item" onClick={onCreateCurrentThread}>
            <NewChatIcon className="app-sidebar__item-icon" size={16} />
            <span className="app-sidebar__item-label">{t('app.newChat')}</span>
          </Button>
        </ShortcutTooltip>
        <ShortcutTooltip commandId="app.openDesign" label={t('feature.design.workspace')} placement="right">
          <Button
            variant="ghost"
            className={`app-sidebar__item${activeView === 'design' ? ' is-active' : ''}`}
            aria-current={activeView === 'design' ? 'page' : undefined}
            onClick={onOpenDesign}
          >
            <AppNavigationIcon name="design" size={16} className="app-sidebar__item-icon" />
            <span className="app-sidebar__item-label">{t('feature.design.workspace')}</span>
          </Button>
        </ShortcutTooltip>
        {assistantEntries}
      </div>
      <div
        ref={bodyRef}
        className="desktop-agent-sidebar__body"
        onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 0)}
      >
        {byProject && <PinnedSection
          projectListProps={projectListProps}
          pinnedProjects={pinnedProjects}
          projects={projects}
          threads={pinnedThreads}
        />}
        <SidebarSection
          titleKey={byProject ? 'sidebar.projects' : 'sidebar.chats'}
          collapsed={byProject ? projectsCollapsed : recentCollapsed}
          onToggle={byProject ? onToggleProjectsCollapsed : () => setRecentCollapsed((value) => !value)}
          actions={sortActions}
        >
          {byProject ? (
            unpinnedProjects.length ? <SidebarProjectList {...projectListProps} projects={unpinnedProjects} />
              : projects.length === 0 && <div className="desktop-agent-sidebar__empty">{t('sidebar.emptyProjects')}</div>
          ) : (
            <RecentSidebarThreadList {...threadListProps} projects={projects} pinnedThreadIds={pinnedThreadIds} scrollRoot={bodyRef}
              globalThreads={globalThreads} threadsByProjectId={projectListProps.threadsByProjectId} />
          )}
        </SidebarSection>
        {byProject && (
          <SidebarSection titleKey="sidebar.chats" collapsed={sessionsCollapsed} onToggle={onToggleSessionsCollapsed} actions={newGlobalChat}>
            {globalThreads.length ? (
              <SidebarThreadList {...threadListProps} variant="global" threads={globalThreads.filter((thread) => !pinnedThreadIds.has(thread.id))} />
            ) : <div className="desktop-agent-sidebar__empty">{t('sidebar.emptyGlobalChats')}</div>}
          </SidebarSection>
        )}
      </div>
      <AppSidebarResizeHandle
        minWidth={minWidth}
        maxWidth={maxWidth}
        width={width}
        onResizeStart={onResizeStart}
        onResizeStep={onResizeStep}
      />
    </AppSidebar>
  );
  return <SidebarOrderProvider>
    <SidebarMenuOpenContext.Provider value={menuOpen || collapsed}>
      <SidebarHoverCardGroup>{sidebar}</SidebarHoverCardGroup>
    </SidebarMenuOpenContext.Provider>
  </SidebarOrderProvider>;
}

function SidebarSection({ titleKey, collapsed, onToggle, actions, children }: {
  titleKey: 'sidebar.projects' | 'sidebar.chats';
  collapsed: boolean;
  onToggle(): void;
  actions: ReactNode;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <section className="desktop-agent-sidebar__group">
      <div className="app-sidebar__group-heading">
        <Button variant="ghost" className="desktop-agent-sidebar__section-title-button" aria-expanded={!collapsed} onClick={onToggle}>
          <span>{t(titleKey)}</span>
          <ChevronDown className={`desktop-agent-sidebar__section-toggle ${collapsed ? 'is-collapsed' : ''}`} size={13} />
        </Button>
        <div className="desktop-agent-sidebar__section-actions">{actions}</div>
      </div>
      <SidebarCollapsibleContent key={titleKey} open={!collapsed}>
        {collapsed ? null : children}
      </SidebarCollapsibleContent>
    </section>
  );
}
