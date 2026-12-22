import { useDesignFeedbackSend } from './mentions/DesignSelectionReference.js';
import { chatDesignProjectId } from './mentions/chatMentionItems.js';
import { UserMessageEditor } from './conversation/messages/UserMessageEditor.js';
import { DesignRefinementInput } from './composer/inline/DesignRefinementInput.js';
import type { WorkspaceDraftReference } from './session/chatDraftReferences.js';
import type { ChatComposerSendIntent, SetChatComposerDraft } from './hooks/useChatComposerSession.js';
import type {
  MessagePatch,
  WorkspaceFileChangeAction,
  ThreadFileChangesResult,
  DesktopRuntimeClient,
  RuntimeConfiguredModelReference,
  RuntimeConfigState,
  RuntimeEditorContext,
  RuntimePluginSummary,
  RuntimeSkillSummary,
  RuntimeSkillReference,
  RuntimeThread,
  WorkspaceEntrySearchResponse,
  WorkspaceProject,
} from '@setsuna-desktop/contracts';
import type { ReviewTarget } from '@setsuna-desktop/feature-review/contracts';
import {
  chatComposerSlot,
  chatConversationSlot,
  chatDetailsSlot,
  type ChatThinkingSelection,
  type ChatTurnNavigationRequest,
} from '@setsuna-desktop/renderer-contracts/chat';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type {
  ChatImageAttachmentOutcome,
  ChatImageAttachmentRequest,
  ChatCapabilitySelectionRequest,
  ChatFindRequest,
  ChatWorkspaceMentionRequest,
  ConversationOverviewVisibility,
} from '../../app/types.js';
import type { RuntimeAccessModeSelection } from '../../shared/lib/runtimeAccessMode.js';
import type {
  DesktopReviewOpenHandler,
  DesktopReviewState,
} from '../workspace/model.js';
import type { ChatAttachmentStore } from './composer/chatAttachmentStore.js';
import type { ChatComposerSendOptions } from './composer/chatComposerSendOptions.js';
import { ChatComposer } from './ChatComposer.js';
import { ChatModelSetupNotice } from './ChatModelSetupNotice.js';
import type { ChatModelSelectionHandler } from './chatModelSelection.js';
import { useConversationOverviewLayout } from './conversation/ChatWorkspaceScroll.js';
import { ConversationOverviewPanel } from './conversation/ConversationOverviewPanel.js';
import type { AnswerApprovalHandler, ChatPresentation, ChatStarterPresentation } from './conversation/chat-workspace-types.js';
import { ChatStarter, ChatStarterContent } from './conversation/ChatStarter.js';
import { activeModelContextBudget, contextTokenUsageFromThread } from './conversation/chatContextUsage.js';
import { conversationOverviewFromMessages } from './conversation/chatConversationOverview.js';
import { AnswerSurface } from './generative-ui/ProgramBlock.js';
import { Button } from '@setsuna-desktop/renderer-ui';
import { hasChatMentions } from './composer/chatComposerSlots.js';
import { AnswerSendButton } from './generative-ui/AnswerSendButton.js';
import { ChatTranscript } from './conversation/ChatTranscript.js';
import { CollaborationApprovals } from './CollaborationApprovals.js';
import type { ChatQueuedTurnActions } from './hooks/useQueuedTurnInputActions.js';
import { useModelSetupNotice } from './hooks/useModelSetupNotice.js';
import { useChatStarterTransition } from './hooks/useChatStarterTransition.js';
import { useChatCancelTarget } from './hooks/useChatCancelTarget.js';
import { useChatSendPresentation } from './hooks/useChatSendPresentation.js';
import { useConversationExportPreview } from './export/useConversationExportPreview.js';
import { ConversationExportOverlay } from './export/ConversationExportOverlay.js';
import { useThreadMessageHistory } from './hooks/useThreadMessageHistory.js';
import { RendererOwnedSingleSlot } from '../../kernel/renderer-plugins/RendererKernelProvider.js';

export function ChatWorkspace({
  readOnly = false,
  compact = false,
  allowAgentMentions = true,
  conversationInfo,
  composerHeader,
  presentation = 'workspace',
  turnNavigationRequest,
  defaultThinking,
  activeTurnId,
  activeProject,
  canClearContext,
  client,
  composerKey,
  attachmentStore,
  config,
  conversationOverviewVisibility = 'auto',
  contextCompacting = false,
  currentThread,
  parentThread,
  draft,
  draftSkillReferences,
  draftSendIntent,
  retrievingQueuedInput,
  draftWorkspaceReferences,
  focusComposerOnReveal = false,
  focusComposerRequest = 0,
  findInChatRequest,
  onFindInChatRequestConsumed,
  imageAttachmentRequest,
  capabilitySelectionRequest,
  workspaceMentionRequest,
  skills,
  onCancelActiveTurn,
  onAccessModeChange,
  onAnswerApproval,
  onConversationOverviewRenderedChange,
  onFocusComposerRequestConsumed,
  onCompactContext,
  onClearContext,
  onDeleteMessages,
  onFileChangesAction,
  onDraftChange,
  onEditUserMessage,
  onOpenSideChat,
  onOpenFileReview,
  onOpenModelSettings,
  onSelectModel,
  onSearchProjectEntries,
  onSend,
  queuedTurnActions,
  onStartThreadReview,
  onImageAttachmentRequestConsumed,
  onCapabilitySelectionRequestConsumed,
  onWorkspaceMentionRequestConsumed,
  reviewControls,
  starterControls,
  starterPresentation,
  reviewError = null,
  reviewState = null,
  plugins = [],
  variant = 'main',
}: {
  readOnly?: boolean;
  compact?: boolean;
  allowAgentMentions?: boolean;
  conversationInfo?: ReactNode;
  composerHeader?: ReactNode;
  presentation?: ChatPresentation;
  turnNavigationRequest?: ChatTurnNavigationRequest;
  defaultThinking?: ChatThinkingSelection;
  activeTurnId: string | null;
  activeProject?: WorkspaceProject;
  canClearContext: boolean;
  client: DesktopRuntimeClient;
  composerKey: string;
  attachmentStore?: ChatAttachmentStore;
  config: RuntimeConfigState | null;
  conversationOverviewVisibility?: ConversationOverviewVisibility;
  contextCompacting?: boolean;
  currentThread: RuntimeThread | null;
  parentThread?: RuntimeThread | null;
  draft: string;
  draftSkillReferences?: RuntimeSkillReference[];
  draftSendIntent?: ChatComposerSendIntent;
  retrievingQueuedInput?: boolean;
  draftWorkspaceReferences?: WorkspaceDraftReference[];
  focusComposerOnReveal?: boolean;
  focusComposerRequest?: number;
  findInChatRequest?: ChatFindRequest;
  onFindInChatRequestConsumed?(requestId: number): void;
  imageAttachmentRequest?: ChatImageAttachmentRequest | null;
  capabilitySelectionRequest: ChatCapabilitySelectionRequest | null;
  workspaceMentionRequest?: ChatWorkspaceMentionRequest | null;
  skills: RuntimeSkillSummary[];
  onCancelActiveTurn: () => void;
  onAccessModeChange: (selection: RuntimeAccessModeSelection) => void;
  onAnswerApproval: AnswerApprovalHandler;
  onConversationOverviewRenderedChange?: (visible: boolean) => void;
  onFocusComposerRequestConsumed?: (requestId: number) => void;
  onCompactContext: () => void;
  onClearContext: () => void;
  onDeleteMessages: (messageIds: string[]) => void | Promise<void>;
  onFileChangesAction?: (toolCallIds: string[], action: WorkspaceFileChangeAction) => void | Promise<void | ThreadFileChangesResult>;
  onDraftChange: SetChatComposerDraft;
  onEditUserMessage: (messageId: string, input: MessagePatch, editorContext?: RuntimeEditorContext) => void | Promise<void>;
  onOpenSideChat?: () => void;
  onOpenFileReview?: DesktopReviewOpenHandler;
  onOpenModelSettings?: () => void;
  onSelectModel: ChatModelSelectionHandler;
  onSearchProjectEntries: (query?: string, parent?: string | null) => Promise<WorkspaceEntrySearchResponse>;
  onSend: (value?: string, options?: ChatComposerSendOptions) => Promise<boolean>;
  queuedTurnActions: ChatQueuedTurnActions;
  onStartThreadReview: (
    target: ReviewTarget,
    modelSelection?: RuntimeConfiguredModelReference,
  ) => Promise<unknown>;
  onImageAttachmentRequestConsumed?: (requestId: number, outcome: ChatImageAttachmentOutcome) => void;
  onCapabilitySelectionRequestConsumed: (requestId: number) => void;
  onWorkspaceMentionRequestConsumed?: (requestId: number) => void;
  reviewControls?: ReactNode;
  starterControls?: ReactNode;
  starterPresentation?: ChatStarterPresentation;
  reviewError?: string | null;
  reviewState?: DesktopReviewState | null;
  plugins?: RuntimePluginSummary[];
  variant?: 'main' | 'side';
}) {
  const workspaceRef = useChatCancelTarget(readOnly ? null : activeTurnId, onCancelActiveTurn);
  const messenger = presentation === 'messenger';
  const canMentionAgents = allowAgentMentions && !messenger && !readOnly && currentThread?.kind !== 'side' && !currentThread?.parentThreadId;
  const inlineSources = {
    client, activeProject, allowAgentMentions: canMentionAgents, designProjectId: chatDesignProjectId(currentThread, activeProject),
    skills, plugins, onSearchProjectEntries,
  };
  const messageHistory = useThreadMessageHistory(client, currentThread);
  const messages = messageHistory.messages;
  const editMessage = useCallback((id: string, patch: MessagePatch) => {
    // Older pages live in the transcript, outside the current thread's tail snapshot.
    const context = messages.find(message => message.id === id)?.editorContext;
    return context ? onEditUserMessage(id, patch, context) : onEditUserMessage(id, patch);
  }, [messages, onEditUserMessage]);
  const { pendingMessages, sendInput, submitting, rememberExternalOptions, getExternalOptions } = useChatSendPresentation({
    activeTurnId, composerKey, currentThread, draft, messages, onSend,
  });
  useDesignFeedbackSend(getExternalOptions, readOnly ? undefined : onSend, (props, defaults) =>
    <DesignRefinementInput {...inlineSources} {...props} config={config} currentThread={currentThread} defaults={defaults} />);
  const historyThread = useMemo(
    () => currentThread ? { ...currentThread, messages } : null,
    [currentThread, messages],
  );
  const conversationRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [contentNode, setContentNode] = useState<HTMLDivElement | null>(null);
  const scrollToBottomRef = useRef<(() => void) | null>(null);
  const [selectionModeActive, setSelectionModeActive] = useState(false);
  const answersReadOnly = readOnly || selectionModeActive || messenger || !currentThread;
  const exportPreview = useConversationExportPreview(client, currentThread?.id);
  const showThinkingInTranscript = config?.desktopSettings?.showThinkingInTranscript === true;
  const contextUsage = useMemo(() => contextTokenUsageFromThread(
    historyThread,
    activeModelContextBudget(config, historyThread),
  ), [config, historyThread]);
  const contextCompactionRunning = contextCompacting || currentThread?.contextCompaction?.status === 'running';
  const conversationOverview = useMemo(() => (variant === 'main' && !messenger
    ? conversationOverviewFromMessages(messages, activeTurnId, messageHistory.fileChangeGroups) : null),
  [activeTurnId, messageHistory.fileChangeGroups, messages, messenger, variant]);
  const overviewLayout = useConversationOverviewLayout(conversationRef, contentNode);
  const overviewVisible = conversationOverviewVisibility === 'shown'
    || (conversationOverviewVisibility === 'auto' && overviewLayout !== 'hidden');
  const overviewShiftsContent = overviewVisible && overviewLayout === 'shifted';
  const hasOverview = Boolean(conversationInfo || conversationOverview);
  const starterVisible = !readOnly && !activeTurnId && !pendingMessages.length
    && (starterPresentation?.visible ?? messages.length === 0);
  const starterSourceVisible = variant === 'main' && starterVisible;
  const showSideStarter = variant === 'side' && starterPresentation !== undefined && starterVisible;
  const starterIdentity = currentThread?.id ?? composerKey;
  const starterTransition = useChatStarterTransition({
    conversationRef,
    sourceVisible: starterSourceVisible,
    starterKey: starterIdentity,
  });
  const {
    begin: beginStarterTransition,
    cancel: cancelStarterTransition,
    composerHeight: starterComposerHeight,
    offsetY: starterOffsetY,
    phase: starterSettlePhase,
    starterKey,
    visible: starterTransitionVisible,
  } = starterTransition;
  // Task setup leaves its starter immediately, even while the first submission is still pending.
  const showEmptyStarter = starterPresentation ? starterSourceVisible : starterTransitionVisible;
  const { modelSetupNoticeVisible, dismissModelSetupNotice } = useModelSetupNotice(config);
  const modelSetupNotice = showEmptyStarter && modelSetupNoticeVisible && onOpenModelSettings ? (
    <ChatModelSetupNotice onConfigure={onOpenModelSettings} onDismiss={dismissModelSetupNotice} />
  ) : null;
  const conversationClassName = [
    'chat-main-conversation',
    showEmptyStarter ? '' : 'chat-main-conversation--with-transcript',
    (showEmptyStarter && !messenger) || selectionModeActive ? '' : 'chat-main-conversation--with-bottom-sender',
    hasOverview && overviewShiftsContent ? 'chat-main-conversation--overview-shifted' : '',
  ].filter(Boolean).join(' ');
  useEffect(() => {
    onConversationOverviewRenderedChange?.(hasOverview && overviewVisible);
  }, [hasOverview, onConversationOverviewRenderedChange, overviewVisible]);
  const handleSend = useCallback<NonNullable<typeof onSend>>(
    async (value, options) => {
      // 发送消息代表用户重新关注最新进度；同时恢复 sticky，后续流式内容会持续贴底。
      scrollToBottomRef.current?.();
      if (!compact && !starterPresentation) beginStarterTransition();
      try {
        const sent = await sendInput(value, options);
        if (!sent) cancelStarterTransition();
        return sent;
      } catch (error) {
        cancelStarterTransition();
        throw error;
      }
    },
    [beginStarterTransition, cancelStarterTransition, compact, sendInput, starterPresentation],
  );
  const surfaceInstanceId = `${variant}:${currentThread?.id ?? activeProject?.id ?? 'new'}`;
  // Keep the current submission options without invalidating every answer on each keystroke.
  const latestActions = useRef({ handleSend, onDraftChange });
  useLayoutEffect(() => { latestActions.current = { handleSend, onDraftChange }; }, [handleSend, onDraftChange]);
  const hasDraft = !!draft;
  const queued = !!activeTurnId;
  const answerActions = useMemo(() => ({
    renderCompose: answersReadOnly ? undefined : (label: string, text: string, disabled: boolean) =>
      <Button disabled={disabled || hasDraft || hasChatMentions(text)}
        onClick={() => latestActions.current.onDraftChange(current => current || text)}>{label}</Button>,
    renderSendMessage: answersReadOnly ? undefined : (label: string, text: string, disabled: boolean) =>
      <AnswerSendButton label={label} text={text} queued={queued} disabled={disabled || submitting}
        onSend={input => latestActions.current.handleSend(input, { ...getExternalOptions(), preserveDraft: true })} />,
  }), [answersReadOnly, hasDraft, queued, submitting, getExternalOptions]);
  const turns = currentThread?.turns;
  const threadId = currentThread?.id;
  const answerSurface = useMemo(() => ({
    surface: surfaceInstanceId, threadId, readOnly: answersReadOnly, ...answerActions,
    status: (id: string) => turns?.find(turn => turn.id === id)?.status,
    image(turnId: string, target: string) {
      for (const message of messages) {
        if (message.turnId !== turnId) continue;
        const image = message.attachments?.find(a => a.id === target && a.source === 'generated');
        if (image?.source === 'generated') return image;
      }
    },
  }), [surfaceInstanceId, threadId, answersReadOnly, answerActions, turns, messages]);
  const composerSurfaceInstanceId = `${variant}:${composerKey}`;
  const composer = (starter = false) => (
    <RendererOwnedSingleSlot
      instanceKey={composerSurfaceInstanceId}
      slot={chatComposerSlot}
      props={{
        surfaceInstanceId: composerSurfaceInstanceId,
        renderDefault: () => (
          <ChatComposer
            header={composerHeader}
            compact={compact}
            presentation={presentation}
            key={composerKey}
            preferenceKey={composerKey}
            attachmentStore={attachmentStore}
            activeTurnId={activeTurnId}
            activeProject={activeProject}
            allowAgentMentions={canMentionAgents}
            canClearContext={canClearContext}
            client={client}
            contextCompacting={contextCompactionRunning}
            contextUsage={contextUsage}
            config={config}
            defaultThinking={defaultThinking}
            currentThread={historyThread}
            parentThread={parentThread}
            draft={draft}
            draftSkillReferences={draftSkillReferences}
            draftSendIntent={draftSendIntent}
            retrievingQueuedInput={retrievingQueuedInput}
            draftWorkspaceReferences={draftWorkspaceReferences}
            focusOnReveal={focusComposerOnReveal}
            focusRequest={focusComposerRequest}
            onFocusRequestConsumed={onFocusComposerRequestConsumed}
            imageAttachmentRequest={imageAttachmentRequest}
            capabilitySelectionRequest={capabilitySelectionRequest}
            workspaceMentionRequest={workspaceMentionRequest}
            skills={skills}
            plugins={plugins}
            sideConversation={variant === 'side'}
            starter={starter}
            submissionPending={submitting}
            onCancelActiveTurn={onCancelActiveTurn}
            onAccessModeChange={onAccessModeChange}
            onCompactContext={onCompactContext}
            onClearContext={onClearContext}
            onDraftChange={onDraftChange}
            onSelectModel={onSelectModel}
            onSearchProjectEntries={onSearchProjectEntries}
            onOpenSideChat={onOpenSideChat}
            onExternalSendOptions={rememberExternalOptions}
            onSend={handleSend}
            queuedTurnActions={queuedTurnActions}
            onStartThreadReview={onStartThreadReview}
            onImageAttachmentRequestConsumed={onImageAttachmentRequestConsumed}
            onCapabilitySelectionRequestConsumed={onCapabilitySelectionRequestConsumed}
            onWorkspaceMentionRequestConsumed={onWorkspaceMentionRequestConsumed}
          />
        ),
      }}
    />
  );
  const conversation = (renderDefault: () => ReactNode) => (
    <RendererOwnedSingleSlot
      instanceKey={surfaceInstanceId}
      slot={chatConversationSlot}
      props={{ surfaceInstanceId, renderDefault }}
    />
  );
  return (
    <main ref={workspaceRef} data-chat-workspace={variant} className={`chat-main-panel desktop-chat-panel ${variant === 'side' ? 'desktop-chat-panel--side' : ''} ${messenger ? 'desktop-chat-panel--messenger' : ''}`}>
      <div className="chat-main-workspace">
        <div className={conversationClassName} ref={conversationRef}>
          {showEmptyStarter ? (
            <div className="chat-messages chat-messages--starter" data-compact-starter={compact && !starterPresentation && !messenger || undefined}>
              <div className="chat-content-frame" ref={setContentNode}>
                <ChatStarter
                  key={starterKey}
                  composer={messenger ? null : composer(true)}
                  contextBar={!starterPresentation && (!currentThread || starterSettlePhase) ? starterControls : undefined}
                  footer={starterPresentation?.footer}
                  settleComposerHeight={starterComposerHeight}
                  settleOffsetY={starterOffsetY}
                  settlePhase={starterSettlePhase}
                >
                  {conversation(() => starterPresentation ? <>
                    {starterPresentation.content}
                    {modelSetupNotice ? <div className="chat-starter__notice chat-starter__reveal chat-starter__reveal--notice">{modelSetupNotice}</div> : null}
                  </> : (
                    <ChatStarterContent
                      modelSetupNotice={modelSetupNotice}
                      projectName={activeProject?.name}
                    />
                  ))}
                </ChatStarter>
              </div>
            </div>
          ) : conversation(() => (
            <AnswerSurface.Provider value={answerSurface}>
            <ChatTranscript
              key={surfaceInstanceId}
              presentation={presentation}
              readingPositionScope={currentThread && variant === 'main' ? { client, threadId: currentThread.id } : undefined}
              turnNavigationRequest={turnNavigationRequest}
              findRequest={findInChatRequest}
              onFindRequestConsumed={onFindInChatRequestConsumed}
              activeTurnId={activeTurnId}
              contextCompactionRunning={contextCompactionRunning}
              contentRef={contentRef}
              onContentNodeChange={setContentNode}
              currentThread={currentThread}
              messageHistory={messageHistory}
              messages={messages}
              pendingMessages={pendingMessages}
              plugins={plugins}
              scrollToBottomRef={scrollToBottomRef}
              showEmptyStarter={showSideStarter}
              showThinkingInTranscript={showThinkingInTranscript}
              skills={skills}
              starterContent={starterPresentation?.content}
              onAnswerApproval={onAnswerApproval}
              {...(readOnly ? { readOnly: true } : {
                onDeleteMessages, onEditUserMessage: editMessage, onFileChangesAction, onSelectionModeChange: setSelectionModeActive,
                onExportMessages: currentThread ? (ids, format) => exportPreview.prepare(currentThread.id, format, ids) : undefined,
                renderMessageEditor: (props) => <UserMessageEditor key={props.message.id} {...props} {...inlineSources} />,
              })}
              onOpenFileReview={onOpenFileReview}
            />
            </AnswerSurface.Provider>
          ))}
          {!messenger && currentThread && !currentThread.parentThreadId ? <CollaborationApprovals key={currentThread.id} parentThreadId={currentThread.id} client={client} /> : null}
          {overviewVisible && hasOverview ? (
            <div className={`chat-conversation-overview ${conversationInfo ? 'chat-conversation-overview--custom' : ''}`}>
              <RendererOwnedSingleSlot
                instanceKey={surfaceInstanceId}
                slot={chatDetailsSlot}
                props={{
                  surfaceInstanceId,
                  renderDefault: () => conversationInfo ? <div className="chat-conversation-overview-panel">{conversationInfo}</div> : conversationOverview ? (
                    <ConversationOverviewPanel
                      activeProject={activeProject}
                      overview={conversationOverview}
                      client={client} before={messageHistory.nextBefore} messages={messages}
                      reviewControls={reviewControls}
                      reviewError={reviewError}
                      reviewState={reviewState}
                      onOpenReview={onOpenFileReview}
                      currentThread={currentThread}
                    />
                  ) : null,
                }}
              />
            </div>
          ) : null}
          {readOnly || (showEmptyStarter && !messenger) || selectionModeActive ? null : composer()}
        </div>
      </div>
      <ConversationExportOverlay state={exportPreview.state} onClose={exportPreview.close} />
    </main>
  );
}
