import { workspaceProjectRoots } from '@setsuna-desktop/contracts';
import type {
  DesktopRuntimeClient,
  ForkThreadInput,
  RuntimeThread,
  RuntimeThreadSummary,
  UpdateWorkspaceProjectInput,
  WorkspaceProject,
} from '@setsuna-desktop/contracts';
import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useLatestRequestGuard } from '../../shared/hooks/useLatestRequestGuard.js';
import type { ChatFindRequest, ChatSearchMatch, MainView } from '../types.js';
import { isFeatureConversationView } from '../mainViews.js';
import { isThreadDeletionCancelled, runtimeClientErrorMessage, RuntimeClientError } from '../../services/runtime-client/runtimeClientErrors.js';
import { isHomeConversationThread } from '../../services/runtime-client/runtimeThreadRelations.js';
import type { SidebarSearchCategory } from '../sidebar/sidebarSearchTypes.js';
import { readSidebarSortMode } from '../sidebar/sidebarOrder.js';
import { useSidebarIdPreference } from '../sidebar/useStoredSidebarIds.js';
import { mostRecentChatProjectId } from '../sidebar/useThreadGroups.js';

const COLLAPSED_PROJECTS_STORAGE_KEY = 'setsuna-collapsed-projects-v1';

type DesktopNavigationOptions = {
  activeProjectId: string | null;
  activeView: MainView;
  client: DesktopRuntimeClient;
  confirmDiscardProjectFile: () => Promise<boolean>;
  currentThread: RuntimeThread | null;
  resolveNewChatDraftId?: (projectId: string | null) => string | null;
  onNewThreadProjectChange?: (projectId: string | null) => void;
  onError: (message: string) => void;
  projects: WorkspaceProject[];
  reloadThreads: () => Promise<RuntimeThreadSummary[]>;
  resetNewThreadWorkspacePanels: (projectId: string | null) => void;
  resetProjectWorkspaceState: () => void;
  resetThreadWorkspacePanels: (threadId: string) => void;
  setActiveProjectId: Dispatch<SetStateAction<string | null>>;
  setActiveView(view: MainView): void;
  setCurrentThread: Dispatch<SetStateAction<RuntimeThread | null>>;
  setNewThreadDraftId?: (draftId: string | null) => void;
  setProjects: Dispatch<SetStateAction<WorkspaceProject[]>>;
  threadsByProjectId: Map<string, RuntimeThreadSummary[]>;
};

type ProjectEditorState =
  | { mode: 'create' }
  | { mode: 'edit'; project: WorkspaceProject };

export function useDesktopNavigation({
  activeProjectId,
  activeView,
  client,
  confirmDiscardProjectFile,
  currentThread,
  resolveNewChatDraftId,
  onNewThreadProjectChange,
  onError,
  projects,
  reloadThreads,
  resetNewThreadWorkspacePanels,
  resetProjectWorkspaceState,
  resetThreadWorkspacePanels,
  setActiveProjectId,
  setActiveView,
  setCurrentThread,
  setNewThreadDraftId,
  setProjects,
  threadsByProjectId,
}: DesktopNavigationOptions) {
  const [sidebarSearchTarget, setSidebarSearchTarget] = useState<{
    category: SidebarSearchCategory;
    projectId: string | null;
  } | null>(null);
  const [sidebarSearchValue, setSidebarSearchValue] = useState('');
  const [projectsCollapsed, setProjectsCollapsed] = useState(false);
  const [sessionsCollapsed, setSessionsCollapsed] = useState(false);
  const { ids: collapsedProjectIds, toggle: toggleCollapsedProject, remove: removeCollapsedProject } =
    useSidebarIdPreference(COLLAPSED_PROJECTS_STORAGE_KEY, 'sidebar.projectCollapseSaveFailed', onError);
  const [forceExpandedProjectIds, setForceExpandedProjectIds] = useState<Set<string>>(() => new Set());
  const [projectEditor, setProjectEditor] = useState<ProjectEditorState | null>(null);
  const [projectActionMenuId, setProjectActionMenuId] = useState<string | null>(null);
  const [threadActionMenuId, setThreadActionMenuId] = useState<string | null>(null);
  const [renamingThread, setRenamingThread] = useState<RuntimeThreadSummary | null>(null);
  const [renameThreadTitle, setRenameThreadTitle] = useState('');
  const navigationRequests = useLatestRequestGuard();
  const [pendingChatThreadId, setPendingChatThreadId] = useState<string | null>(null);
  const beginNavigation = useCallback(() => {
    // Every destination (including a new draft or another view) supersedes the pending chat.
    setPendingChatThreadId(null);
    return navigationRequests.begin();
  }, [navigationRequests]);
  const findSequence = useRef(0);
  const [findInChatRequest, setFindInChatRequest] = useState<ChatFindRequest>();
  const requestChatFind = useCallback((threadId: string, match?: ChatSearchMatch) => {
    setFindInChatRequest({ threadId, match, requestId: ++findSequence.current });
  }, []);
  const consumeChatFind = useCallback((requestId: number) => {
    setFindInChatRequest((current) => current?.requestId === requestId ? undefined : current);
  }, []);
  const currentThreadId = currentThread?.id ?? null;
  const currentProjectId = currentThread ? currentThread.projectId ?? null : activeProjectId;
  const currentWorkspaceId = currentThread?.workspaceId ?? currentThread?.projectId ?? currentThread?.id ?? activeProjectId;
  const canRememberChatSelection = !currentThread || isHomeConversationThread(currentThread);
  const openSidebarSearch = useCallback((category: SidebarSearchCategory = 'all') => {
    setSidebarSearchValue('');
    setSidebarSearchTarget({ category, projectId: currentProjectId });
  }, [currentProjectId]);
  const closeSidebarSearch = useCallback(() => setSidebarSearchTarget(null), []);
  const activeViewRef = useRef(activeView);
  activeViewRef.current = activeView;
  const viewBeforeSettings = useRef<MainView>('chat');
  const chatBeforeFeatureView = useRef<{ threadId: string | null; projectId: string | null } | null>(null);
  const reportFailure = useCallback((error: unknown) => {
    if (!isThreadDeletionCancelled(error)) onError(runtimeClientErrorMessage(error));
  }, [onError]);

  const changeView = useCallback(async (action: SetStateAction<MainView>) => {
    const nextView = typeof action === 'function' ? action(activeViewRef.current) : action;
    if (nextView === activeViewRef.current) return;
    const isLatest = beginNavigation();
    if (isFeatureConversationView(activeViewRef.current) && !isFeatureConversationView(nextView)) {
      const previous = chatBeforeFeatureView.current ?? { threadId: null, projectId: null };
      if (currentThreadId !== previous.threadId || currentProjectId !== previous.projectId) {
        if (!await confirmDiscardProjectFile() || !isLatest()) return;
        let thread: RuntimeThread | null = null;
        if (previous.threadId) {
          try { thread = await client.getThread(previous.threadId); }
          catch (error) {
            if (!isLatest()) return;
            if (!(error instanceof RuntimeClientError) || error.code !== 'thread_not_found') throw error;
          }
        }
        if (!isLatest()) return;
        const projectId = thread ? thread.projectId ?? null : previous.projectId;
        const workspaceId = thread?.workspaceId ?? thread?.projectId ?? thread?.id ?? projectId;
        if (workspaceId !== currentWorkspaceId) resetProjectWorkspaceState();
        setActiveProjectId(projectId);
        // A deletion event cannot be replayed after its stream is removed.
        // Restore a fresh snapshot, or the project's new-chat slot if deleted.
        setCurrentThread(thread);
      }
    }
    if (isFeatureConversationView(nextView) && !isFeatureConversationView(activeViewRef.current)) {
      // Feature views borrow the conversation surface, not the chat destination.
      // Preserve null as well: a new-chat draft must return to its own slot.
      chatBeforeFeatureView.current = {
        threadId: canRememberChatSelection ? currentThreadId : null,
        projectId: canRememberChatSelection ? currentProjectId : null,
      };
    }
    // 通过离页检查后再记录来源，设置内的分区切换共用这个返回目标。
    if (nextView === 'settings') viewBeforeSettings.current = activeViewRef.current;
    activeViewRef.current = nextView;
    setActiveView(nextView);
  }, [canRememberChatSelection, client, confirmDiscardProjectFile, currentProjectId, currentThreadId, currentWorkspaceId, beginNavigation, resetProjectWorkspaceState, setActiveProjectId, setActiveView, setCurrentThread]);

  const returnFromSettings = useCallback(() => changeView(viewBeforeSettings.current).catch(reportFailure), [changeView, reportFailure]);

  const closeNavigationMenus = useCallback(() => {
    setProjectActionMenuId(null);
    setThreadActionMenuId(null);
  }, []);

  const expandProject = useCallback((projectId: string) => {
    setProjectsCollapsed(false);
    removeCollapsedProject(projectId);
    setForceExpandedProjectIds((current) => {
      if (current.has(projectId)) return current;
      const next = new Set(current);
      next.add(projectId);
      return next;
    });
  }, [removeCollapsedProject]);

  // New-chat entry points restore draft slots, including browser tabs referenced
  // by the draft. Panel ownership transfers when the first thread is created.
  const selectDraft = useCallback((projectId: string | null, draft?: string | null | (() => string | null | void)) => {
    const requested = typeof draft === 'function' ? draft() ?? null : draft;
    setNewThreadDraftId?.(requested === undefined ? resolveNewChatDraftId?.(projectId) ?? null : requested);
  }, [resolveNewChatDraftId, setNewThreadDraftId]);

  const startCurrentThread = useCallback(async () => {
    const isLatest = beginNavigation();
    if (!await confirmDiscardProjectFile() || !isLatest()) return;
    const currentProject = projects.find((project) => project.id === activeProjectId);
    // 快捷键在侧栏隐藏时也可新建对话，只从仍可用的项目里选择草稿归属。
    const projectId = readSidebarSortMode() === 'recent'
      ? mostRecentChatProjectId(projects, threadsByProjectId) ?? currentProject?.id ?? projects[0]?.id ?? null
      : currentProject?.id ?? null;
    setActiveView('chat');
    setThreadActionMenuId(null);
    setProjectActionMenuId(null);
    if (currentWorkspaceId !== projectId) resetProjectWorkspaceState();
    setActiveProjectId(projectId);
    selectDraft(projectId);
    setCurrentThread(null);
    if (projectId) {
      expandProject(projectId);
    } else {
      setSessionsCollapsed(false);
    }
  }, [activeProjectId, confirmDiscardProjectFile, currentWorkspaceId, expandProject, beginNavigation, projects, resetProjectWorkspaceState, selectDraft, setActiveProjectId, setActiveView, setCurrentThread, threadsByProjectId]);

  const startGlobalThread = useCallback(async (prepareDraft?: () => string | null | void): Promise<boolean> => {
    const isLatest = beginNavigation();
    if (!await confirmDiscardProjectFile() || !isLatest()) return false;
    // Prepare the unsent destination before exposing it; persistence belongs to first send.
    selectDraft(null, prepareDraft);
    setActiveView('chat');
    setSessionsCollapsed(false);
    setThreadActionMenuId(null);
    setProjectActionMenuId(null);
    resetProjectWorkspaceState();
    setActiveProjectId(null);
    setCurrentThread(null);
    return true;
  }, [confirmDiscardProjectFile, beginNavigation, resetProjectWorkspaceState, selectDraft, setActiveProjectId, setActiveView, setCurrentThread]);

  const startProjectThread = useCallback(
    async (projectId: string, draft?: string | (() => string) | null) => {
      const isLatest = beginNavigation();
      if (!await confirmDiscardProjectFile() || !isLatest()) return false;
      selectDraft(projectId, draft);
      setActiveView('chat');
      setThreadActionMenuId(null);
      setProjectActionMenuId(null);
      if (projectId !== currentWorkspaceId) resetProjectWorkspaceState();
      setActiveProjectId(projectId);
      expandProject(projectId);
      setCurrentThread(null);
      return true;
    },
    [confirmDiscardProjectFile, currentWorkspaceId, expandProject, beginNavigation, resetProjectWorkspaceState, selectDraft, setActiveProjectId, setActiveView, setCurrentThread],
  );

  const selectThreadInView = useCallback(
    async (destination: string | (() => Promise<string>), view: MainView): Promise<boolean> => {
      // Feature callbacks may finish after their route has already unmounted.
      if (view !== 'chat' && view !== activeViewRef.current) return false;
      // Keep the loading surface mounted across rapid selections.
      const isLatest = navigationRequests.begin();
      let thread: RuntimeThread;
      try {
        if (!await confirmDiscardProjectFile() || !isLatest()) return false;
        setThreadActionMenuId(null);
        // Lazy assistant creation and the subsequent read share the same navigation guard.
        const threadId = typeof destination === 'string' ? destination : await destination();
        if (!isLatest()) return false;
        if (view === 'chat' && activeViewRef.current === 'chat' && threadId !== currentThreadId) {
          // Only the visible selection moves early. Drafts, SSE and history need a real snapshot.
          setPendingChatThreadId(threadId);
        }
        thread = await client.getThread(threadId);
      } catch (error) {
        if (!isLatest()) return false;
        throw error;
      } finally {
        if (isLatest()) setPendingChatThreadId(null);
      }
      if (!isLatest()) return false;
      // Commit the route with its thread, so history never sees the old chat on
      // an intermediate page while the requested conversation is still loading.
      setActiveView(view);
      if (view === 'chat') setNewThreadDraftId?.(null);
      if ((thread.workspaceId ?? thread.projectId ?? thread.id) !== currentWorkspaceId) resetProjectWorkspaceState();
      if (thread.projectId) {
        setActiveProjectId(thread.projectId);
        expandProject(thread.projectId);
      } else {
        setActiveProjectId(null);
      }
      setCurrentThread(thread);
      return true;
    },
    [client, confirmDiscardProjectFile, currentThreadId, currentWorkspaceId, expandProject, navigationRequests, resetProjectWorkspaceState, setActiveProjectId, setActiveView, setCurrentThread, setNewThreadDraftId],
  );

  const selectChatThread = useCallback(async (threadId: string, match?: ChatSearchMatch) => {
    if (activeView === 'chat' && currentThread?.id === threadId) {
      // Returning to the visible chat cancels a pending switch without reloading its workspace.
      beginNavigation();
      setThreadActionMenuId(null);
    } else if (!await selectThreadInView(threadId, 'chat')) return;
    if (match) requestChatFind(threadId, match);
  }, [activeView, currentThread?.id, beginNavigation, requestChatFind, selectThreadInView]);

  const selectThread = useCallback(async (threadId: string) => {
    await selectChatThread(threadId).catch(reportFailure);
  }, [reportFailure, selectChatThread]);

  const forkThreadFromId = useCallback(async (threadId: string, input: ForkThreadInput) => {
    const isLatest = beginNavigation();
    if (!await confirmDiscardProjectFile() || !isLatest()) return;
    const forked = await client.forkThread(threadId, input);
    await reloadThreads();
    // Worktree creation can outlive navigation to another conversation.
    if (!isLatest()) return;
    if ((forked.workspaceId ?? forked.projectId ?? forked.id) !== currentWorkspaceId) resetProjectWorkspaceState();
    setActiveView('chat');
    setActiveProjectId(forked.projectId ?? null);
    setNewThreadDraftId?.(null);
    if (forked.projectId) expandProject(forked.projectId);
    setCurrentThread(forked);
  }, [client, confirmDiscardProjectFile, currentWorkspaceId, expandProject, beginNavigation, reloadThreads, resetProjectWorkspaceState, setActiveProjectId, setActiveView, setCurrentThread, setNewThreadDraftId]);

  const forkThread = useCallback(async (input: ForkThreadInput) => {
    if (currentThread) await forkThreadFromId(currentThread.id, input);
  }, [currentThread, forkThreadFromId]);

  const selectNewThreadProject = useCallback(async (projectId: string | null) => {
    if (currentThread || projectId === activeProjectId) return;
    if (projectId !== null && !projects.some((project) => project.id === projectId)) return;
    const isLatest = beginNavigation();
    if (!await confirmDiscardProjectFile() || !isLatest()) return;
    onNewThreadProjectChange?.(projectId);
    resetProjectWorkspaceState();
    setActiveProjectId(projectId);
    if (projectId) expandProject(projectId);
  }, [activeProjectId, confirmDiscardProjectFile, currentThread, expandProject, beginNavigation, onNewThreadProjectChange, projects, resetProjectWorkspaceState, setActiveProjectId]);

  const openRenameThread = useCallback((thread: RuntimeThreadSummary) => {
    setThreadActionMenuId(null);
    setRenamingThread(thread);
    setRenameThreadTitle(thread.title);
  }, []);

  const closeRenameThread = useCallback(() => {
    setRenamingThread(null);
    setRenameThreadTitle('');
  }, []);

  const saveRenameThread = useCallback(async () => {
    if (!renamingThread) return;
    const title = renameThreadTitle.trim();
    if (!title) return;
    try {
      const updated = await client.updateThread(renamingThread.id, { title });
      setCurrentThread((thread) => (thread?.id === updated.id ? updated : thread));
      await reloadThreads();
      closeRenameThread();
    } catch (error) {
      reportFailure(error);
    }
  }, [client, closeRenameThread, reloadThreads, renameThreadTitle, renamingThread, reportFailure, setCurrentThread]);

  const hideThreadFromNavigation = useCallback(
    async (thread: RuntimeThreadSummary, persist: () => Promise<unknown>, deleting = false) => {
      // Deletion checks every window in main; do not discard this window's draft
      // early, since another window can still cancel or the request can fail.
      if (!deleting && currentThread?.id === thread.id && !await confirmDiscardProjectFile()) return;
      const isLatest = beginNavigation();
      setThreadActionMenuId(null);
      try {
        await persist();
      } catch (error) {
        if (isThreadDeletionCancelled(error)) return;
        throw error;
      }
      resetThreadWorkspacePanels(thread.id);
      const nextThreads = await reloadThreads();
      if (!isLatest()) return;
      if (currentThread?.id !== thread.id) return;
      const fallbackSummary =
        (thread.projectId ? nextThreads.find((item) => item.projectId === thread.projectId) : nextThreads.find((item) => !item.projectId)) ??
        nextThreads[0];
      if (!fallbackSummary) {
        resetProjectWorkspaceState();
        setCurrentThread(null);
        return;
      }
      const fallback = await client.getThread(fallbackSummary.id);
      if (!isLatest()) return;
      if ((fallback.workspaceId ?? fallback.projectId ?? fallback.id) !== currentWorkspaceId) resetProjectWorkspaceState();
      if (fallback.projectId) {
        setActiveProjectId(fallback.projectId);
        expandProject(fallback.projectId);
      } else {
        setActiveProjectId(null);
      }
      setCurrentThread(fallback);
    },
    [client, confirmDiscardProjectFile, currentThread?.id, currentWorkspaceId, expandProject, beginNavigation, reloadThreads, resetProjectWorkspaceState, resetThreadWorkspacePanels, setActiveProjectId, setCurrentThread],
  );

  const archiveThread = useCallback(
    (thread: RuntimeThreadSummary) => hideThreadFromNavigation(thread, () => client.updateThread(thread.id, { archived: true })).catch(reportFailure),
    [client, hideThreadFromNavigation, reportFailure],
  );

  const deleteThread = useCallback(
    (thread: RuntimeThreadSummary) => hideThreadFromNavigation(thread, () => client.deleteThread(thread.id), true).catch(reportFailure),
    [client, hideThreadFromNavigation, reportFailure],
  );

  const toggleProjectCollapsed = useCallback((projectId: string) => {
    if (!toggleCollapsedProject(projectId)) return;
    setForceExpandedProjectIds((current) => {
      if (!current.has(projectId)) return current;
      const next = new Set(current);
      next.delete(projectId);
      return next;
    });
  }, [toggleCollapsedProject]);

  const openCreateProject = useCallback(() => {
    setProjectActionMenuId(null);
    setProjectEditor({ mode: 'create' });
  }, []);

  const editProject = useCallback((project: WorkspaceProject) => {
    setProjectActionMenuId(null);
    setProjectEditor({ mode: 'edit', project });
  }, []);

  const closeProjectEditor = useCallback(() => setProjectEditor(null), []);

  const saveProject = useCallback(async (input: UpdateWorkspaceProjectInput) => {
    if (!projectEditor) return false;
    const existingProject = projectEditor.mode === 'edit' ? projectEditor.project : null;
    const nextPath = input.roots ? input.roots[0]?.path : input.path === undefined
      ? existingProject?.path
      : input.path ?? undefined;
    const rootsChanged = input.roots !== undefined
      && JSON.stringify(input.roots.map(({ id, path }) => ({ id, path })))
        !== JSON.stringify(workspaceProjectRoots(existingProject).map(({ id, path }) => ({ id, path })));
    const pathChanged = existingProject !== null && (existingProject.path !== nextPath || rootsChanged);
    const changesCurrentWorkspace = existingProject === null
      || (existingProject.id === currentProjectId && pathChanged);
    if (changesCurrentWorkspace && !await confirmDiscardProjectFile()) {
      return false;
    }
    const project = existingProject
      ? await client.updateProject(existingProject.id, input)
      : await client.addProject({
          ...(input.name ? { name: input.name } : {}),
          ...(input.conversationDefaults ? { conversationDefaults: input.conversationDefaults } : {}),
          ...(input.icon !== undefined ? { icon: input.icon } : {}),
          ...(input.roots ? { roots: input.roots } : {}),
          ...(nextPath ? { path: nextPath } : {}),
        });
    const list = await client.listProjects();
    setProjects(list.projects);
    if (!existingProject) {
      if (!currentThread) onNewThreadProjectChange?.(project.id);
      setActiveProjectId(project.id);
      expandProject(project.id);
      resetNewThreadWorkspacePanels(project.id);
    }
    if (changesCurrentWorkspace) resetProjectWorkspaceState();
    return true;
  }, [client, confirmDiscardProjectFile, currentProjectId, currentThread, expandProject, onNewThreadProjectChange, projectEditor, resetNewThreadWorkspacePanels, resetProjectWorkspaceState, setActiveProjectId, setProjects]);

  const hideProjectFromNavigation = useCallback(
    async (project: WorkspaceProject, persist: () => Promise<void>) => {
      const isLatest = beginNavigation();
      if (!await confirmDiscardProjectFile() || !isLatest()) return false;
      await persist();
      const list = await client.listProjects();
      const nextThreads = await reloadThreads();
      setProjects(list.projects);
      removeCollapsedProject(project.id);
      setForceExpandedProjectIds((current) => {
        if (!current.has(project.id)) return current;
        const next = new Set(current);
        next.delete(project.id);
        return next;
      });
      for (const thread of threadsByProjectId.get(project.id) ?? []) {
        resetThreadWorkspacePanels(thread.id);
      }
      resetNewThreadWorkspacePanels(project.id);
      if (!isLatest()) return true;
      setActiveProjectId((current) => (current === project.id ? null : current));
      if (currentThread?.projectId === project.id) {
        const fallbackSummary = nextThreads.find((thread) => !thread.projectId) ?? nextThreads[0];
        if (!fallbackSummary) {
          setCurrentThread(null);
        } else {
          const fallback = await client.getThread(fallbackSummary.id);
          if (!isLatest()) return true;
          if (fallback.projectId) {
            setActiveProjectId(fallback.projectId);
            expandProject(fallback.projectId);
          } else {
            setActiveProjectId(null);
          }
          setCurrentThread(fallback);
        }
      }
      resetProjectWorkspaceState();
      return true;
    },
    [client, confirmDiscardProjectFile, currentThread?.projectId, expandProject, beginNavigation, reloadThreads, removeCollapsedProject, resetNewThreadWorkspacePanels, resetProjectWorkspaceState, resetThreadWorkspacePanels, setActiveProjectId, setCurrentThread, setProjects, threadsByProjectId],
  );

  const archiveProject = useCallback(
    (project: WorkspaceProject) => hideProjectFromNavigation(
      project,
      () => client.archiveProject(project.id),
    ).catch((error: unknown) => { reportFailure(error); return false; }),
    [client, hideProjectFromNavigation, reportFailure],
  );

  const removeProject = useCallback(
    (project: WorkspaceProject) => hideProjectFromNavigation(
      project,
      () => client.removeProject(project.id),
    ).catch((error: unknown) => { reportFailure(error); return false; }),
    [client, hideProjectFromNavigation, reportFailure],
  );

  return {
    archiveProject,
    archiveThread,
    changeView,
    deleteThread,
    closeNavigationMenus,
    closeSidebarSearch,
    closeRenameThread,
    collapsedProjectIds,
    expandProject,
    editProject,
    forceExpandedProjectIds,
    openRenameThread,
    openSidebarSearch,
    closeProjectEditor,
    openCreateProject,
    projectEditor,
    projectActionMenuId,
    projectsCollapsed,
    removeProject,
    returnFromSettings,
    renameThreadTitle,
    renamingThread,
    saveRenameThread,
    saveProject,
    selectNewThreadProject,
    pendingChatThreadId,
    selectSearchThread: selectChatThread,
    requestChatFind,
    consumeChatFind,
    findInChatRequest: currentThread?.id === findInChatRequest?.threadId ? findInChatRequest : undefined,
    selectThread,
    selectThreadInView,
    forkThread,
    forkThreadFromId,
    sessionsCollapsed,
    setProjectActionMenuId,
    setProjectsCollapsed,
    setRenameThreadTitle,
    setSessionsCollapsed,
    setSidebarSearchValue,
    setThreadActionMenuId,
    sidebarSearchOpen: sidebarSearchTarget !== null,
    sidebarSearchTarget,
    sidebarSearchValue,
    startCurrentThread,
    startGlobalThread,
    startProjectThread,
    threadActionMenuId,
    toggleProjectCollapsed,
  };
}

export type DesktopNavigationState = ReturnType<typeof useDesktopNavigation>;
