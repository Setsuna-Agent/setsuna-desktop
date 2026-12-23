import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrowserSettingsNavigationProvider } from '../../composition/BrowserWorkspaceFeatureBoundary.js';
import { useAssistantsFeature } from '../../composition/assistants/AssistantsFeatureBoundary.js';
import { useAssistantConversationEntry } from '../../composition/assistants/useAssistantConversationEntry.js';
import { useDesignClient } from '../../composition/design/DesignFeatureBoundary.js';
import { DesignChatHost } from '../../composition/design/DesignChatHost.js';
import { DesignWorkspaceRoute } from '../../composition/design/DesignWorkspaceRoute.js';
import { TerminalActionsHostProvider, type TerminalActionsHost } from '../../composition/TerminalWorkspaceFeatureBoundary.js';
import { getDesktopPlatform } from '../../shared/lib/desktopPlatform.js';
import { AppSidebar, AppSidebarPortal, AppSidebarResizeHandle } from '../../shared/ui/AppSidebar.js';
import { requestContentFind } from '../../shared/find/contentFindTarget.js';
import { useShortcutTarget } from '../../shared/shortcuts/useShortcutTarget.js';
import { useThemeTransition } from '../../shared/preferences/useThemeTransition.js';
import {
  shellOverlaySlot,
  shellSidebarSlot,
  shellTopbarActionsSlot,
  shellTopbarTitleSlot,
  shellWorkspaceToolbarSlot,
} from '@setsuna-desktop/renderer-contracts/shell';
import {
  BROWSER_HOME_URL,
  type BrowserReloadMode,
} from '@setsuna-desktop/feature-browser/contracts';
import { collaborationFeature } from '@setsuna-desktop/feature-collaboration/contracts';
import type { SettingsPageLocation } from '../../features/settings/settings-types.js';
import type { DesktopAppController } from '../controller/useDesktopAppController.js';
import type { ConversationOverviewVisibility } from '../types.js';
import { isConversationView } from '../mainViews.js';
import {
  browserShortcutTabId,
  useAppKeyboardShortcuts,
  type AppKeyboardShortcutEvent,
  type AppKeyboardShortcutHandlers,
} from '../controller/useAppKeyboardShortcuts.js';
import { workspaceTabShortcutHandlers } from '../controller/workspaceTabShortcuts.js';
import { chatCancelShortcut } from '../controller/chatCancelShortcut.js';
import { useChatScreenshotShortcuts } from '../controller/chatScreenshotShortcuts.js';
import { useAppNavigationHistory, type AppNavigationLocation } from '../controller/useAppNavigationHistory.js';
import { useSidebarThreadNavigation } from '../controller/useSidebarThreadNavigation.js';
import { useSidebarHoverPreview } from '../controller/useSidebarHoverPreview.js';
import { useToast } from '../providers/ToastProvider.js';
import { usePinnedThreads } from '../sidebar/usePinnedThreads.js';
import { usePinnedProjects } from '../sidebar/usePinnedProjects.js';
import { useSidebarSearchFileNavigation } from '../sidebar/useSidebarSearchFileNavigation.js';
import { useThreadMenu } from '../thread-menu/useThreadMenu.js';
import { AppOverlays } from './AppOverlays.js';
import { AppChatToolbarTitle } from './AppChatToolbarTitle.js';
import { AppRouteContent } from './AppRouteContent.js';
import { WorkspaceBrowserComposers } from '../../features/workspace/WorkspaceBrowserComposers.js';
import { AppRouteSurface } from './AppRouteSurface.js';
import { usePluginPageRefreshRequests } from './usePluginPageSessions.js';
import { AppSidebarSurface } from './AppSidebarSurface.js';
import { AppNavigation } from './AppNavigation.js';
import { AppTopbarActions } from './AppTopbarActions.js';
import { AppThreadHistoryNavigation } from './AppThreadHistoryNavigation.js';
import { AppWorkspaceToolbar } from './AppWorkspaceToolbar.js';
import { RuntimeErrorNotice, runtimeErrorNoticeMessage } from './RuntimeErrorNotice.js';
import { MissingWorktreeDialog } from '../../features/workspace/MissingWorktreeDialog.js';
import { ConversationExportOverlay } from '../../features/chat/export/ConversationExportOverlay.js';
import { ThreadReferenceNavigation } from '../../features/chat/mentions/ThreadReference.js';
import { CollaborationAgentReferenceNavigation } from '../../features/chat/mentions/CollaborationAgentReference.js';
import { ShellFrame } from './ShellFrame.js';
import { useSecondaryRoutePrefetch } from './useSecondaryRoutePrefetch.js';
import type { SidebarLocation } from './useSidebarContentTransition.js';
import {
  RendererOwnedSingleSlot,
} from '../../kernel/renderer-plugins/RendererKernelProvider.js';

export function AppReadyLayout({ controller }: { controller: DesktopAppController }) {
  const {
    activeProject,
    activeProjectId,
    activeWorkspace,
    fileWorkspace,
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
    draftSkillReferences,
    draftSendIntent,
    retrievingQueuedInput,
    draftWorkspaceReferences,
    globalThreads,
    hasPageSidebar,
    handleSidebarResizeStep,
    handleSidebarResizeStart,
    handleTerminalResizeStep,
    handleTerminalResizeStart,
    handleWorkspaceResizeStep,
    handleWorkspaceResizeStart,
    navigation,
    newThreadDraftId,
    starterLocationDraft,
    projectWorkspace,
    attachmentStore,
    runtime,
    searchTriggerRef,
    selectSkillForChat,
    selectPluginForChat,
    startPluginAppChat,
    startWorktreeChat,
    setActiveView,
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
    workspaceMaxWidth,
    workspaceMaximized,
    workspaceMinWidth,
    workspacePanelReservesLayout,
    workspaceWidth,
    workspacePanels,
  } = controller;
  const designClient = useDesignClient();
  const { client, config, saveRuntimePreferences, selectConversationModel } = runtime;
  const designChat = useMemo(() => ({
    projects: designProjects, fileWorkspace: activeWorkspace, conversations: designClient?.conversations,
    runtime: { client, config, saveRuntimePreferences, selectConversationModel },
  }), [designProjects, activeWorkspace, designClient, client, config, saveRuntimePreferences, selectConversationModel]);
  const [conversationOverviewVisibility, setConversationOverviewVisibility] = useState<ConversationOverviewVisibility>('auto');
  const [conversationOverviewRendered, setConversationOverviewRendered] = useState(false);
  const [selectedCapabilitiesPluginId, setSelectedCapabilitiesPluginId] = useState<string | null>(null);
  const [selectedPluginViewKey, setSelectedPluginViewKey] = useState<string | null>(null);
  const pluginPageRefresh = usePluginPageRefreshRequests();
  // Keep section and subpage together so history restores one committed destination.
  const [settingsLocation, setSettingsLocation] = useState<SettingsPageLocation>({ sectionId: 'general', path: [] });
  const [runtimeActivityOpen, setRuntimeActivityOpen] = useState(false);
  const [focusComposerRequest, setFocusComposerRequest] = useState(0);
  const consumeFocusComposerRequest = useCallback((requestId: number) => {
    setFocusComposerRequest((current) => current === requestId ? 0 : current);
  }, []);
  const runtimeActivityTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [sidebarNavigationFooter, setSidebarNavigationFooter] = useState<HTMLDivElement | null>(null);
  const [automationSidebar, setAutomationSidebar] = useState<HTMLElement | null>(null);
  const { toggleWithTransition } = useThemeTransition();
  const sidebarLocation: SidebarLocation = activeView === 'design'
    ? (designHomeActive ? 'chat' : 'design-canvas')
    : (activeView === 'plugin' ? null : activeView);
  const hasAgentSidebar = sidebarLocation === 'chat';
  const currentThread = runtime.currentThread;
  const { pendingChatThreadId } = navigation;
  const pendingChat = pendingChatThreadId ? runtime.threads.find((thread) => thread.id === pendingChatThreadId) : undefined;
  const selectedThreadId = pendingChatThreadId ?? currentThread?.id;
  const selectedProjectId = pendingChatThreadId ? pendingChat?.projectId ?? null : activeProjectId;
  const chatReady = activeView === 'chat' && !pendingChatThreadId;
  const conversationReady = isConversationView(activeView) && !pendingChatThreadId;
  const sidebarPreview = useSidebarHoverPreview(hasPageSidebar && sidebarCollapsed, activeView, chatTargetIdentity);
  const sidebarContentVisible = !sidebarCollapsed || sidebarPreview.phase === 'open';
  const showSidebarFooter = hasPageSidebar && (!sidebarCollapsed || Boolean(sidebarPreview.phase));
  const openSearchFile = useSidebarSearchFileNavigation({
    activeProjectId, activeView, currentThreadId: currentThread?.id, workspaceId: activeWorkspace?.id,
    navigation, openRootFile: projectWorkspace.openRootFile,
  });
  const assistantChat = activeView === 'chat' && currentThread?.featureId === 'assistants';
  const toast = useToast();
  const assistantService = useAssistantsFeature();
  const openAssistantConversation = useCallback(
    (destination: () => Promise<string>) => navigation.selectThreadInView(destination, 'chat'),
    [navigation.selectThreadInView],
  );
  const assistantEntry = useAssistantConversationEntry({
    service: assistantService, onOpenConversation: openAssistantConversation, onError: toast.error,
  });
  const pins = usePinnedThreads(runtime.projects, threadsByProjectId, globalThreads);
  const projectPins = usePinnedProjects(runtime.projects);
  const [toolbarMenuOpen, setToolbarMenuOpen] = useState(false);
  useEffect(() => setToolbarMenuOpen(false), [activeView, selectedProjectId, selectedThreadId]);
  // Both entry points share one pending-fork guard and the target's actual workspace.
  const threadMenu = useThreadMenu({
    client: runtime.client,
    threadId: activeView === 'chat'
      ? navigation.threadActionMenuId ?? (toolbarMenuOpen ? currentThread?.id ?? null : null)
      : hasAgentSidebar ? navigation.threadActionMenuId : null,
    onFork: navigation.forkThreadFromId,
    onDelete: navigation.deleteThread,
    onClose: () => navigation.setThreadActionMenuId(null),
    onError: toast.error,
  });
  const openThreadInNewWindow = useCallback((threadId: string) => {
    void window.setsunaDesktop?.windowControls.openThread(threadId).catch((error: unknown) => {
      toast.error(error instanceof Error ? error.message : String(error));
    });
  }, [toast]);
  const sidebarNavigation = useSidebarThreadNavigation({
    currentThreadId: selectedThreadId ?? null,
    onOpenThread: navigation.selectThread,
    onError: runtime.setError,
  });
  const historyLocation: AppNavigationLocation = activeView === 'chat'
    ? {
        view: activeView, threadId: currentThread?.id ?? null,
        projectId: currentThread ? currentThread.projectId ?? null : activeProjectId,
        ...(!currentThread && newThreadDraftId ? { draftId: newThreadDraftId } : {}),
      }
    : activeView === 'capabilities'
      ? { view: activeView, pluginId: selectedCapabilitiesPluginId }
      : activeView === 'plugin'
        ? { view: activeView, viewKey: selectedPluginViewKey }
        : activeView === 'settings'
          ? { view: activeView, ...settingsLocation }
          : activeView === 'design'
            ? { view: activeView, location: designLocation }
            : { view: activeView };
  const openHistoryLocation = useCallback(async (location: AppNavigationLocation) => {
    if (location.view === 'chat') {
      if (location.threadId) {
        if (currentThread?.id === location.threadId) await navigation.changeView('chat');
        else await navigation.selectThreadInView(location.threadId, 'chat');
      } else if (!currentThread && activeProjectId === location.projectId && newThreadDraftId === (location.draftId ?? null)) {
        await navigation.changeView('chat');
      } else if (location.projectId && runtime.projects.some((project) => project.id === location.projectId)) {
        await navigation.startProjectThread(location.projectId, location.draftId ?? null);
      } else {
        await navigation.startGlobalThread(() => location.draftId);
      }
      return;
    }
    if (location.view === 'capabilities') setSelectedCapabilitiesPluginId(location.pluginId);
    if (location.view === 'plugin') setSelectedPluginViewKey(location.viewKey);
    if (location.view === 'settings') setSettingsLocation({ sectionId: location.sectionId, path: location.path });
    if (location.view === 'design') setDesignLocation(location.location);
    await navigation.changeView(location.view);
  }, [activeProjectId, currentThread, navigation, newThreadDraftId, runtime.projects, setDesignLocation]);
  const reportHistoryError = useCallback((error: unknown) => {
    runtime.setError(error instanceof Error ? error.message : String(error));
  }, [runtime.setError]);
  const appHistory = useAppNavigationHistory({
    location: historyLocation,
    onNavigate: openHistoryLocation,
    onError: reportHistoryError,
  });
  const visibleRuntimeError = runtimeErrorNoticeMessage(runtime.error, runtime.currentThread);
  const handleToggleSidebar = useCallback(() => setSidebarCollapsed((value) => !value), [setSidebarCollapsed]);
  const handleToggleConversationOverview = useCallback(() => {
    if (conversationOverviewRendered) {
      setConversationOverviewVisibility('hidden');
      return;
    }
    setConversationOverviewVisibility('shown');
  }, [conversationOverviewRendered]);
  const openCapabilities = useCallback(() => {
    setSelectedCapabilitiesPluginId(null);
    setActiveView('capabilities');
  }, [setActiveView]);
  const openChat = useCallback(() => setActiveView('chat'), [setActiveView]);
  const openDesign = useCallback(() => setActiveView('design'), [setActiveView]);
  const openPullRequests = useCallback(() => setActiveView('pull-requests'), [setActiveView]);
  const openAutomation = useCallback(() => setActiveView('automation'), [setActiveView]);
  const openCapabilitiesPlugin = useCallback((pluginId: string) => {
    setSelectedCapabilitiesPluginId(pluginId);
    setActiveView('capabilities');
  }, [setActiveView]);
  const openPluginView = useCallback((viewKey: string) => {
    setSelectedPluginViewKey(viewKey);
    setActiveView('plugin');
  }, [setActiveView]);
  const openSettings = useCallback(() => {
    setActiveView('settings');
  }, [setActiveView]);
  const openCollaborationRole = useCallback((role: string) => {
    setSettingsLocation({ sectionId: collaborationFeature.id, path: [role] });
    setActiveView('settings');
  }, [setActiveView]);
  const openModelSettings = useCallback(() => {
    setSettingsLocation({ sectionId: 'model-provider', path: [] });
    setActiveView('settings');
  }, [setActiveView]);
  const openFilesPanel = useCallback(() => {
    if (!activeWorkspace?.path) return;
    workspacePanels.closeWorkspaceMenus();
    projectWorkspace.clearFilePreview();
    if (!workspacePanels.activateDesktopPanelByType('files')) {
      workspacePanels.openDesktopPanel('side', 'files');
    }
  }, [activeWorkspace?.path, projectWorkspace, workspacePanels]);
  const openReviewPanel = useCallback(() => {
    if (!activeWorkspace) return;
    workspacePanels.closeWorkspaceMenus();
    if (!workspacePanels.activateDesktopPanelByType('review')) {
      workspacePanels.openDesktopPanel('side', 'review');
    }
    void workspacePanels.loadReviewState();
  }, [activeWorkspace, workspacePanels]);
  const openChangesPanel = useCallback(() => {
    if (!activeWorkspace?.path) return;
    workspacePanels.closeWorkspaceMenus();
    if (!workspacePanels.activateDesktopPanelByType('changes')) {
      workspacePanels.openDesktopPanel('side', 'changes');
    }
    void workspacePanels.loadReviewState();
  }, [activeWorkspace?.path, workspacePanels]);
  const activeBrowserPanelId = workspacePanels.browserPanelInstances.find((instance) => (
    instance.active && instance.panel.browser?.url !== BROWSER_HOME_URL
  ))?.panel.id ?? null;
  const hasActiveBrowserPanel = workspacePanels.browserPanelInstances.some((instance) => instance.active);
  const reloadBrowserPanel = useCallback((
    mode: BrowserReloadMode,
    event?: AppKeyboardShortcutEvent,
  ) => {
    const browserPanelId = browserShortcutTabId(event, activeBrowserPanelId);
    if (!browserPanelId) return;
    void window.setsunaDesktop?.browser.reloadTab(browserPanelId, mode).catch(() => undefined);
  }, [activeBrowserPanelId]);
  const startNewChat = useCallback(() => {
    navigation.startCurrentThread();
  }, [navigation]);
  const getShortcutTarget = useShortcutTarget();
  const screenshotShortcuts = useChatScreenshotShortcuts(
    { attachmentStore, draftSendIntent, retrievingQueuedInput }, !pendingChatThreadId, conversationReady ? undefined : openChat,
  );
  useEffect(() => window.setsunaDesktop?.windowControls.onNewChat?.(() => { void navigation.startGlobalThread(); }), [navigation]);
  const shortcutHandlers = useMemo<AppKeyboardShortcutHandlers>(() => ({
    'app.newChat': {
      execute: startNewChat,
    },
    'app.searchChats': {
      execute: () => navigation.openSidebarSearch(),
    },
    'navigation.goBack': {
      enabled: appHistory.canGoBack,
      execute: appHistory.goBack,
    },
    'navigation.goForward': {
      enabled: appHistory.canGoForward,
      execute: appHistory.goForward,
    },
    'navigation.previousChat': {
      enabled: activeView === 'chat' && sidebarContentVisible,
      execute: sidebarNavigation.goPrevious,
    },
    'navigation.nextChat': {
      enabled: activeView === 'chat' && sidebarContentVisible,
      execute: sidebarNavigation.goNext,
    },
    'app.addProject': {
      execute: navigation.openCreateProject,
    },
    'app.openSettings': {
      execute: openSettings,
    },
    'app.openCapabilities': {
      execute: openCapabilities,
    },
    'app.openChat': {
      execute: openChat,
    },
    'app.openDesign': {
      execute: openDesign,
    },
    'app.openPullRequests': {
      execute: openPullRequests,
    },
    'app.openAutomation': {
      execute: openAutomation,
    },
    'app.openAssistant': {
      enabled: assistantEntry.available && !assistantEntry.opening,
      execute: () => void assistantEntry.open(),
    },
    'app.toggleTheme': {
      execute: () => {
        const currentTarget = runtimeActivityTriggerRef.current ?? shellRef.current;
        if (currentTarget) toggleWithTransition({ currentTarget });
      },
    },
    'app.toggleRuntimeActivity': {
      allowInModal: runtimeActivityOpen,
      execute: () => setRuntimeActivityOpen((open) => !open),
    },
    'layout.toggleSidebar': {
      enabled: hasPageSidebar,
      execute: handleToggleSidebar,
    },
    'layout.toggleWorkspace': {
      enabled: conversationReady,
      execute: workspacePanels.toggleSidePanel,
    },
    'layout.toggleTerminal': {
      allowInTerminal: true,
      enabled: conversationReady,
      execute: workspacePanels.toggleBottomPanel,
    },
    'chat.focusComposer': {
      enabled: !pendingChatThreadId,
      allowInTerminal: true,
      execute: () => {
        setActiveView('chat');
        setFocusComposerRequest((request) => request + 1);
      },
    },
    ...screenshotShortcuts,
    'chat.find': {
      enabled: conversationReady && (
        (chatReady && Boolean(runtime.currentThread?.messages.length))
        || hasActiveBrowserPanel || workspacePanels.sidePanelVisible || workspacePanels.bottomPanelVisible
      ),
      execute: (event) => {
        const tabId = browserShortcutTabId(event, null);
        if (tabId) {
          void window.setsunaDesktop?.browser.requestFindInPage(tabId).catch(() => undefined);
        } else if (requestContentFind(getShortcutTarget(event && 'target' in event ? event : undefined))) {
          return;
        } else if (chatReady && !(event && 'source' in event && event.source?.kind === 'embedded-browser') && runtime.currentThread?.messages.length) {
          navigation.requestChatFind(runtime.currentThread.id);
        }
      },
    },
    'chat.cancelTurn': chatCancelShortcut(
      getShortcutTarget,
      conversationReady && runtime.activeTurnId ? chatActions.cancelActiveTurn : undefined,
    ),
    'chat.toggleOverview': {
      enabled: chatReady,
      execute: handleToggleConversationOverview,
    },
    'workspace.openFiles': {
      enabled: chatReady && Boolean(activeWorkspace?.path),
      execute: openFilesPanel,
    },
    'workspace.openReview': {
      enabled: chatReady && Boolean(activeWorkspace),
      execute: openReviewPanel,
    },
    'workspace.openChanges': {
      enabled: chatReady && Boolean(activeWorkspace?.path),
      execute: openChangesPanel,
    },
    'workspace.openTerminal': {
      enabled: chatReady && Boolean(activeWorkspace?.path),
      execute: () => workspacePanels.openDesktopPanel('side', 'terminal'),
    },
    'workspace.openSideChat': {
      enabled: chatReady,
      execute: () => workspacePanels.openDesktopPanel('side', 'chat'),
    },
    'workspace.openBrowser': {
      enabled: chatReady,
      execute: () => workspacePanels.openBrowserPanel(),
    },
    'workspace.openConversationDebug': {
      enabled: chatReady && workspacePanels.conversationDebugEnabled,
      execute: () => workspacePanels.openDesktopPanel('side', 'conversation-debug'),
    },
    ...workspaceTabShortcutHandlers({
      enabled: chatReady,
      sidePanels: workspacePanels.sidePanelSlot.panels,
      bottomPanels: workspacePanels.bottomPanelSlot.panels,
      bottomPanelVisible: workspacePanels.bottomPanelVisible,
      bottomActivePanelId: workspacePanels.bottomActivePanel?.id ?? null,
      closeSidePanel: workspacePanels.closeActiveSidePanel,
      closePanel: workspacePanels.closeDesktopPanelItem,
      openPanel: workspacePanels.openDesktopPanel,
    }),
    'browser.reload': {
      enabled: chatReady && Boolean(activeBrowserPanelId),
      execute: (event) => reloadBrowserPanel('normal', event),
    },
    'browser.hardReload': {
      enabled: chatReady && Boolean(activeBrowserPanelId),
      execute: (event) => reloadBrowserPanel('hard', event),
    },
  }), [
    assistantEntry.available,
    assistantEntry.opening,
    assistantEntry.open,
    activeBrowserPanelId,
    activeView,
    activeWorkspace,
    handleToggleConversationOverview,
    handleToggleSidebar,
    hasPageSidebar,
    hasActiveBrowserPanel,
    navigation,
    openAutomation,
    openCapabilities,
    openChat,
    screenshotShortcuts,
    openDesign,
    openPullRequests,
    openChangesPanel,
    openFilesPanel,
    openReviewPanel,
    openSettings,
    reloadBrowserPanel,
    chatActions.cancelActiveTurn,
    chatReady,
    conversationReady,
    pendingChatThreadId,
    runtime.activeTurnId,
    runtime.currentThread,
    runtimeActivityOpen,
    setActiveView,
    shellRef,
    sidebarContentVisible,
    sidebarNavigation.goPrevious,
    sidebarNavigation.goNext,
    appHistory.canGoBack,
    appHistory.canGoForward,
    appHistory.goBack,
    appHistory.goForward,
    startNewChat,
    getShortcutTarget,
    workspacePanels.sidePanelVisible,
    workspacePanels.toggleBottomPanel,
    workspacePanels.bottomActivePanel,
    workspacePanels.bottomPanelSlot.panels,
    workspacePanels.bottomPanelVisible,
    workspacePanels.closeActiveSidePanel,
    workspacePanels.closeDesktopPanelItem,
    workspacePanels.conversationDebugEnabled,
    workspacePanels.openBrowserPanel,
    workspacePanels.openDesktopPanel,
    workspacePanels.sidePanelSlot.panels,
    workspacePanels.toggleSidePanel,
    toggleWithTransition,
  ]);
  useAppKeyboardShortcuts(shortcutHandlers);
  useSecondaryRoutePrefetch();
  const browserSettingsNavigation = useMemo(() => ({
    openSettings: (sectionId: string, path: readonly string[] = []) => {
      setSettingsLocation({ sectionId, path });
      setActiveView('settings');
    },
    openPage: (url: string) => { workspacePanels.openBrowserPanel(url); setActiveView('chat'); },
  }), [setActiveView, workspacePanels.openBrowserPanel]);
  const terminalActionsHost = useMemo<TerminalActionsHost>(() => ({
    platform: window.setsunaDesktop?.desktop.platform ?? '',
    runAction: workspacePanels.canRunTerminalAction ? workspacePanels.runTerminalAction : undefined,
    openTerminal: workspacePanels.canRunTerminalAction ? () => workspacePanels.openDesktopPanel('bottom', 'terminal') : undefined,
    openSettings: (projectId) => { setSettingsLocation({ sectionId: 'worktrees', path: ['environment', projectId] }); setActiveView('settings'); },
  }), [workspacePanels.canRunTerminalAction, workspacePanels.runTerminalAction,
    workspacePanels.openDesktopPanel, setActiveView]);
  useEffect(() => window.setsunaDesktop?.browser?.onOpenNewTab?.(request => {
    workspacePanels.openRequestedBrowserPanel(request, () => setActiveView('chat'));
  }), [setActiveView, workspacePanels.openRequestedBrowserPanel]);

  return (
    <WorkspaceBrowserComposers><ThreadReferenceNavigation value={navigation.selectThread}>
    <CollaborationAgentReferenceNavigation value={openCollaborationRole}>
    <DesignChatHost.Provider value={designChat}><BrowserSettingsNavigationProvider value={browserSettingsNavigation}>
    <TerminalActionsHostProvider host={terminalActionsHost}><ShellFrame
      rootRef={shellRef}
      inspectorOpen={workspacePanelReservesLayout}
      style={shellStyle}
      sidebarCollapsed={sidebarCollapsed}
      sidebarLocation={sidebarLocation}
      onToggleSidebar={handleToggleSidebar}
      showSidebarToggle={hasPageSidebar}
      sidebarPreview={sidebarPreview}
      sidebarNavigationRef={showSidebarFooter ? setSidebarNavigationFooter : undefined}
      navigation={(
        <AppNavigation
          footer={showSidebarFooter ? sidebarNavigationFooter : null}
          sidebarDocked={hasPageSidebar && !sidebarCollapsed}
          onCreateApp={startPluginAppChat}
          onFocusComposer={() => setFocusComposerRequest((request) => request + 1)}
          activeView={activeView}
          designCanvasOpen={designCanvasOpen}
          activeProjectId={activeProjectId}
          activeThreadId={currentThread?.id}
          selectedPluginViewKey={selectedPluginViewKey}
          searchOpen={navigation.sidebarSearchOpen}
          searchTriggerRef={searchTriggerRef}
          runtimeActivityTriggerRef={runtimeActivityTriggerRef}
          onToggleTheme={toggleWithTransition}
          onToggleSearch={() => navigation.sidebarSearchOpen ? navigation.closeSidebarSearch() : navigation.openSidebarSearch()}
          onOpenChat={openChat}
          onOpenCapabilities={openCapabilities}
          onOpenPullRequests={openPullRequests}
          onOpenAutomation={openAutomation}
          onOpenPluginView={openPluginView}
          onRefreshPluginView={pluginPageRefresh.refresh}
          onViewPlugin={openCapabilitiesPlugin}
          onOpenRuntimeActivity={() => setRuntimeActivityOpen(true)}
          onOpenSettings={openSettings}
        />
      )}
      navigationActions={(
        <AppThreadHistoryNavigation
          canGoBack={appHistory.canGoBack}
          canGoForward={appHistory.canGoForward}
          onGoBack={appHistory.goBack}
          onGoForward={appHistory.goForward}
        />
      )}
      contentPending={Boolean(pendingChatThreadId)}
      toolbarTitle={pendingChatThreadId ? (
        <AppChatToolbarTitle project={runtime.projects.find((project) => project.id === selectedProjectId)} title={pendingChat?.title} />
      ) : (
        <RendererOwnedSingleSlot
          slot={shellTopbarTitleSlot}
          props={{
            renderDefault: () => assistantChat ? undefined : activeView === 'chat' && (activeProject || currentThread) ? (
              <AppChatToolbarTitle
                key={currentThread?.id ?? activeProject?.id}
                project={activeProject}
                title={toolbarTitle ?? activeProject?.name}
                menuOpen={toolbarMenuOpen}
                // Windows 移除编辑菜单后，保留一个不依赖快捷键绑定的会话查找入口。
                onFindCurrentContent={getDesktopPlatform() === 'win32' && currentThread?.messages.length
                  ? () => navigation.requestChatFind(currentThread.id) : undefined}
                onMenuOpenChange={(open) => {
                  setToolbarMenuOpen(open);
                  if (open) navigation.setThreadActionMenuId(null);
                }}
                menu={{
                  thread: currentThread,
                  pinned: Boolean(currentThread && pins.pinnedThreadIds.has(currentThread.id)),
                  running: Boolean(runtime.activeTurnId || currentThread?.activeTurnId),
                  actions: currentThread ? threadMenu : {
                    ...threadMenu,
                    apps: activeWorkspace?.path ? workspacePanels.workspaceApps : [],
                    openWith: workspacePanels.openWorkspaceInApp,
                  },
                  onRename: navigation.openRenameThread,
                  onTogglePin: pins.togglePinnedThread,
                  onArchive: (thread) => void navigation.archiveThread(thread),
                  onOpenInNewWindow: openThreadInNewWindow,
                }}
              />
            ) : toolbarTitle,
          }}
        />
      )}
      workspaceToolbar={pendingChatThreadId ? null : (
        <RendererOwnedSingleSlot
          slot={shellWorkspaceToolbarSlot}
          props={{
            renderDefault: () => isConversationView(activeView)
              ? <AppWorkspaceToolbar projectWorkspace={projectWorkspace} workspacePanels={workspacePanels} workspaceMaximized={workspaceMaximized} onToggleMaximized={toggleWorkspaceMaximized} />
              : undefined,
          }}
        />
      )}
      onNewChat={hasAgentSidebar ? startNewChat : undefined}
      className={shellClassName}
      actions={(
        <RendererOwnedSingleSlot
          slot={shellTopbarActionsSlot}
          props={{
            renderDefault: () => (
              <AppTopbarActions
                activeView={activeView}
                bottomPanelVisible={workspacePanels.bottomPanelVisible}
                conversationOverviewVisible={conversationOverviewRendered}
                sidePanelVisible={workspacePanels.sidePanelVisible}
                onToggleConversationOverview={handleToggleConversationOverview}
                onToggleSidePanel={workspacePanels.toggleSidePanel}
                onToggleBottomTerminal={workspacePanels.toggleBottomPanel}
              />
            ),
          }}
        />
      )}
    >
      <RendererOwnedSingleSlot
        slot={shellSidebarSlot}
        props={{
          renderDefault: () => activeView === 'automation' ? (
            <AppSidebar elementRef={setAutomationSidebar} aria-hidden={!sidebarContentVisible || undefined} />
          ) : (
            <AppSidebarSurface
              visible={hasAgentSidebar}
              assistantEntry={assistantEntry}
              threadMenu={threadMenu}
              pins={pins}
              projectPins={projectPins}
              onOpenThreadInNewWindow={openThreadInNewWindow}
              activeProjectId={selectedProjectId}
              activeThreadId={selectedThreadId}
              runningThreadId={(runtime.activeTurnId || runtime.currentThread?.activeTurnId) ? runtime.currentThread?.id ?? null : null}
              activeView={activeView}
              globalThreads={globalThreads}
              navigation={navigation}
              projects={runtime.projects}
              sidebarCollapsed={!sidebarContentVisible}
              threadsByProjectId={threadsByProjectId}
              width={sidebarWidth}
              maxWidth={sidebarMaxWidth}
              minWidth={sidebarMinWidth}
              onOpenDesign={openDesign}
              onResizeStep={handleSidebarResizeStep}
              onResizeStart={handleSidebarResizeStart}
            />
          ),
        }}
      />

      {activeView === 'pull-requests' && !sidebarCollapsed ? (
        <div className="app-sidebar-resize-slot">
          <AppSidebarResizeHandle
            minWidth={sidebarMinWidth}
            maxWidth={sidebarMaxWidth}
            width={sidebarWidth}
            onResizeStart={handleSidebarResizeStart}
            onResizeStep={handleSidebarResizeStep}
          />
        </div>
      ) : null}

      <AppRouteSurface
        activeView={activeView}
        loadingChat={Boolean(pendingChatThreadId)}
        browserPanels={{ instances: workspacePanels.browserPanelInstances, threads: runtime.threads, currentThread,
          updatePanel: workspacePanels.updateBrowserPanel, resize: { max: workspaceMaxWidth, min: workspaceMinWidth, value: workspaceWidth,
            onResizeStart: handleWorkspaceResizeStart, onResizeStep: handleWorkspaceResizeStep } }}
        pluginProps={{
          activeProjectId: activeProject?.id,
          activeProjectPath: activeProject?.path,
          activeThreadId: currentThread?.id,
          selectedViewKey: selectedPluginViewKey,
          refreshRequests: pluginPageRefresh.requests,
          onBack: openChat,
        }}
        renderDefault={(routeId) => routeId === 'design' ? (
          <DesignWorkspaceRoute projects={designProjects} visible={activeView === 'design'}
            location={designLocation} onLocationChange={setDesignLocation} />
        ) : (
          <AppRouteContent
            onSelectConversation={navigation.selectThreadInView}
            renderAutomationSidebar={(sidebar) => automationSidebar ? <AppSidebarPortal container={automationSidebar}>{sidebar}</AppSidebarPortal> : null}
            starterProjectSelection={{
              projects: runtime.projects,
              onSelectProject: navigation.selectNewThreadProject,
              onCreateProject: navigation.openCreateProject,
            }}
            starterLocationDraft={starterLocationDraft}
            activeProject={activeProject}
            activeWorkspace={activeWorkspace}
            fileWorkspace={fileWorkspace}
            activeView={routeId}
            selectedCapabilitiesPluginId={selectedCapabilitiesPluginId}
            settingsLocation={settingsLocation}
            onSettingsNavigate={setSettingsLocation}
            onReturnFromSettings={navigation.returnFromSettings}
            onChatInWorktree={startWorktreeChat}
            chatActions={chatActions}
            onForkThread={navigation.forkThread}
            composerKey={composerKey}
            attachmentStore={attachmentStore}
            focusComposerRequest={focusComposerRequest}
            findInChatRequest={navigation.findInChatRequest}
            onFindInChatRequestConsumed={navigation.consumeChatFind}
            conversationOverviewVisibility={conversationOverviewVisibility}
            draft={draft}
            draftSkillReferences={draftSkillReferences}
            draftSendIntent={draftSendIntent}
            retrievingQueuedInput={retrievingQueuedInput}
            draftWorkspaceReferences={draftWorkspaceReferences}
            projectWorkspace={projectWorkspace}
            runtime={runtime}
            setActiveView={setActiveView}
            setDraft={setDraft}
            capabilitySelectionRequest={capabilitySelectionRequest}
            startCurrentThreadReview={startCurrentThreadReview}
            workspacePanels={workspacePanels}
            onSelectSkillForChat={selectSkillForChat}
            onSelectPluginForChat={selectPluginForChat}
            onOpenPlugin={openCapabilitiesPlugin}
            onSelectedCapabilitiesPluginIdChange={setSelectedCapabilitiesPluginId}
            onConversationOverviewRenderedChange={setConversationOverviewRendered}
            onFocusComposerRequestConsumed={consumeFocusComposerRequest}
            onOpenModelSettings={openModelSettings}
            onSearchProjectText={() => navigation.openSidebarSearch('text')}
            onCapabilitySelectionRequestConsumed={clearCapabilitySelectionRequest}
            onTerminalResizeStart={handleTerminalResizeStart}
            onTerminalResizeStep={handleTerminalResizeStep}
            terminalHeight={terminalHeight}
            terminalMaxHeight={terminalMaxHeight}
            terminalMinHeight={terminalMinHeight}
            onWorkspaceResizeStart={handleWorkspaceResizeStart}
            onWorkspaceResizeStep={handleWorkspaceResizeStep}
            workspaceMaxWidth={workspaceMaxWidth}
            workspaceMinWidth={workspaceMinWidth}
            workspaceSinglePane={controller.workspaceSinglePane}
            workspaceWidth={workspaceWidth}
          />
        )}
      />

      {visibleRuntimeError ? (
        <RuntimeErrorNotice message={visibleRuntimeError} />
      ) : null}

      {chatReady && currentThread && controller.worktreeRecovery.open ? (
        <MissingWorktreeDialog
          key={`${currentThread.id}:${currentThread.workspaceId}`}
          threadId={currentThread.id}
          project={activeProject}
          client={runtime.client}
          setCurrentThread={runtime.setCurrentThread}
          reloadThreads={runtime.reloadThreads}
          onClose={controller.worktreeRecovery.dismiss}
        />
      ) : null}

      <ConversationExportOverlay state={threadMenu.exportPreview.state} onClose={threadMenu.exportPreview.close} />
      <RendererOwnedSingleSlot
        slot={shellOverlaySlot}
        props={{
          renderDefault: () => (
            <AppOverlays
              onOpenSearchFile={openSearchFile}
              searchActions={{
                onNewChat: startNewChat, onAddProject: navigation.openCreateProject, onOpenChat: openChat, onOpenDesign: openDesign,
                onOpenAssistant: assistantEntry.available ? assistantEntry.open : undefined,
                onOpenAutomation: openAutomation, onOpenCapabilities: openCapabilities, onOpenPullRequests: openPullRequests,
                onOpenPlugin: openPluginView, onOpenSettings: browserSettingsNavigation.openSettings,
              }}
              client={runtime.client}
              navigation={navigation}
              projects={runtime.projects}
              runtimeActivityOpen={runtimeActivityOpen}
              runtimeActivityTriggerRef={runtimeActivityTriggerRef}
              threads={runtime.threads}
              onActivitiesChanged={runtime.reloadThreads}
              onCloseRuntimeActivity={() => setRuntimeActivityOpen(false)}
              onOpenThread={navigation.selectThread}
            />
          ),
        }}
      />
    </ShellFrame></TerminalActionsHostProvider></BrowserSettingsNavigationProvider></DesignChatHost.Provider>
    </CollaborationAgentReferenceNavigation></ThreadReferenceNavigation></WorkspaceBrowserComposers>
  );
}
