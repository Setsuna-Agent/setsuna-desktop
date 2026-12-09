import type { RuntimeThreadSummary, WorkspaceProject } from '@setsuna-desktop/contracts';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { DesktopNavigationState } from '../controller/useDesktopNavigation.js';
import { AgentSidebar } from '../sidebar/AgentSidebar.js';
import { AssistantSidebarEntry } from '../../composition/assistants/AssistantSidebarEntry.js';
import type { AssistantConversationEntry } from '../../composition/assistants/useAssistantConversationEntry.js';
import type { ThreadMenuState } from '../thread-menu/useThreadMenu.js';
import type { PinnedThreadsState } from '../sidebar/usePinnedThreads.js';
import type { PinnedProjectsState } from '../sidebar/usePinnedProjects.js';
import type { MainView } from '../types.js';

export function AppSidebarSurface({
  visible,
  assistantEntry,
  threadMenu,
  pins,
  projectPins,
  activeProjectId,
  activeThreadId,
  runningThreadId,
  activeView,
  globalThreads,
  navigation,
  projects,
  sidebarCollapsed,
  threadsByProjectId,
  width,
  maxWidth,
  minWidth,
  onOpenDesign,
  onResizeStep,
  onResizeStart,
  onOpenThreadInNewWindow,
}: {
  visible?: boolean;
  assistantEntry: AssistantConversationEntry;
  threadMenu: ThreadMenuState;
  pins: PinnedThreadsState;
  projectPins: PinnedProjectsState;
  activeProjectId: string | null;
  activeThreadId?: string | null;
  runningThreadId?: string | null;
  activeView: MainView;
  globalThreads: RuntimeThreadSummary[];
  navigation: DesktopNavigationState;
  projects: WorkspaceProject[];
  sidebarCollapsed: boolean;
  threadsByProjectId: Map<string, RuntimeThreadSummary[]>;
  width: number;
  maxWidth: number;
  minWidth: number;
  onOpenDesign: () => void;
  onResizeStep: (delta: number) => void;
  onResizeStart: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onOpenThreadInNewWindow: (threadId: string) => void;
}) {
  const { pinnedThreadIds, pinnedThreads, togglePinnedThread } = pins;
  const { pinnedProjectIds, pinnedProjects, togglePinnedProject } = projectPins;
  const shouldRender = visible ?? activeView === 'chat';
  if (!shouldRender) return null;
  const chatActive = activeView === 'chat';

  return (
    <AgentSidebar
      threadMenu={threadMenu}
      activeProjectId={chatActive ? activeProjectId : null}
      activeThreadId={chatActive ? activeThreadId : null}
      collapsed={sidebarCollapsed}
      runningThreadId={runningThreadId}
      activeView={activeView === 'design' ? 'design' : 'chat'}
      assistantEntries={<AssistantSidebarEntry activeThreadId={chatActive ? activeThreadId : null} entry={assistantEntry} />}
      collapsedProjectIds={navigation.collapsedProjectIds}
      forceExpandedProjectIds={navigation.forceExpandedProjectIds}
      globalThreads={globalThreads}
      pinnedThreadIds={pinnedThreadIds}
      pinnedThreads={pinnedThreads}
      pinnedProjectIds={pinnedProjectIds}
      pinnedProjects={pinnedProjects}
      onToggleProjectPin={togglePinnedProject}
      onToggleThreadPin={togglePinnedThread}
      onCloseMenus={navigation.closeNavigationMenus}
      projectActionMenuId={navigation.projectActionMenuId}
      projects={projects}
      projectsCollapsed={navigation.projectsCollapsed}
      sessionsCollapsed={navigation.sessionsCollapsed}
      threadActionMenuId={navigation.threadActionMenuId}
      threadsByProjectId={threadsByProjectId}
      width={width}
      maxWidth={maxWidth}
      minWidth={minWidth}
      onArchiveThread={(thread) => void navigation.archiveThread(thread)}
      onArchiveProject={(project) => {
        navigation.setProjectActionMenuId(null);
        void navigation.archiveProject(project);
      }}
      onCreateCurrentThread={() => {
        navigation.startCurrentThread();
      }}
      onCreateGlobalThread={() => {
        navigation.startGlobalThread();
      }}
      onCreateProjectThread={(projectId) => {
        navigation.startProjectThread(projectId);
      }}
      onOpenDesign={onOpenDesign}
      onEditProject={navigation.editProject}
      onRemoveProject={(project) => {
        navigation.setProjectActionMenuId(null);
        void navigation.removeProject(project);
      }}
      onResizeStep={onResizeStep}
      onResizeStart={onResizeStart}
      onCreateProject={navigation.openCreateProject}
      onToggleProjectCollapsed={navigation.toggleProjectCollapsed}
      onSelectThread={(threadId) => void navigation.selectThread(threadId)}
      onToggleProjectActions={(projectId) => navigation.setProjectActionMenuId((current) => (current === projectId ? null : projectId))}
      onToggleProjectsCollapsed={() => navigation.setProjectsCollapsed((value) => !value)}
      onToggleSessionsCollapsed={() => navigation.setSessionsCollapsed((value) => !value)}
      onToggleThreadActions={(threadId) => navigation.setThreadActionMenuId((current) => (current === threadId ? null : threadId))}
      onOpenThreadInNewWindow={onOpenThreadInNewWindow}
      onRenameThread={navigation.openRenameThread}
    />
  );
}
