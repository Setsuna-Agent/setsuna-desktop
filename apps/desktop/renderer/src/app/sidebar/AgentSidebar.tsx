import type { ThreadMenuState } from '../thread-menu/useThreadMenu.js';
import { Button, IconButton } from '@setsuna-desktop/renderer-ui';
import type { RuntimeThreadSummary, WorkspaceProject } from '@setsuna-desktop/contracts';
import {
  ChevronDown,
  FolderPlus,
  SquarePen,
} from 'lucide-react';
import {
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { AppSidebar, AppSidebarResizeHandle } from '../../shared/ui/AppSidebar.js';
import { ShortcutTooltip } from '../../shared/ui/ShortcutTooltip.js';
import { AppNavigationIcon } from '../layout/AppNavigationIcon.js';
import { SidebarCollapsibleContent } from './SidebarCollapsibleContent.js';
import { SidebarMenuOpenContext } from './SidebarMenuContext.js';
import { SidebarThreadList } from './SidebarThreadList.js';
import { PinnedSection } from './PinnedSection.js';
import { SidebarProjectList, type SidebarProjectListProps } from './SidebarProjectList.js';
import { useSidebarNavigationHint } from './useSidebarNavigationHint.js';
import { SidebarOrderProvider } from './SidebarOrderProvider.js';

export function AgentSidebar({
  activeProjectId,
  activeThreadId,
  assistantEntries,
  collapsed = false,
  runningThreadId,
  activeView,
  collapsedProjectIds,
  forceExpandedProjectIds,
  globalThreads,
  pinnedThreadIds,
  pinnedThreads,
  pinnedProjectIds,
  pinnedProjects,
  projectActionMenuId,
  projects,
  projectsCollapsed,
  sessionsCollapsed,
  threadActionMenuId,
  threadsByProjectId,
  width,
  maxWidth,
  minWidth,
  onArchiveThread,
  onArchiveProject,
  onCreateCurrentThread,
  onCreateGlobalThread,
  onCreateProjectThread,
  onOpenDesign,
  onEditProject,
  onRemoveProject,
  onResizeStep,
  onResizeStart,
  onCreateProject,
  onToggleProjectCollapsed,
  onSelectThread,
  onToggleProjectActions,
  onToggleProjectsCollapsed,
  onToggleSessionsCollapsed,
  onToggleThreadActions,
  onToggleThreadPin,
  onToggleProjectPin,
  threadMenu,
  onOpenThreadInNewWindow,
  onRenameThread,
}: {
  activeProjectId: string | null;
  activeThreadId?: string | null;
  /** Feature-provided shortcuts below the new chat and design rows. */
  assistantEntries?: ReactNode;
  collapsed?: boolean;
  runningThreadId?: string | null;
  activeView: 'chat' | 'design' | 'capabilities' | 'pull-requests';
  collapsedProjectIds: Set<string>;
  forceExpandedProjectIds: Set<string>;
  globalThreads: RuntimeThreadSummary[];
  pinnedThreadIds: ReadonlySet<string>;
  pinnedThreads: RuntimeThreadSummary[];
  pinnedProjectIds: ReadonlySet<string>;
  pinnedProjects: WorkspaceProject[];
  projectActionMenuId: string | null;
  projects: WorkspaceProject[];
  projectsCollapsed: boolean;
  sessionsCollapsed: boolean;
  threadActionMenuId: string | null;
  threadsByProjectId: Map<string, RuntimeThreadSummary[]>;
  width: number;
  maxWidth: number;
  minWidth: number;
  onArchiveThread: (thread: RuntimeThreadSummary) => void;
  onArchiveProject: (project: WorkspaceProject) => void;
  onCreateCurrentThread: () => void;
  onCreateGlobalThread: () => void;
  onCreateProjectThread: (projectId: string) => void;
  onOpenDesign: () => void;
  onEditProject: (project: WorkspaceProject) => void;
  onRemoveProject: (project: WorkspaceProject) => void;
  onResizeStep: (delta: number) => void;
  onResizeStart: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onCreateProject: () => void;
  onToggleProjectCollapsed: (projectId: string) => void;
  onSelectThread: (threadId: string) => void;
  onToggleProjectActions: (projectId: string) => void;
  onToggleProjectsCollapsed: () => void;
  onToggleSessionsCollapsed: () => void;
  onToggleThreadActions: (threadId: string) => void;
  onToggleThreadPin: (thread: RuntimeThreadSummary) => void;
  onToggleProjectPin: (project: WorkspaceProject) => void;
  threadMenu: ThreadMenuState;
  onOpenThreadInNewWindow: (threadId: string) => void;
  onRenameThread: (thread: RuntimeThreadSummary) => void;
}) {
  const { t } = useI18n();
  const [scrolled, setScrolled] = useState(false);
  const navigationHint = useSidebarNavigationHint(activeView === 'chat' && !collapsed);
  const menuOpen = Boolean(threadActionMenuId || projectActionMenuId);
  const projectListProps: Omit<SidebarProjectListProps, 'projects'> = {
    pinnedThreadIds, pinnedProjectIds, activeProjectId, activeThreadId, runningThreadId,
    collapsedProjectIds, forceExpandedProjectIds, projectActionMenuId, threadActionMenuId, threadsByProjectId,
    onArchiveThread, onArchiveProject, onCreateProjectThread, onEditProject, onRemoveProject,
    threadMenu, onOpenThreadInNewWindow, onRenameThread, onToggleProjectCollapsed, onSelectThread,
    onToggleProjectActions, onToggleProjectPin, onToggleThreadActions, onToggleThreadPin,
  };

  const sidebar = (
    <AppSidebar
      className="desktop-agent-sidebar"
      aria-hidden={collapsed || undefined}
      data-navigation-hint={navigationHint || undefined}
      data-menu-open={menuOpen || undefined}
      data-scrolled={scrolled || undefined}
    >
      <div className="desktop-agent-sidebar__top-actions">
        <ShortcutTooltip commandId="app.newChat" label={t('app.newChat')} placement="bottom">
          <Button variant="ghost" className="desktop-agent-command" onClick={onCreateCurrentThread}>
            <SquarePen className="desktop-agent-command__icon" size={16} aria-hidden="true" />
            <span className="desktop-agent-command__label">{t('app.newChat')}</span>
          </Button>
        </ShortcutTooltip>
        <ShortcutTooltip commandId="app.openDesign" label={t('feature.design.workspace')} placement="bottom">
          <Button
            variant="ghost"
            className={`desktop-agent-command${activeView === 'design' ? ' is-active' : ''}`}
            aria-current={activeView === 'design' ? 'page' : undefined}
            onClick={onOpenDesign}
          >
            <AppNavigationIcon name="design" size={16} className="desktop-agent-command__icon" />
            <span className="desktop-agent-command__label">{t('feature.design.workspace')}</span>
          </Button>
        </ShortcutTooltip>
        {assistantEntries}
      </div>
      <div
        className="desktop-agent-sidebar__body"
        onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 0)}
      >
        <PinnedSection
          projectListProps={projectListProps}
          pinnedProjects={pinnedProjects}
          projects={projects}
          threads={pinnedThreads}
        />
        <ProjectSection
          listProps={projectListProps}
          projects={projects.filter((project) => !pinnedProjectIds.has(project.id))}
          projectsCollapsed={projectsCollapsed}
          showEmpty={projects.length === 0}
          onCreateProject={onCreateProject}
          onToggleProjectsCollapsed={onToggleProjectsCollapsed}
        />
        <GlobalThreadSection
          pinnedThreadIds={pinnedThreadIds}
          activeProjectId={activeProjectId}
          activeThreadId={activeThreadId}
          runningThreadId={runningThreadId}
          globalThreads={globalThreads}
          sessionsCollapsed={sessionsCollapsed}
          threadActionMenuId={threadActionMenuId}
          onArchiveThread={onArchiveThread}
          onCreateGlobalThread={onCreateGlobalThread}
          threadMenu={threadMenu}
          onOpenThreadInNewWindow={onOpenThreadInNewWindow}
          onRenameThread={onRenameThread}
          onSelectThread={onSelectThread}
          onToggleSessionsCollapsed={onToggleSessionsCollapsed}
          onToggleThreadActions={onToggleThreadActions}
          onToggleThreadPin={onToggleThreadPin}
        />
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
    <SidebarMenuOpenContext.Provider value={menuOpen}>{sidebar}</SidebarMenuOpenContext.Provider>
  </SidebarOrderProvider>;
}

function ProjectSection({ projects, listProps, projectsCollapsed, showEmpty, onCreateProject, onToggleProjectsCollapsed }: {
  projects: WorkspaceProject[];
  listProps: Omit<SidebarProjectListProps, 'projects'>;
  projectsCollapsed: boolean;
  showEmpty: boolean;
  onCreateProject(): void;
  onToggleProjectsCollapsed(): void;
}) {
  const { t } = useI18n();
  return (
    <section className="desktop-agent-sidebar__group">
      <div className="desktop-agent-sidebar__section-head">
        <Button variant="ghost" className="desktop-agent-sidebar__section-title-button" type="button" aria-expanded={!projectsCollapsed} onClick={onToggleProjectsCollapsed}>
          <span>{t('sidebar.projects')}</span>
          <ChevronDown className={`desktop-agent-sidebar__section-toggle ${projectsCollapsed ? 'is-collapsed' : ''}`} size={13} />
        </Button>
        <div className="desktop-agent-sidebar__section-actions">
          <ShortcutTooltip commandId="app.addProject" label={t('sidebar.createProject')}>
            <Button variant="ghost"
              className="agent-sidebar-icon-button"
              type="button"
              aria-label={t('sidebar.createProject')}
              onClick={onCreateProject}
            >
              <FolderPlus size={14} />
            </Button>
          </ShortcutTooltip>
        </div>
      </div>
      <SidebarCollapsibleContent open={!projectsCollapsed}>
        {projectsCollapsed ? null : projects.length ? (
          <SidebarProjectList {...listProps} projects={projects} />
        ) : showEmpty ? (
          <div className="desktop-agent-sidebar__empty">{t('sidebar.emptyProjects')}</div>
        ) : null}
      </SidebarCollapsibleContent>
    </section>
  );
}

function GlobalThreadSection({
  pinnedThreadIds,
  activeProjectId,
  activeThreadId,
  runningThreadId,
  globalThreads,
  sessionsCollapsed,
  threadActionMenuId,
  onArchiveThread,
  onCreateGlobalThread,
  threadMenu,
  onOpenThreadInNewWindow,
  onRenameThread,
  onSelectThread,
  onToggleSessionsCollapsed,
  onToggleThreadActions,
  onToggleThreadPin,
}: {
  pinnedThreadIds: ReadonlySet<string>;
  activeProjectId: string | null;
  activeThreadId?: string | null;
  runningThreadId?: string | null;
  globalThreads: RuntimeThreadSummary[];
  sessionsCollapsed: boolean;
  threadActionMenuId: string | null;
  onArchiveThread: (thread: RuntimeThreadSummary) => void;
  onCreateGlobalThread: () => void;
  threadMenu: ThreadMenuState;
  onOpenThreadInNewWindow: (threadId: string) => void;
  onRenameThread: (thread: RuntimeThreadSummary) => void;
  onSelectThread: (threadId: string) => void;
  onToggleSessionsCollapsed: () => void;
  onToggleThreadActions: (threadId: string) => void;
  onToggleThreadPin: (thread: RuntimeThreadSummary) => void;
}) {
  const { t } = useI18n();

  return (
    <section className="desktop-agent-sidebar__group">
      <div className="desktop-agent-sidebar__section-head">
        <Button variant="ghost"
          className="desktop-agent-sidebar__section-title-button"
          type="button"
          aria-expanded={!sessionsCollapsed}
          onClick={onToggleSessionsCollapsed}
        >
          <span>{t('sidebar.chats')}</span>
          <ChevronDown className={`desktop-agent-sidebar__section-toggle ${sessionsCollapsed ? 'is-collapsed' : ''}`} size={13} />
        </Button>
        <div className="desktop-agent-sidebar__section-actions">
          <IconButton className="agent-sidebar-icon-button" label={t('app.newChat')} onClick={onCreateGlobalThread}>
            <SquarePen size={14} aria-hidden="true" />
          </IconButton>
        </div>
      </div>
      <SidebarCollapsibleContent open={!sessionsCollapsed}>
        {sessionsCollapsed ? null : globalThreads.length ? (
          <SidebarThreadList
            menuThreadId={threadActionMenuId}
            runningThreadId={runningThreadId}
            selectedThreadId={!activeProjectId ? activeThreadId : null}
            threads={globalThreads.filter((thread) => !pinnedThreadIds.has(thread.id))}
            variant="global"
            onArchive={onArchiveThread}
            threadMenu={threadMenu}
            onOpenInNewWindow={onOpenThreadInNewWindow}
            onRename={onRenameThread}
            onSelect={onSelectThread}
            onToggleMenu={onToggleThreadActions}
            onTogglePin={onToggleThreadPin}
          />
        ) : (
          <div className="desktop-agent-sidebar__empty">{t('sidebar.emptyGlobalChats')}</div>
        )}
      </SidebarCollapsibleContent>
    </section>
  );
}
