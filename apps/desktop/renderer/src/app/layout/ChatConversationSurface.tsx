import type { WorkspaceDraftReference } from '../../features/chat/session/chatDraftReferences.js';
import type { ChatComposerSendIntent, SetChatComposerDraft } from '../../features/chat/hooks/useChatComposerSession.js';
import type {
  MessagePatch,
  WorkspaceFileChangeAction,
  ThreadFileChangesResult,
  AnswerRuntimeApprovalInput,
  DesktopRuntimeClient,
  RuntimeConfiguredModelReference,
  RuntimeConfigState,
  RuntimePluginSummary,
  RuntimeSkillSummary,
  RuntimeSkillReference,
  RuntimeThread,
  WorkspaceEntrySearchResponse,
  WorkspaceProject,
} from '@setsuna-desktop/contracts';
import type { ReviewTarget } from '@setsuna-desktop/feature-review/contracts';
import type { ChatThinkingSelection, ChatTurnNavigationRequest } from '@setsuna-desktop/renderer-contracts/chat';
import { useMemo, type ReactNode } from 'react';
import { WorkspaceChatDock } from './workspace/WorkspaceChatDock.js';
import type { ChatAttachmentStore } from '../../features/chat/composer/chatAttachmentStore.js';
import type { ChatComposerSendOptions } from '../../features/chat/composer/chatComposerSendOptions.js';
import { ChatWorkspace } from '../../features/chat/ChatWorkspace.js';
import type { ChatStarterLocationSelection, ChatStarterProjectSelection } from '../../features/chat/conversation/ChatStarterWorkspace.js';
import type { ChatModelSelectionHandler } from '../../features/chat/chatModelSelection.js';
import type { ChatPresentation, ChatStarterPresentation } from '../../features/chat/conversation/chat-workspace-types.js';
import type { ChatQueuedTurnActions } from '../../features/chat/hooks/useQueuedTurnInputActions.js';
import { MarkdownNavigationProvider } from '../../features/chat/markdown/MarkdownNavigationProvider.js';
import type { WorkspaceFileContextTarget } from '../../features/workspace/WorkspaceFileContextMenu.js';
import type {
  DesktopReviewOpenHandler,
  DesktopReviewState,
} from '../../features/workspace/model.js';
import type { RuntimeAccessModeSelection } from '../../shared/lib/runtimeAccessMode.js';
import type {
  ChatImageAttachmentOutcome,
  ChatImageAttachmentRequest,
  ChatCapabilitySelectionRequest,
  ChatFindRequest,
  ChatWorkspaceMentionRequest,
  ConversationOverviewVisibility,
} from '../types.js';

export type ChatConversationSurfaceModel = Readonly<{
  workspaceSinglePane: boolean;
  conversationInfo?: ReactNode;
  composerHeader?: ReactNode;
  presentation?: ChatPresentation;
  starterPresentation?: ChatStarterPresentation;
  turnNavigationRequest?: ChatTurnNavigationRequest;
  defaultThinking?: ChatThinkingSelection;
  starterProjectSelection: ChatStarterProjectSelection;
  starterLocationSelection: ChatStarterLocationSelection;
  activeTurnId: string | null;
  activeWorkspace?: WorkspaceProject;
  canClearContext: boolean;
  composerKey: string;
  attachmentStore?: ChatAttachmentStore;
  config: RuntimeConfigState | null;
  conversationOverviewVisibility: ConversationOverviewVisibility;
  contextCompacting: boolean;
  currentThread: RuntimeThread | null;
  draft: string;
  draftSkillReferences?: RuntimeSkillReference[];
  draftSendIntent?: ChatComposerSendIntent;
  retrievingQueuedInput?: boolean;
  draftWorkspaceReferences?: WorkspaceDraftReference[];
  focusComposerRequest: number;
  findInChatRequest?: ChatFindRequest;
  onFindInChatRequestConsumed?(requestId: number): void;
  plugins: RuntimePluginSummary[];
  queuedTurnActions: ChatQueuedTurnActions;
  reviewError: string | null;
  reviewState: DesktopReviewState | null;
  runtimeClient: DesktopRuntimeClient;
  capabilitySelectionRequest: ChatCapabilitySelectionRequest | null;
  skills: RuntimeSkillSummary[];
  onAccessModeChange(selection: RuntimeAccessModeSelection): void;
  onAnswerApproval(approvalId: string, input: AnswerRuntimeApprovalInput): void | Promise<void>;
  onCancelActiveTurn(): void;
  onCompactContext(): void;
  onClearContext(): void;
  onConversationOverviewRenderedChange(visible: boolean): void;
  onDeleteMessages(messageIds: string[]): void | Promise<void>;
  onFileChangesAction?(toolCallIds: string[], action: WorkspaceFileChangeAction): void | Promise<void | ThreadFileChangesResult>;
  onDraftChange: SetChatComposerDraft;
  onEditUserMessage(messageId: string, input: MessagePatch): void | Promise<void>;
  onFocusComposerRequestConsumed(requestId: number): void;
  onOpenBrowser(url?: string): void;
  onOpenFileReview?: DesktopReviewOpenHandler;
  onOpenMarkdownWebLink(url: string): void;
  onOpenModelSettings(): void;
  onOpenProjectFile(filePath: string, line?: number): void;
  onOpenSideChat(): void;
  onOpenWorkspaceDirectory(directoryPath: string): void;
  onSearchProjectEntries(query?: string, parent?: string | null): Promise<WorkspaceEntrySearchResponse>;
  onSelectModel: ChatModelSelectionHandler;
  onSend(value?: string, options?: ChatComposerSendOptions): Promise<boolean>;
  onCapabilitySelectionRequestConsumed(requestId: number): void;
  onStartThreadReview(
    target: ReviewTarget,
    modelSelection?: RuntimeConfiguredModelReference,
  ): Promise<unknown>;
}>;

export function ChatConversationSurface({
  imageAttachmentRequest,
  model,
  onImageAttachmentRequestConsumed,
  onOpenWorkspaceFileContextMenu,
  activeFileMenuTriggerId,
  onWorkspaceMentionRequestConsumed,
  workspaceMentionRequest,
  reviewControls,
  starterControls,
}: Readonly<{
  imageAttachmentRequest: ChatImageAttachmentRequest | null;
  model: ChatConversationSurfaceModel;
  onImageAttachmentRequestConsumed(requestId: number, outcome: ChatImageAttachmentOutcome): void;
  onOpenWorkspaceFileContextMenu(target: WorkspaceFileContextTarget): void;
  activeFileMenuTriggerId?: string;
  onWorkspaceMentionRequestConsumed(requestId: number): void;
  reviewControls?: ReactNode;
  starterControls?: ReactNode;
  workspaceMentionRequest: ChatWorkspaceMentionRequest | null;
}>) {
  const { focusComposerRequest, findInChatRequest, capabilitySelectionRequest } = model;
  const revealRequests = useMemo(() => [
    focusComposerRequest, findInChatRequest?.requestId, imageAttachmentRequest?.requestId,
    workspaceMentionRequest?.requestId, capabilitySelectionRequest?.requestId,
  ], [focusComposerRequest, findInChatRequest, imageAttachmentRequest, workspaceMentionRequest, capabilitySelectionRequest]);
  return <WorkspaceChatDock floating={model.workspaceSinglePane} title={model.currentThread?.title} projectName={model.activeWorkspace?.name}
    running={Boolean(model.activeTurnId)} revealRequests={revealRequests}>
    {({ visible, focusOnReveal, placeStarterControls }) => <MarkdownNavigationProvider
      onOpenInAppBrowser={model.onOpenBrowser}
      onOpenWebLink={model.onOpenMarkdownWebLink}
      workspaceRoot={model.activeWorkspace?.path}
      onOpenWorkspaceDirectory={model.onOpenWorkspaceDirectory}
      onOpenWorkspaceFile={model.onOpenProjectFile}
      onOpenWorkspaceFileContextMenu={onOpenWorkspaceFileContextMenu}
      activeFileMenuTriggerId={activeFileMenuTriggerId}
      onSearchWorkspaceEntries={model.onSearchProjectEntries}
    >
      <ChatWorkspace
        compact={model.workspaceSinglePane}
        conversationInfo={model.conversationInfo}
        composerHeader={model.composerHeader}
        presentation={model.presentation}
        turnNavigationRequest={model.turnNavigationRequest}
        defaultThinking={model.defaultThinking}
        activeProject={model.activeWorkspace}
        activeTurnId={model.activeTurnId}
        canClearContext={model.canClearContext}
        client={model.runtimeClient}
        composerKey={model.composerKey}
        attachmentStore={model.attachmentStore}
        config={model.config}
        contextCompacting={model.contextCompacting}
        conversationOverviewVisibility={model.workspaceSinglePane ? 'hidden' : model.conversationOverviewVisibility}
        currentThread={model.currentThread}
        draft={model.draft}
        draftSkillReferences={model.draftSkillReferences}
        draftSendIntent={model.draftSendIntent}
        retrievingQueuedInput={model.retrievingQueuedInput}
        draftWorkspaceReferences={model.draftWorkspaceReferences}
        focusComposerOnReveal={focusOnReveal}
        focusComposerRequest={visible ? focusComposerRequest : 0}
        findInChatRequest={visible ? findInChatRequest : undefined}
        onFindInChatRequestConsumed={model.onFindInChatRequestConsumed}
        imageAttachmentRequest={visible ? imageAttachmentRequest : null}
        plugins={model.plugins}
        queuedTurnActions={model.queuedTurnActions}
        reviewControls={reviewControls}
        starterControls={placeStarterControls(starterControls)}
        starterPresentation={model.starterPresentation}
        reviewError={model.reviewError}
        reviewState={model.reviewState}
        capabilitySelectionRequest={visible ? capabilitySelectionRequest : null}
        skills={model.skills}
        workspaceMentionRequest={visible ? workspaceMentionRequest : null}
        onAccessModeChange={model.onAccessModeChange}
        onAnswerApproval={model.onAnswerApproval}
        onCancelActiveTurn={model.onCancelActiveTurn}
        onClearContext={model.onClearContext}
        onCompactContext={model.onCompactContext}
        onConversationOverviewRenderedChange={model.onConversationOverviewRenderedChange}
        onDeleteMessages={model.onDeleteMessages}
        onFileChangesAction={model.onFileChangesAction}
        onDraftChange={model.onDraftChange}
        onEditUserMessage={model.onEditUserMessage}
        onFocusComposerRequestConsumed={model.onFocusComposerRequestConsumed}
        onImageAttachmentRequestConsumed={onImageAttachmentRequestConsumed}
        onOpenFileReview={model.onOpenFileReview}
        onOpenModelSettings={model.onOpenModelSettings}
        onOpenSideChat={model.onOpenSideChat}
        onSearchProjectEntries={model.onSearchProjectEntries}
        onSelectModel={model.onSelectModel}
        onSend={model.onSend}
        onCapabilitySelectionRequestConsumed={model.onCapabilitySelectionRequestConsumed}
        onStartThreadReview={model.onStartThreadReview}
        onWorkspaceMentionRequestConsumed={onWorkspaceMentionRequestConsumed}
      />
    </MarkdownNavigationProvider>}
  </WorkspaceChatDock>;
}
