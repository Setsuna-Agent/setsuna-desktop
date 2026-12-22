import { resolveWorkspaceFileReference, workspaceProjectRoots } from '@setsuna-desktop/contracts';
import { searchWorkspaceMentions } from '../../features/chat/mentions/searchWorkspaceMentions.js';
import type { WorkspaceFileChangeAction } from '@setsuna-desktop/contracts';
import type { ChatThinkingSelection, ChatTurnNavigationRequest } from '@setsuna-desktop/renderer-contracts/chat';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { latestBrowserFeatureOpenRequest } from '../../composition/BrowserWorkspaceFeatureBoundary.js';
import { usePluginManagementFeatureSnapshot } from '../../composition/PluginManagementFeatureBoundary.js';
import { useSkillsFeatureSnapshot } from '../../composition/SkillsFeatureBoundary.js';
import { markdownLinkOpenModeFromConfig } from '../../features/chat/markdown/markdownLinkPreference.js';
import { WorkspaceBrowserMentions } from '../../features/chat/mentions/WorkspaceBrowserMentions.js';
import type { BrowserChildThreadKind } from '@setsuna-desktop/feature-browser/contracts';
import { fileChangesFromToolRun } from '../../features/chat/tool-runs/runtimeFileChanges.js';
import type {
  DesktopReviewFocusRequest,
  DesktopReviewOpenHandler,
} from '../../features/workspace/model.js';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { ChatForkProvider } from '../../features/chat/fork/ChatForkAction.js';
import { useChatStarterLocation } from '../../features/chat/hooks/useChatStarterLocation.js';
import { useBrowserAnnotationSend } from '../../features/chat/hooks/useBrowserAnnotationSend.js';
import { useChatSubmissionQueue } from '../../features/chat/hooks/useChatSubmissionQueue.js';
import { chatDesignProjectId } from '../../features/chat/mentions/chatMentionItems.js';
import { ReviewCommentChatContext, type ReviewCommentChat } from '../../composition/review/ReviewCommentChatContext.js';
import type { ChatPresentation, ChatStarterPresentation } from '../../features/chat/conversation/chat-workspace-types.js';
import { AppChatSurface } from './AppChatSurface.js';
import type { AppRouteContentProps } from './AppRouteContent.js';
import type { ChatConversationSurfaceModel } from './ChatConversationSurface.js';
import type { DesktopWorkspacePanelModel } from './DesktopWorkspacePanelLayer.js';

type ScopedReviewFocusRequest = Readonly<{
  ownerKey: string;
  request: DesktopReviewFocusRequest;
}>;

type ChatRouteAdapterProps = Omit<
  AppRouteContentProps,
  | 'activeView'
  | 'onSelectSkillForChat'
  | 'onSelectedCapabilitiesPluginIdChange'
  | 'selectedCapabilitiesPluginId'
  | 'setActiveView'
  | 'settingsLocation'
  | 'onSettingsNavigate'
> & { conversationInfo?: ReactNode; composerHeader?: ReactNode; presentation?: ChatPresentation; starterPresentation?: ChatStarterPresentation; turnNavigationRequest?: ChatTurnNavigationRequest; defaultThinking?: ChatThinkingSelection };

export function ChatRouteAdapter({
  conversationInfo,
  composerHeader,
  presentation,
  starterPresentation,
  turnNavigationRequest,
  defaultThinking,
  starterProjectSelection,
  starterLocationDraft,
  activeProject,
  activeWorkspace,
  fileWorkspace,
  chatActions,
  composerKey,
  attachmentStore,
  conversationOverviewVisibility,
  draft,
  draftSkillReferences,
  draftSendIntent,
  retrievingQueuedInput,
  draftWorkspaceReferences,
  focusComposerRequest,
  findInChatRequest,
  onFindInChatRequestConsumed,
  onConversationOverviewRenderedChange,
  onFocusComposerRequestConsumed,
  onOpenModelSettings,
  onSearchProjectText,
  onForkThread,
  onOpenPlugin,
  onCapabilitySelectionRequestConsumed,
  onTerminalResizeStart,
  onTerminalResizeStep,
  onWorkspaceResizeStart,
  onWorkspaceResizeStep,
  projectWorkspace,
  runtime,
  setDraft,
  capabilitySelectionRequest,
  startCurrentThreadReview,
  terminalHeight,
  terminalMaxHeight,
  terminalMinHeight,
  workspaceMaxWidth,
  workspaceMinWidth,
  workspacePanels,
  workspaceSinglePane,
  workspaceWidth,
}: ChatRouteAdapterProps) {
  const { t } = useI18n();
  const pluginManagement = usePluginManagementFeatureSnapshot();
  const skills = useSkillsFeatureSnapshot();
  const searchMentions = useCallback((query = '', parent?: string | null) =>
    searchWorkspaceMentions(runtime.client, activeWorkspace, query, parent), [activeWorkspace, runtime.client]);
  const chatIdentity = `${composerKey}:${activeProject?.id ?? 'global'}`;
  const starterLocation = useChatStarterLocation({
    identity: JSON.stringify([chatIdentity, activeProject?.path]),
    draftLocation: starterLocationDraft,
    canCreateWorktree: Boolean(activeProject && activeWorkspace?.gitRoot),
    hasThread: Boolean(runtime.currentThread),
    loadWorktrees: activeProject ? () => runtime.client.listProjectWorktrees(activeProject.id) : undefined,
    onLoadError: runtime.setError,
    onSend: chatActions.sendInput,
  });
  const sendInput = useChatSubmissionQueue({ identity: chatIdentity, draft, sendInput: starterLocation.sendInput });
  const startReview: ChatConversationSurfaceModel['onStartThreadReview'] = (target, modelSelection) =>
    startCurrentThreadReview(target, modelSelection, runtime.currentThread ? undefined : starterLocation.workspaceInput);
  const threadId = runtime.currentThread?.id ?? null;
  const allowAgentMentions = presentation !== 'messenger' && runtime.currentThread?.kind !== 'side' && !runtime.currentThread?.parentThreadId;
  const designProjectId = chatDesignProjectId(runtime.currentThread, activeWorkspace);
  const reviewComments = useMemo<ReviewCommentChat>(() => ({
    identity: chatIdentity,
    threadId,
    editor: {
      client: runtime.client, activeProject: activeWorkspace, allowAgentMentions, designProjectId,
      skills: [...skills.skills], plugins: [...pluginManagement.plugins], onSearchProjectEntries: searchMentions,
    },
    sendInput,
  }), [activeWorkspace, allowAgentMentions, chatIdentity, designProjectId, pluginManagement.plugins, runtime.client, searchMentions, sendInput, skills.skills, threadId]);
  const sendBrowserAnnotations = useBrowserAnnotationSend({
    identity: chatIdentity,
    client: runtime.client,
    sendInput,
  });
  const [scopedReviewFocusRequest, setScopedReviewFocusRequest] = useState<ScopedReviewFocusRequest | null>(null);
  const reviewFocusOwnerKey = `${runtime.currentThread?.id ?? ''}:${activeWorkspace?.id ?? ''}`;
  const reviewFocusRequest = scopedReviewFocusRequest?.ownerKey === reviewFocusOwnerKey
    ? scopedReviewFocusRequest.request
    : null;
  const handledBrowserOpens = useRef(new Map<string, string>());
  const pendingBrowserOpenRequest = useMemo(
    () => latestBrowserFeatureOpenRequest(runtime.activityEvents),
    [runtime.activityEvents],
  );
  const { openBrowserPanel, openThreadBrowserPanel } = workspacePanels;
  const openBrowserUrl = useCallback((url?: string, ownerThreadId?: string, ownerKind?: BrowserChildThreadKind) => {
    if (url && ownerThreadId) openThreadBrowserPanel(ownerThreadId, url, undefined, runtime.currentThread?.id, ownerKind);
    else openBrowserPanel(url);
  }, [openBrowserPanel, openThreadBrowserPanel, runtime.currentThread?.id]);
  const markdownLinkOpenMode = markdownLinkOpenModeFromConfig(runtime.config);
  const openMarkdownWebLink = useCallback((url: string, ownerThreadId?: string, ownerKind?: BrowserChildThreadKind) => {
    if (markdownLinkOpenMode === 'in-app') {
      openBrowserUrl(url, ownerThreadId, ownerKind);
      return;
    }
    const openExternal = window.setsunaDesktop?.links.openExternal;
    if (!openExternal) {
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    void openExternal(url).catch((unknownError: unknown) => {
      runtime.setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
    });
  }, [markdownLinkOpenMode, openBrowserUrl, runtime.setError]);

  useEffect(() => {
    if (!pendingBrowserOpenRequest) return;
    const { id, threadId, url } = pendingBrowserOpenRequest;
    if (handledBrowserOpens.current.get(threadId) === id) return;
    handledBrowserOpens.current.set(threadId, id);
    openThreadBrowserPanel(threadId, url);
  }, [openThreadBrowserPanel, pendingBrowserOpenRequest]);

  const openFileReviewPanel: DesktopReviewOpenHandler = (filePath, line, finding) => {
    if (!activeWorkspace) return;
    const reference = filePath ? resolveWorkspaceFileReference(activeWorkspace, filePath.trim()) : null;
    const normalizedFilePath = reference ? `${reference.root.path}/${reference.path}` : filePath?.trim();
    setScopedReviewFocusRequest((current) => normalizedFilePath ? {
      ownerKey: reviewFocusOwnerKey,
      request: {
        path: normalizedFilePath,
        ...(line && line > 0 ? { line } : {}),
        ...(finding ? { finding: { ...finding } } : {}),
        version: (current?.request.version ?? 0) + 1,
      },
    } : null);
    const bottomReviewPanel = workspacePanels.bottomPanelSlot.panels.find((panel) => panel.type === 'review');
    if (bottomReviewPanel) {
      workspacePanels.moveDesktopPanel('bottom', bottomReviewPanel.id, 'side', null, 'after');
    } else {
      workspacePanels.openDesktopPanel('side', 'review');
    }
    workspacePanels.updateDesktopPanel('review', { rootId: reference?.root.id ?? workspaceProjectRoots(activeWorkspace)[0]?.id });
    void workspacePanels.loadReviewState();
  };
  const applyFileChanges = async (toolCallIds: string[], action: WorkspaceFileChangeAction) => {
    const thread = runtime.currentThread;
    if (!thread) throw new Error(t('workspace.error.unavailable'));
    // Disk hashes cannot see unsaved buffers, including those in an inactive directory.
    if (action === 'redo' && activeWorkspace) {
      const requested = new Set(toolCallIds);
      const affectsDraft = thread.messages.some((message) => message.toolRuns?.some((run) => (
        requested.has(run.id) && fileChangesFromToolRun(run).some((change) => {
          const reference = resolveWorkspaceFileReference(activeWorkspace, change.path);
          return reference && projectWorkspace.isFileDirty(reference.path, reference.root.id);
        })
      )));
      if (affectsDraft || projectWorkspace.fileDraft.isSaving()) throw new Error(t('toolRun.changes.unsavedConflict'));
    }
    const result = await runtime.client.applyThreadFileChanges(thread.id, { toolCallIds }, action);
    void workspacePanels.loadReviewState();
    void projectWorkspace.refreshFilePreview(() => true);
    return result;
  };
  const conversation: ChatConversationSurfaceModel = {
    workspaceSinglePane,
    conversationInfo,
    composerHeader,
    presentation,
    starterPresentation,
    turnNavigationRequest,
    defaultThinking,
    starterProjectSelection,
    starterLocationSelection: starterLocation.selection,
    activeTurnId: runtime.activeTurnId,
    // New chats need the project's resolved defaults, including models inherited from another project.
    activeWorkspace: runtime.currentThread ? activeWorkspace : activeProject,
    canClearContext: Boolean(runtime.currentThread?.messages.length),
    composerKey,
    attachmentStore,
    config: runtime.config,
    contextCompacting: runtime.contextCompacting,
    conversationOverviewVisibility,
    currentThread: runtime.currentThread,
    draft,
    draftSkillReferences,
    draftSendIntent,
    retrievingQueuedInput,
    draftWorkspaceReferences,
    focusComposerRequest,
    findInChatRequest,
    onFindInChatRequestConsumed,
    plugins: [...pluginManagement.plugins],
    queuedTurnActions: chatActions,
    reviewError: workspacePanels.reviewError,
    reviewState: workspacePanels.reviewState,
    runtimeClient: runtime.client,
    capabilitySelectionRequest,
    skills: [...skills.skills],
    onAccessModeChange: (selection) => { void runtime.saveRuntimePreferences(selection); },
    onAnswerApproval: (approvalId, input) => runtime.answerApproval(approvalId, input),
    onCancelActiveTurn: () => { void chatActions.cancelActiveTurn(); },
    onClearContext: () => { void runtime.clearCurrentThreadContext(); },
    onCompactContext: () => { void runtime.compactCurrentThreadContext(); },
    onConversationOverviewRenderedChange,
    onDeleteMessages: chatActions.deleteMessages,
    onFileChangesAction: applyFileChanges,
    onDraftChange: setDraft,
    onEditUserMessage: chatActions.editUserMessage,
    onFocusComposerRequestConsumed,
    onOpenBrowser: workspacePanels.openBrowserPanel,
    onOpenFileReview: openFileReviewPanel,
    onOpenMarkdownWebLink: openMarkdownWebLink,
    onOpenModelSettings,
    onOpenProjectFile: (filePath, line) => projectWorkspace.openProjectFile(filePath, line, workspaceProjectRoots(activeWorkspace)[0]?.id),
    onOpenSideChat: () => workspacePanels.openDesktopPanel('side', 'chat'),
    onOpenWorkspaceDirectory: (directoryPath) => { void workspacePanels.openWorkspaceDirectory(directoryPath); },
    onSearchProjectEntries: searchMentions,
    onSelectModel: runtime.selectConversationModel,
    onSend: sendInput,
    onCapabilitySelectionRequestConsumed,
    onStartThreadReview: startReview,
  };
  const workspace: DesktopWorkspacePanelModel = {
    context: {
      activeProject,
      activeTurnId: runtime.activeTurnId,
      activeWorkspace,
      fileWorkspace,
      config: runtime.config,
      currentThread: runtime.currentThread,
      entryOperationPending: projectWorkspace.entryOperationPending,
      fileDraft: projectWorkspace.fileDraft,
      isFileDirty: projectWorkspace.isFileDirty,
      fileFocusRequest: projectWorkspace.fileFocusRequest,
      filePreview: projectWorkspace.filePreview,
      plugins: [...pluginManagement.plugins],
      reviewError: workspacePanels.reviewError,
      reviewFocusRequest,
      reviewLoading: workspacePanels.reviewLoading,
      reviewState: workspacePanels.reviewState,
      runtimeClient: runtime.client,
      selectedWorkspaceApp: workspacePanels.selectedWorkspaceApp,
      skills: [...skills.skills],
      workspaceApps: workspacePanels.workspaceApps,
    },
    panels: {
      bottomActivePanel: workspacePanels.bottomActivePanel,
      bottomPanelSlot: workspacePanels.bottomPanelSlot,
      bottomPanelVisible: workspacePanels.bottomPanelVisible,
      conversationDebugEnabled: workspacePanels.conversationDebugEnabled,
      sideActivePanel: workspacePanels.sideActivePanel,
      sidePanelPresent: workspacePanels.sidePanelPresent,
      sidePanelSlot: workspacePanels.sidePanelSlot,
      terminalSessionsByPanelId: workspacePanels.terminalSessionsByPanelId,
    },
    layout: {
      terminalHeight,
      terminalMaxHeight,
      terminalMinHeight,
      workspaceMaxWidth,
      workspaceMinWidth,
      workspaceWidth,
      onTerminalResizeStart,
      onTerminalResizeStep,
      onWorkspaceResizeStart,
      onWorkspaceResizeStep,
    },
    actions: {
      onSendBrowserAnnotations: sendBrowserAnnotations,
      onAccessModeChange: (selection) => { void runtime.saveRuntimePreferences(selection); },
      onActivateBottomPanel: (panelId) => {
        const panel = workspacePanels.bottomPanelSlot.panels.find((item) => item.id === panelId);
        if (panel?.type === 'file' && panel.filePath) {
          void projectWorkspace.openRootFile(panel.filePath, undefined, panel.rootId);
          return;
        }
        if (panel?.type === 'files') projectWorkspace.clearFilePreview();
        workspacePanels.activateDesktopPanel('bottom', panelId);
      },
      onHideBottomSlot: workspacePanels.hideBottomPanel,
      onClosePanel: workspacePanels.closeDesktopPanelItem,
      onOpenCommitMessageEditor: workspacePanels.openCommitMessageEditor,
      onCopyFilePath: workspacePanels.copyWorkspaceFilePath,
      onCreateEntry: projectWorkspace.createEntry,
      onRenameEntry: projectWorkspace.renameEntry,
      onMoveEntry: projectWorkspace.moveEntry,
      onDeleteEntry: projectWorkspace.deleteEntry,
      onExternalOpenFile: workspacePanels.openFileInWorkspaceApp,
      onMoveBottomPanel: (panelId, targetPlacement, targetPanelId, placement) => {
        workspacePanels.moveDesktopPanel('bottom', panelId, targetPlacement, targetPanelId, placement);
      },
      onNewTerminal: () => workspacePanels.openDesktopPanel('bottom', 'terminal'),
      onOpenBrowser: openBrowserUrl,
      onOpenConversationDebug: () => workspacePanels.openDesktopPanel('side', 'conversation-debug'),
      onOpenChangesPanel: () => workspacePanels.openDesktopPanel('side', 'changes'),
      onOpenDesign: workspacePanels.openDesignPanel,
      onOpenEntry: (entry) => { void projectWorkspace.openEntry(entry); },
      onOpenFileReviewPanel: openFileReviewPanel,
      onSelectFileRoot: workspacePanels.openFilesPanelForRoot,
      onOpenFilesPanel: () => {
        projectWorkspace.clearFilePreview();
        workspacePanels.openDesktopPanel('side', 'files');
      },
      onOpenFileWithApp: workspacePanels.openFileWithWorkspaceApp,
      onOpenMarkdownWebLink: openMarkdownWebLink,
      onOpenProjectFile: projectWorkspace.openProjectFile,
      onOpenSideChat: () => workspacePanels.openDesktopPanel('side', 'chat'),
      onOpenSideTerminalPanel: () => workspacePanels.openDesktopPanel('side', 'terminal'),
      onOpenWorkspaceDirectory: (directoryPath) => { void workspacePanels.openWorkspaceDirectory(directoryPath); },
      onReloadThreads: runtime.reloadThreads,
      onReorderBottomPanels: (panelId, targetPanelId, placement) => {
        workspacePanels.reorderDesktopPanel('bottom', panelId, targetPanelId, placement);
      },
      onReviewBaseRefChange: workspacePanels.selectReviewBaseRef,
      onReviewRefresh: workspacePanels.loadReviewState,
      onReviewSourceChange: workspacePanels.setReviewSource,
      onRevealFile: workspacePanels.revealWorkspaceFile,
      onSearchProjectEntries: projectWorkspace.searchProjectEntries,
      onSearchProjectText,
      onSelectModel: runtime.selectConversationModel,
      onSideChatError: runtime.setError,
      onStartThreadReview: startReview,
      onUpdateDesktopPanel: workspacePanels.updateDesktopPanel,
    },
  };

  return <WorkspaceBrowserMentions side={workspacePanels.sidePanelSlot.panels} bottom={workspacePanels.bottomPanelSlot.panels}
    primaryThreadId={runtime.currentThread?.id ?? null}>
    <ChatForkProvider
      threadId={runtime.currentThread?.id ?? null}
      disabled={Boolean(runtime.activeTurnId) || runtime.contextCompacting}
      canCreateWorktree={Boolean(activeWorkspace?.gitRoot)}
      onFork={onForkThread}
      onError={runtime.setError}
    >
      <ReviewCommentChatContext.Provider value={reviewComments}>
        <AppChatSurface conversation={conversation} onOpenPlugin={onOpenPlugin} workspace={workspace} />
      </ReviewCommentChatContext.Provider>
    </ChatForkProvider>
  </WorkspaceBrowserMentions>;
}
