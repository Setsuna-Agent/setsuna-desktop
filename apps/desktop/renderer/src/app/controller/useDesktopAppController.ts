import { resolveWorkspaceConversationDefaults, workspaceProjectRoots, workspaceProjectForRoot } from '@setsuna-desktop/contracts';
import { useToast } from '@setsuna-desktop/renderer-ui';
import {
  pluginMentionText,
  type CreateThreadWorkspaceInput,
  type RuntimePluginReference,
  type RuntimeConfiguredModelReference,
  type WorkspaceProject,
  type WorkspaceWorktree,
} from '@setsuna-desktop/contracts';
import { isDesignDocumentPath } from '@setsuna-desktop/feature-design/contracts';
import { isFeatureOperationCancelled } from '@setsuna-desktop/feature-core/operation';
import type { ReviewTarget } from '@setsuna-desktop/feature-review/contracts';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type SetStateAction,
} from 'react';
import {
  chatComposerTargetIdentity,
  useChatComposerSession,
} from '../../features/chat/hooks/useChatComposerSession.js';
import { useChatTurnActions } from '../../features/chat/hooks/useChatTurnActions.js';
import { useDesktopWorkbenchLayout } from './useDesktopWorkbenchLayout.js';
import { useDesktopWorkspacePanels } from '../../features/workspace/hooks/useDesktopWorkspacePanels.js';
import { useWorkspaceRecoveryKey } from '../../features/workspace/hooks/useWorkspaceRecoveryKey.js';
import { useProjectWorkspace } from '../../features/workspace/hooks/useProjectWorkspace.js';
import { useWorkspaceFilePanelLifecycle } from '../../features/workspace/hooks/useWorkspaceFilePanelLifecycle.js';
import { useThreadWorkspace } from '../../features/workspace/hooks/useThreadWorkspace.js';
import { useRuntimeClientState } from '../../services/runtime-client/useRuntimeClientState.js';
import { saveChatSelection } from '../../services/runtime-client/runtimeSessionSelection.js';
import { isPrimaryConversationThread } from '../../services/runtime-client/runtimeThreadRelations.js';
import { useIdentityRequestGuard } from '../../shared/hooks/useIdentityRequestGuard.js';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { useThreadGroups } from '../sidebar/useThreadGroups.js';
import type { ChatCapabilitySelectionRequest, MainView } from '../types.js';
import { isConversationView, isFeatureConversationView, usesSplitWorkbench } from '../mainViews.js';
import { useNetworkProxyFeatureView } from '../../composition/NetworkProxyFeatureBoundary.js';
import { useModelProviderFeatureService } from '../../composition/ModelProviderFeatureBoundary.js';
import { useConversationDebugFeatureEnabled } from '../../composition/ConversationDebugFeatureBoundary.js';
import { useUsageFeatureInvalidation } from '../../composition/UsageFeatureBoundary.js';
import { useCapabilitiesRefreshCoordinator } from '../../composition/CapabilitiesRefreshBoundary.js';
import { useReviewFeatureService } from '../../composition/ReviewFeatureBoundary.js';
import { designHomeFilterForLocation, resolveDesignCanvasLocation, useDesignClient } from '../../composition/design/DesignFeatureBoundary.js';
import type { RuntimeTurnSettlement } from '../../services/runtime-client/useRuntimeThreadState.js';
import { useDesktopNavigation } from './useDesktopNavigation.js';
import { useDesignWindowSession } from './useDesignWindowSession.js';
import { useGlobalEscapeMenus } from './useGlobalEscapeMenus.js';
import { useThreadDeletionGuard } from './useThreadDeletionGuard.js';

export function useDesktopAppController() {
  const { t } = useI18n();
  const toast = useToast();
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [newThreadDraftId, setNewThreadDraftId] = useState<string | null>(null);
  const [viewOverride, setActiveView] = useState<MainView>();
  const [designSources, setDesignSources] = useState<readonly WorkspaceProject[]>([]);
  const openDesignView = useRef<() => void>(() => undefined);
  const [capabilitySelectionRequest, setCapabilitySelectionRequest] = useState<ChatCapabilitySelectionRequest | null>(null);
  const capabilitySelectionRequestIdRef = useRef(0);

  const networkProxy = useNetworkProxyFeatureView();
  const modelProvider = useModelProviderFeatureService();
  const conversationDebugEnabled = useConversationDebugFeatureEnabled();
  const invalidateUsage = useUsageFeatureInvalidation();
  const capabilitiesRefresh = useCapabilitiesRefreshCoordinator();
  const review = useReviewFeatureService();
  const designClient = useDesignClient();
  const handleTurnSettled = useCallback((settlement: RuntimeTurnSettlement) => {
    if (settlement.usageChanged) invalidateUsage(settlement.threadId);
    void capabilitiesRefresh.refreshAll();
  }, [capabilitiesRefresh, invalidateUsage]);
  const runtime = useRuntimeClientState({
    activeProjectId,
    modelProvider,
    onThreadDeleted: handleThreadDeleted,
    onRestoreNewThreadDraft: setNewThreadDraftId,
    onTurnSettled: handleTurnSettled,
    review,
    setActiveProjectId,
  });
  const {
    activeTurnId,
    client,
    currentThread,
    loadState,
    projects,
    reloadThreads,
    setActiveTurnId,
    setCurrentThread,
    setError,
    setProjects,
    terminalTurnIdsRef,
    threads,
    windowSessionKey,
    initialWindowThreadId,
  } = runtime;

  useEffect(() => {
    if (loadState !== 'ready') return;
    void capabilitiesRefresh.refreshAll();
  }, [capabilitiesRefresh, loadState]);
  const savedLanguage = runtime.config?.desktopSettings?.interfaceLanguage;
  const previousLanguage = useRef(savedLanguage);
  useEffect(() => {
    if (savedLanguage === previousLanguage.current) return;
    previousLanguage.current = savedLanguage;
    // 等保存后的配置到达再刷新，避免用乐观更新的 UI 语言读取旧的 runtime 文案。
    if (loadState === 'ready') void capabilitiesRefresh.refresh(['skills', 'plugin-management']);
  }, [capabilitiesRefresh, loadState, savedLanguage]);
  const chatTargetIdentity = chatComposerTargetIdentity(
    currentThread?.id,
    currentThread ? null : activeProjectId,
    newThreadDraftId,
  );
  // Recovery is independent of runtime bootstrap; only the selected conversation is read.
  const recoveredWindowKeyRef = useRef<string | null>(null);
  if (loadState === 'ready') recoveredWindowKeyRef.current = windowSessionKey;
  const recoveryWindowKey = recoveredWindowKeyRef.current;
  const { activeView, designLocation, setDesignLocation } = useDesignWindowSession(
    designClient ? recoveryWindowKey : null, viewOverride, Boolean(initialWindowThreadId),
  );
  const latestView = useRef(activeView);
  latestView.current = activeView;
  const workspaceRecoveryKey = useWorkspaceRecoveryKey(recoveryWindowKey);
  const composerSession = useChatComposerSession(chatTargetIdentity, client, recoveryWindowKey);
  const canSaveChatSelection = !isFeatureConversationView(activeView) && (!currentThread || isPrimaryConversationThread(currentThread));
  useEffect(() => {
    if (!recoveryWindowKey || !canSaveChatSelection) return;
    saveChatSelection(recoveryWindowKey, chatTargetIdentity);
  }, [canSaveChatSelection, chatTargetIdentity, recoveryWindowKey]);
  const {
    claimForThread: claimComposerForThread,
    composerKey,
    draft,
    draftSkillReferences,
    draftSendIntent,
    retrievingQueuedInput,
    draftWorkspaceReferences,
    attachmentStore,
    setDraft,
  } = composerSession;
  const reviewRequests = useIdentityRequestGuard(composerKey);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const searchTriggerRef = useRef<HTMLButtonElement | null>(null);

  const effectiveProjectId = currentThread ? currentThread.projectId ?? null : activeProjectId;
  const effectiveProject = effectiveProjectId ? projects.find((project) => project.id === effectiveProjectId) : undefined;
  const conversationProject = useMemo(() => effectiveProject ? {
    ...effectiveProject,
    conversationDefaults: resolveWorkspaceConversationDefaults(effectiveProject, projects),
  } : undefined, [effectiveProject, projects]);
  const activeWorkspaceState = useThreadWorkspace({ client, projectWorkspace: effectiveProject, setError, thread: currentThread });
  const activeWorkspace = activeWorkspaceState.workspace;

  const workspacePanels = useDesktopWorkspacePanels({
    activeProject: activeWorkspace,
    activeView,
    conversationDebugEnabled,
    setError,
    targetIdentity: chatTargetIdentity,
    workspaceStatus: activeWorkspaceState.status,
    windowSessionKey: workspaceRecoveryKey,
  });
  const {
    bottomActivePanel,
    bottomPanelExpanded,
    bottomPanelVisible,
    claimForThread: claimWorkspacePanelsForThread,
    closeWorkspaceMenus,
    openFilePanel,
    panelLauncherMenuOpen,
    sideActivePanel,
    sidePanelTransitionPhase,
    sidePanelVisible,
  } = workspacePanels;
  // 设置页会覆盖整个工作台。保留其后的聊天面板轨道，避免返回时所有已保存宽度
  // 都从零重新动画到原有尺寸。
  const workspacePanelReservesLayout = sidePanelVisible || (activeView === 'settings' && Boolean(sideActivePanel));
  const bottomPanelReservesLayout = bottomPanelVisible || (activeView === 'settings' && bottomPanelExpanded && Boolean(bottomActivePanel));

  const {
    handleSidebarResizeStep,
    handleSidebarResizeStart,
    handleTerminalResizeStep,
    handleTerminalResizeStart,
    handleWorkspaceResizeStep,
    handleWorkspaceResizeStart,
    setSidebarCollapsed,
    sidebarCollapsed,
    toggleWorkspaceMaximized,
    sidebarMaxWidth,
    sidebarMinWidth,
    sidebarWidth,
    terminalMaxHeight,
    terminalHeight,
    terminalMinHeight,
    workspaceLayoutWidth,
    workspaceMaxWidth,
    workspaceMaximized,
    workspaceSinglePane,
    workspaceMinWidth,
    workspaceWidth,
  } = useDesktopWorkbenchLayout(shellRef, {
    activeView,
    bottomPanelVisible: bottomPanelReservesLayout,
    workspaceVisible: workspacePanelReservesLayout,
  });

  const filePanel = [sideActivePanel, bottomActivePanel].find((panel) => panel?.type === 'file' || panel?.type === 'files');
  const fileRootId = filePanel?.rootId ?? workspaceProjectRoots(activeWorkspace)[0]?.id;
  const fileRoot = workspaceProjectRoots(activeWorkspace).find((root) => root.id === fileRootId);
  const fileWorkspace = activeWorkspace && fileRoot ? workspaceProjectForRoot(activeWorkspace, fileRoot.id) : undefined;
  const designOpenRequests = useIdentityRequestGuard(JSON.stringify([activeView, activeWorkspace?.id, fileRootId, designLocation]));
  const openWorkspaceFile = useCallback((filePath: string, rootId?: string) => {
    const isCurrent = designOpenRequests.begin();
    if (designClient && activeWorkspace && isDesignDocumentPath(filePath)) {
      // An asynchronous file read belongs to the view that initiated it.
      if (latestView.current !== activeView) return;
      const homeFilter = designHomeFilterForLocation(designLocation);
      void designClient.resolveResourceRoot({ projectId: activeWorkspace.id, rootId, path: filePath }).then((source) => {
        if (!isCurrent()) return;
        if (source.projectId === activeWorkspace.id && !projects.some(({ id }) => id === activeWorkspace.id)) {
          setDesignSources((sources) => [...sources.filter(({ id }) => id !== activeWorkspace.id), activeWorkspace]);
        }
        setDesignLocation({ ...source, ...(homeFilter ? { homeFilter } : {}) });
        openDesignView.current();
      }).catch((error: unknown) => {
        if (isCurrent() && !isFeatureOperationCancelled(error)) {
          toast.error(t('feature.design.loadFailed', { error: error instanceof Error ? error.message : String(error) }));
        }
      });
      return;
    }
    openFilePanel(filePath, rootId);
  }, [activeView, activeWorkspace, designClient, designLocation, designOpenRequests, openFilePanel, projects, setDesignLocation, t, toast]);
  const projectWorkspace = useProjectWorkspace({
    rootId: fileRootId,
    project: activeWorkspace,
    activeProjectId: activeWorkspace?.id ?? null,
    client,
    onOpenFilePanel: openWorkspaceFile,
    onEntryRenamed: workspacePanels.renameFilePanels,
    onEntryDeleted: workspacePanels.deleteFilePanels,
  });
  const filePanelActions = useWorkspaceFilePanelLifecycle({
    panels: workspacePanels,
    workspace: projectWorkspace,
    projectId: activeWorkspace?.id ?? null,
    workspaceRoot: fileWorkspace?.path,
    rootId: fileRootId,
    targetIdentity: chatTargetIdentity,
  });
  const { globalThreads, threadsByProjectId } = useThreadGroups(threads);
  useThreadDeletionGuard({
    threadId: currentThread?.id ?? null,
    dirty: projectWorkspace.fileDraft.hasUnsavedChanges,
    busy: projectWorkspace.fileDraft.saving || projectWorkspace.entryOperationPending,
  });

  function handleThreadDeleted(threadId: string) {
    composerSession.discardThread(threadId);
    workspacePanels.resetThreadPanelSession(threadId);
    projectWorkspace.resetProjectWorkspaceState();
  }

  const navigation = useDesktopNavigation({
    activeProjectId,
    activeView,
    setNewThreadDraftId,
    client,
    confirmDiscardProjectFile: projectWorkspace.fileDraft.confirmDiscardAllChanges,
    currentThread,
    resolveNewChatDraftId: composerSession.resolveNewChatDraftId,
    onNewThreadProjectChange: composerSession.claimForProject,
    onError: toast.error,
    projects,
    reloadThreads,
    resetNewThreadWorkspacePanels: workspacePanels.resetNewThreadPanelSession,
    resetProjectWorkspaceState: projectWorkspace.resetProjectWorkspaceState,
    resetThreadWorkspacePanels: workspacePanels.resetThreadPanelSession,
    setActiveProjectId,
    setActiveView,
    setCurrentThread,
    setProjects,
    threadsByProjectId,
  });

  const changeView = useCallback((view: SetStateAction<MainView>) => {
    void navigation.changeView(view).catch((error: unknown) => {
      setError(error instanceof Error ? error.message : String(error));
    });
  }, [navigation.changeView, setError]);
  openDesignView.current = () => changeView('design');

  useGlobalEscapeMenus({
    closeNavigationMenus: navigation.closeNavigationMenus,
    closeWorkspaceMenus,
    panelLauncherMenuOpen,
    projectActionMenuId: navigation.projectActionMenuId,
    threadActionMenuId: navigation.threadActionMenuId,
  });

  const claimConversationSessionForThread = useCallback((threadId: string) => {
    claimComposerForThread(threadId);
    claimWorkspacePanelsForThread(threadId);
    setNewThreadDraftId(null);
  }, [claimComposerForThread, claimWorkspacePanelsForThread]);

  const chatActions = useChatTurnActions({
    activeProjectId,
    activeTurnId,
    beforeSend: activeWorkspaceState.ensureAvailableForSend,
    claimComposerForThread: claimConversationSessionForThread,
    client,
    config: runtime.config,
    composerKey,
    currentThread,
    draft,
    expandProject: navigation.expandProject,
    reloadThreads,
    setActiveTurnId,
    setCurrentThread,
    setDraft,
    setError,
    terminalTurnIdsRef,
  });

  const selectSkillForChat = useCallback((skillId: string) => {
    capabilitySelectionRequestIdRef.current += 1;
    changeView('chat');
    setCapabilitySelectionRequest(createChatCapabilitySelectionRequest(
      { kind: 'skill', id: skillId },
      capabilitySelectionRequestIdRef.current,
    ));
  }, [changeView]);

  const selectPluginForChat = useCallback((pluginId: string) => {
    capabilitySelectionRequestIdRef.current += 1;
    changeView('chat');
    setCapabilitySelectionRequest(createChatCapabilitySelectionRequest(
      { kind: 'plugin', id: pluginId },
      capabilitySelectionRequestIdRef.current,
    ));
  }, [changeView]);

  const clearCapabilitySelectionRequest = useCallback((requestId: number) => {
    setCapabilitySelectionRequest((current) => (current?.requestId === requestId ? null : current));
  }, []);

  const startPluginAppChat = useCallback((plugin: RuntimePluginReference, prompt: string) => (
    navigation.startGlobalThread(() => {
      setCapabilitySelectionRequest(null);
      return composerSession.initializeNewThreadDraft(null, `${pluginMentionText(plugin)} ${prompt}`);
    })
  ), [composerSession.initializeNewThreadDraft, navigation.startGlobalThread]);

  const startWorktreeChat = useCallback(async (projectId: string, worktree: WorkspaceWorktree) => {
    await navigation.startProjectThread(projectId, () => composerSession.initializeNewThreadDraft(projectId, '', worktree));
  }, [composerSession.initializeNewThreadDraft, navigation.startProjectThread]);

  const startCurrentThreadReview = useCallback((
    target: ReviewTarget,
    modelSelection?: RuntimeConfiguredModelReference,
    workspace?: CreateThreadWorkspaceInput,
  ) => {
    const isCurrentRequest = reviewRequests.begin();
    runtime.setError(null);
    return runtime.startCurrentThreadReview(target, {
      claimComposerForThread: claimConversationSessionForThread,
      isCurrentRequest,
      modelSelection,
      workspace,
    }).catch((unknownError: unknown) => {
      if (isCurrentRequest()) {
        runtime.setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
      }
      throw unknownError;
    });
  }, [claimConversationSessionForThread, reviewRequests, runtime]);

  const designProjects = useMemo(() => {
    const allProjects = new Map(projects.map((project) => [project.id, project]));
    for (const source of designSources) if (!allProjects.has(source.id)) allProjects.set(source.id, source);
    if (activeWorkspace && activeWorkspace.id === designLocation?.projectId && !allProjects.has(activeWorkspace.id)) {
      allProjects.set(activeWorkspace.id, activeWorkspace);
    }
    return [...allProjects.values()];
  }, [activeWorkspace, designLocation?.projectId, designSources, projects]);
  const designCanvasOpen = activeView === 'design' && Boolean(resolveDesignCanvasLocation(designLocation, designProjects));
  const designHomeActive = activeView === 'design' && !designCanvasOpen;
  const hasPageSidebar = usesSplitWorkbench(activeView) || designHomeActive;
  const shellSidebarState = resolveShellSidebarState(activeView, sidebarCollapsed, designHomeActive);
  const shellStyle = {
    '--app-sidebar-width': shellSidebarState.reservesLayout ? `${sidebarWidth}px` : '0px',
    '--desktop-agent-sidebar-visual-width': `${sidebarWidth}px`,
    '--desktop-settings-nav-width': `${sidebarWidth}px`,
    '--desktop-agent-workspace-width': workspacePanelReservesLayout ? `${workspaceLayoutWidth}px` : '0px',
    '--desktop-agent-workspace-visual-width': `${workspaceLayoutWidth}px`,
    '--app-bottom-panel-height': bottomPanelReservesLayout ? `${terminalHeight}px` : '0px',
  } as CSSProperties;

  const workspaceViewVisible = isConversationView(activeView);
  const shellClassName = [
    activeView === 'chat' ? 'app-shell--chat' : '',
    activeView === 'settings' ? 'desktop-agent-page--settings-open' : '',
    hasPageSidebar ? 'app-shell--split-content' : '',
    workspaceViewVisible && workspaceSinglePane ? 'desktop-agent-page--workspace-focused' : '',
    shellSidebarState.collapsed ? 'desktop-agent-page--sidebar-collapsed' : '',
    bottomPanelVisible ? 'desktop-agent-page--bottom-panel-open' : '',
    workspaceViewVisible && sidePanelTransitionPhase
      ? `desktop-agent-page--workspace-${sidePanelTransitionPhase}`
      : '',
  ].filter(Boolean).join(' ');

  const toolbarTitle = activeView === 'chat' ? currentThread?.title ?? t('app.newChat') : undefined;

  return {
    newThreadDraftId,
    starterLocationDraft: composerSession.starterLocation,
    startWorktreeChat,
    activeProject: conversationProject,
    activeWorkspace,
    fileWorkspace,
    worktreeRecovery: {
      open: activeWorkspaceState.missingWorktreePromptOpen,
      dismiss: activeWorkspaceState.dismissMissingWorktreePrompt,
    },
    activeProjectId,
    activeView,
    chatActions,
    chatTargetIdentity,
    clearCapabilitySelectionRequest,
    composerKey,
    designCanvasOpen,
    designHomeActive,
    designLocation,
    designProjects,
    draft,
    globalThreads,
    hasPageSidebar,
    handleSidebarResizeStep,
    handleSidebarResizeStart,
    handleTerminalResizeStep,
    handleTerminalResizeStart,
    handleWorkspaceResizeStep,
    handleWorkspaceResizeStart,
    loadState,
    navigation,
    networkProxy,
    projectWorkspace,
    attachmentStore,
    draftSkillReferences,
    draftSendIntent,
    retrievingQueuedInput,
    draftWorkspaceReferences,
    runtime,
    searchTriggerRef,
    selectSkillForChat,
    selectPluginForChat,
    startPluginAppChat,
    setActiveView: changeView,
    setDesignLocation,
    setDraft,
    setSidebarCollapsed,
    shellClassName,
    shellRef,
    shellStyle,
    sidebarCollapsed,
    sidebarMaxWidth,
    sidebarMinWidth,
    sidebarWidth,
    capabilitySelectionRequest,
    startCurrentThreadReview,
    terminalMaxHeight,
    terminalHeight,
    terminalMinHeight,
    threadsByProjectId,
    toolbarTitle,
    toggleWorkspaceMaximized,
    workspacePanelReservesLayout,
    workspaceMaxWidth,
    workspaceMaximized,
    workspaceMinWidth,
    workspaceSinglePane,
    workspacePanels: { ...workspacePanels, ...filePanelActions },
    workspaceWidth,
  };
}

export function resolveShellSidebarState(activeView: MainView, sidebarCollapsed: boolean, hasDesignSidebar = false) {
  if (activeView === 'settings') return { collapsed: false, reservesLayout: true };
  const hasSidebar = usesSplitWorkbench(activeView) || (activeView === 'design' && hasDesignSidebar);
  return {
    collapsed: !hasSidebar || sidebarCollapsed,
    reservesLayout: hasSidebar && !sidebarCollapsed,
  };
}

export function createChatCapabilitySelectionRequest(
  selection: Pick<ChatCapabilitySelectionRequest, 'kind' | 'id'>,
  requestId: number,
): ChatCapabilitySelectionRequest {
  // Capability navigation can remount the composer, so the request belongs to
  // the next active main composer instead of one ephemeral composer identity.
  return { ...selection, requestId };
}

export type DesktopAppController = ReturnType<typeof useDesktopAppController>;
