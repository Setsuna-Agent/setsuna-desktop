import { MessageBubble } from '@setsuna-desktop/renderer-ui';

import {
  type RuntimeMessage,
  type RuntimeThreadTurn,
  type WorkspaceFileChangeAction,
  type ThreadFileChangesResult,
  type RuntimeToolRun,
} from '@setsuna-desktop/contracts';
import { BookOpen } from 'lucide-react';
import { memo, useContext, useMemo, type ReactNode } from 'react';
import { useI18n, type Translate } from '../../../shared/i18n/I18nProvider.js';
import { Checkbox } from '../../../shared/ui/primitives.js';
import type { DesktopReviewOpenHandler } from '../../workspace/model.js';
import type { RuntimePluginUse } from '../plugin-usage/runtimePluginUsage.js';
import { RuntimePluginUses } from '../plugin-usage/RuntimePluginUses.js';
import { MarkdownRenderer } from '../markdown/MarkdownRenderer.js';
import { fileChangeRunsForMessages, fileChangeSummaryFromRuns, fileChangeToolCallIds } from '../tool-runs/runtimeFileChanges.js';
import { ChatTurnDetailsContext, useChatDetails, useChatThreadFileChangeGroups } from './ChatThreadProvider.js';
import {
  resolveRuntimeFeatureToolResult,
  useRuntimeFeatureToolResultResolver,
} from '../tool-runs/runtimeFeatureToolResults.js';
import {
  FileChangesSummaryCard,
  RuntimeAssistantTailToolResults,
  RuntimeToolRuns,
} from '../tool-runs/RuntimeToolRuns.js';
import { RuntimeHookRuns } from '../tool-runs/RuntimeHookRunDetails.js';
import type { RuntimeHookUse } from './activity/runtimeHookUsage.js';
import { isDisplayableRuntimeToolRun } from '../tool-runs/runtimeToolRunVisibility.js';
import { isActiveRuntimeToolRun, isPendingRuntimeUserInput } from '../tool-runs/runtimeToolRunState.js';
import { formatGoalExitSummary } from '../goalFormatting.js';
import type { AnswerApprovalHandler, ChatPresentation, WorkHistoryExpandedChangeHandler } from './chat-workspace-types.js';
import { ChatMessengerReply } from './messenger/ChatMessengerReply.js';
import { messengerReplyContent, messengerReplySegments } from './messenger/chatMessengerMessages.js';
import {
  createAssistantGuidanceTimelinePlan,
  type AssistantGuidanceTimelinePlan,
  type AssistantWorkHistoryPlanEntry,
} from './chatAssistantGuidanceTimeline.js';
import {
  createAssistantRunTimeline,
  shouldShowAssistantWaiting,
  type AssistantRunTimelineBlock,
} from './chatAssistantTimeline.js';
import { memoryCitationEntriesFromMessages } from './chatMemoryCitations.js';
import { visibleMarkdownContent } from './chatThinkingContent.js';
import { ChatMessageAttachments } from './ChatMessageAttachments.js';
import { UserMessageContent } from './messages/ChatUserMessageContent.js';
import { ChatUserInputReply, isUserInputReplyRun } from './messages/ChatUserInputReply.js';
import { UserMessageMetadata } from './messages/UserMessageMetadata.js';
import { ChatErrorMessage } from './ChatErrorMessage.js';
import { ChatMessageFooter } from './ChatMessageFooter.js';
import { ChatReviewSummaryCard } from './review/ChatReviewSummaryCard.js';
import {
  assistantRunCopyText,
  assistantRunIsActive,
  assistantRunStatus,
  chatDisplayItemRenderKey,
  type ChatDisplayItem,
} from './chatMessageDisplay.js';
import { workHistoryDisplayState, type WorkHistoryDisplayState } from './chatWorkHistoryState.js';
import {
  ActiveWorkPlaceholder,
  AssistantLoadingIndicator,
} from './ChatWorkHistory.js';
import { ChatWorkHistoryTimeline, type WorkHistoryTimelineSection } from './ChatWorkHistoryTimeline.js';
import { ChatThinkingDisclosure } from './ChatThinkingDisclosure.js';
import { ContextCompactionStatus } from './ContextCompactionStatus.js';

export { ActiveWorkPlaceholder } from './ChatWorkHistory.js';

export const MessageItem = memo(function MessageItem({
  presentation = 'workspace',
  activeAssistantItemId,
  activeTurnId,
  contextCompactionRunning = false,
  selectionMode,
  selectionDisabled = false,
  editor,
  completedTurn,
  item,
  pending = false,
  onAnswerApproval,
  onFileChangesAction,
  onOpenFileReview,
  onStartEdit,
  onStartDelete,
  onStartExport,
  onToggleSelection,
  onWorkHistoryExpandedChange,
  hookUses,
  pluginUses,
  selected,
  showThinkingInTranscript = false,
  workHistoryExpanded = false,
}: {
  presentation?: ChatPresentation;
  activeAssistantItemId: string | null;
  activeTurnId: string | null;
  contextCompactionRunning?: boolean;
  selectionMode: boolean;
  selectionDisabled?: boolean;
  editor?: ReactNode;
  completedTurn?: RuntimeThreadTurn;
  item: ChatDisplayItem;
  pending?: boolean;
  onAnswerApproval: AnswerApprovalHandler;
  onFileChangesAction?: (toolCallIds: string[], action: WorkspaceFileChangeAction) => void | Promise<void | ThreadFileChangesResult>;
  onOpenFileReview?: DesktopReviewOpenHandler;
  onStartEdit?: (message: RuntimeMessage) => void;
  onStartDelete?: (itemId: string) => void;
  onStartExport?: (itemId: string) => void;
  onToggleSelection?: (itemId: string, checked: boolean) => void;
  onWorkHistoryExpandedChange: WorkHistoryExpandedChangeHandler;
  hookUses?: RuntimeHookUse[];
  pluginUses: RuntimePluginUse[];
  selected: boolean;
  showThinkingInTranscript?: boolean;
  /**
   * 用户消息对应的回复是否展开了工作记录。按条传布尔值，切换展开时只有受影响的消息重新渲染，
   * 不会因为共享集合变化而让整段对话在收起动画的第一帧重新渲染。
   */
  workHistoryExpanded?: boolean;
}) {
  const { t } = useI18n();
  if (item.type === 'assistant') {
    return (
      <AssistantRunItem
        presentation={presentation}
        activeTurnId={activeTurnId}
        activeAssistantItemId={activeAssistantItemId}
        contextCompactionActive={contextCompactionRunning && item.id === activeAssistantItemId}
        selectionMode={selectionMode}
        selectionDisabled={selectionDisabled}
        item={item}
        completedTurn={completedTurn}
        onAnswerApproval={onAnswerApproval}
        onFileChangesAction={onFileChangesAction}
        onOpenFileReview={onOpenFileReview}
        onStartDelete={onStartDelete}
        onStartExport={onStartExport}
        onToggleSelection={onToggleSelection}
        onWorkHistoryExpandedChange={onWorkHistoryExpandedChange}
        hookUses={hookUses}
        pluginUses={pluginUses}
        selected={selected}
        showThinkingInTranscript={showThinkingInTranscript}
      />
    );
  }
  if (item.type === 'context') {
    return <ContextCompactionStatus message={item.message} messageId={chatDisplayItemRenderKey(item)} />;
  }
  if (item.type === 'review') {
    const notice = item.message.reviewMode;
    return notice?.kind === 'exited'
      ? <ChatReviewSummaryCard messageId={chatDisplayItemRenderKey(item)} notice={notice} onOpenFile={onOpenFileReview} />
      : null;
  }
  const { message } = item;
  const streaming = message.status === 'streaming';
  const steered = item.steered;
  const assistantTimelineSteerMessageIds = new Set(item.assistantTimelineSteerMessageIds);
  const fallbackGuidanceMessages = item.steerMessages
    .filter((steerMessage) => !assistantTimelineSteerMessageIds.has(steerMessage.id));
  // Handled guidance belongs to the assistant work timeline at its real event position. Only keep
  // this fallback for a failed/unhandled steer that has no completed assistant response to own it.
  const showExtractedGuidance = Boolean(presentation !== 'messenger' && !steered && message.turnId && message.turnId !== activeTurnId && !item.guidanceProcessed && fallbackGuidanceMessages.length && !workHistoryExpanded);
  if (editor) return editor;
  const hasAttachments = Boolean(message.attachments?.length);
  const canEdit = !steered && !message.threadMessage && message.inputKind !== 'goal' && message.inputKind !== 'subagent_task';
  return (
    <article data-message-id={chatDisplayItemRenderKey(item)} data-pending={pending || undefined}
      className={['chat-bubble-item', 'chat-bubble-item--user', selectionMode ? 'chat-bubble-item--selecting' : '', selected ? 'is-selected' : ''].filter(Boolean).join(' ')}>
      {selectionMode && onToggleSelection ? <MessageSelectionControl disabled={selectionDisabled} checked={selected} label={t('chat.selection.selectMessage')} onChange={(checked) => onToggleSelection(item.id, checked)} /> : null}
      <div className="chat-user-turn">
        <MessageBubble
          className={`chat-user-bubble ${hasAttachments ? 'chat-user-bubble--with-attachments' : ''}`}
          header={<UserMessageMetadata message={message} />}
          content={<UserMessageContent message={message} streaming={streaming} />}
          footer={pending ? undefined : (
            <ChatMessageFooter
              actionsDisabled={Boolean(activeTurnId) || selectionMode}
              align="end"
              message={message}
              forkMessageId={presentation === 'messenger' || steered || message.threadMessage ? null : message.id}
              onDelete={steered || !onStartDelete ? undefined : () => onStartDelete(item.id)}
              onExport={onStartExport ? () => onStartExport(item.id) : undefined}
              onEdit={canEdit && onStartEdit ? () => onStartEdit(message) : undefined}
              timePosition={presentation === 'messenger' || steered ? 'none' : 'before-actions'}
            />
          )}
          align="end"
          variant="soft"
        />
        {showExtractedGuidance ? <GuidanceMessageList handledMessageIds={new Set(item.handledSteerMessageIds)} messages={fallbackGuidanceMessages} /> : null}
      </div>
    </article>
  );
});

function AssistantRunItem({
  presentation,
  completedTurn,
  activeAssistantItemId,
  activeTurnId,
  contextCompactionActive,
  selectionMode,
  selectionDisabled = false,
  item,
  onAnswerApproval,
  onFileChangesAction,
  onOpenFileReview,
  onStartDelete,
  onStartExport,
  onToggleSelection,
  onWorkHistoryExpandedChange,
  hookUses,
  pluginUses,
  selected,
  showThinkingInTranscript,
}: {
  presentation: ChatPresentation;
  completedTurn?: RuntimeThreadTurn;
  activeAssistantItemId: string | null;
  activeTurnId: string | null;
  contextCompactionActive: boolean;
  selectionMode: boolean;
  selectionDisabled?: boolean;
  item: Extract<ChatDisplayItem, { type: 'assistant' }>;
  onAnswerApproval: AnswerApprovalHandler;
  onFileChangesAction?: (toolCallIds: string[], action: WorkspaceFileChangeAction) => void | Promise<void | ThreadFileChangesResult>;
  onOpenFileReview?: DesktopReviewOpenHandler;
  onStartDelete?: (itemId: string) => void;
  onStartExport?: (itemId: string) => void;
  onToggleSelection?: (itemId: string, checked: boolean) => void;
  onWorkHistoryExpandedChange: WorkHistoryExpandedChangeHandler;
  hookUses?: RuntimeHookUse[];
  pluginUses: RuntimePluginUse[];
  selected: boolean;
  showThinkingInTranscript: boolean;
}) {
  const { locale, t } = useI18n();
  const messenger = presentation === 'messenger';
  const status = assistantRunStatus(item);
  const belongsToActiveTurn = assistantRunIsActive(item, activeTurnId);
  const active = belongsToActiveTurn && item.id === activeAssistantItemId;
  const streaming = status === 'streaming' || active;
  const details = useContext(ChatTurnDetailsContext);
  const turn = !streaming && completedTurn?.status !== 'in_progress' ? completedTurn : undefined;
  // 重启后恢复的提问仍在等待回答，此时可能已经没有 activeTurnId。
  const showFooter = !belongsToActiveTurn && !item.segments.some((segment) => segment.toolRuns?.some(isPendingRuntimeUserInput));
  const lastSegment = item.segments[item.segments.length - 1];
  const footerMessage = showFooter ? {
    ...(lastSegment ?? item.segments[0]),
    content: messenger ? messengerReplySegments(item).map(messengerReplyContent).join('\n\n') : assistantRunCopyText(item, t, locale),
  } as RuntimeMessage : undefined;
  return (
    <article data-message-id={chatDisplayItemRenderKey(item)} className={['chat-bubble-item', 'chat-bubble-item--assistant', streaming ? 'chat-bubble-item--active' : '', selectionMode ? 'chat-bubble-item--selecting' : '', selected ? 'is-selected' : ''].filter(Boolean).join(' ')}>
      {selectionMode && onToggleSelection ? <MessageSelectionControl disabled={selectionDisabled} checked={selected} label={t('chat.selection.selectReply')} onChange={(checked) => onToggleSelection(item.id, checked)} /> : null}
      <MessageBubble
        className="chat-ai-bubble"
        content={messenger ? <ChatMessengerReply item={item} /> : <>
          <AssistantRunContent active={active} turnActive={belongsToActiveTurn} contextCompactionActive={contextCompactionActive}
            item={item} onAnswerApproval={onAnswerApproval} onFileChangesAction={onFileChangesAction}
            onOpenFileReview={onOpenFileReview} onWorkHistoryExpandedChange={onWorkHistoryExpandedChange}
            hookUses={hookUses} pluginUses={pluginUses} showThinkingInTranscript={showThinkingInTranscript} />
          {details && turn && <details.Summary turnId={turn.id} segments={item.segments} disabled={Boolean(activeTurnId) || selectionMode} />}
        </>}
        footer={footerMessage && <ChatMessageFooter actionsDisabled={Boolean(activeTurnId) || selectionMode}
          turnActions={details && turn && <details.Footer turn={turn} segments={item.segments} />} message={footerMessage}
          forkMessageId={messenger ? null : item.messageIds.at(-1)} onDelete={onStartDelete ? () => onStartDelete(item.id) : undefined}
          onExport={onStartExport ? () => onStartExport(item.id) : undefined} timePosition={messenger ? 'none' : 'after-actions'} />}
        align="start"
        variant="ghost"
      />
    </article>
  );
}

function MessageSelectionControl({ checked, disabled, label, onChange }: { checked: boolean; disabled: boolean; label: string; onChange: (checked: boolean) => void }) {
  return (
    <Checkbox
      aria-label={label}
      checked={checked}
      disabled={disabled}
      className="chat-message-select"
      onChange={onChange}
      onClick={(event) => event.stopPropagation()}
    />
  );
}

function AssistantRunContent({
  active,
  turnActive,
  contextCompactionActive,
  item,
  onAnswerApproval,
  onFileChangesAction,
  onOpenFileReview,
  onWorkHistoryExpandedChange,
  hookUses,
  pluginUses,
  showThinkingInTranscript,
}: {
  active: boolean;
  turnActive: boolean;
  contextCompactionActive: boolean;
  item: Extract<ChatDisplayItem, { type: 'assistant' }>;
  onAnswerApproval: AnswerApprovalHandler;
  onFileChangesAction?: (toolCallIds: string[], action: WorkspaceFileChangeAction) => void | Promise<void | ThreadFileChangesResult>;
  onOpenFileReview?: DesktopReviewOpenHandler;
  onWorkHistoryExpandedChange: WorkHistoryExpandedChangeHandler;
  hookUses?: RuntimeHookUse[];
  pluginUses: RuntimePluginUse[];
  showThinkingInTranscript: boolean;
}) {
  const { locale, t } = useI18n();
  const resolveFeatureToolResult = useRuntimeFeatureToolResultResolver();
  const fileChangeGroups = useChatThreadFileChangeGroups();
  // The transcript is append-only: collapsing a later write into an earlier row
  // would remove or rewrite work that the user has already seen above it.
  const displaySegments = item.displaySegments ?? item.segments;
  const planSegment = useMemo(() => [...displaySegments].reverse().find((segment) => segment.planMode), [displaySegments]);
  const status = assistantRunStatus(item);
  const hasStreamingSegment = displaySegments.some((segment) => segment.status === 'streaming');
  const timelineBlocks = useMemo(
    () => createAssistantRunTimeline(displaySegments, pluginUses, {
      contextCompactionActive,
      contextCompactions: item.contextCompactions ?? [],
      hookUses,
      isTimelineToolResult: (run) => {
        if (isPendingRuntimeUserInput(run) || isUserInputReplyRun(run)) return true;
        return run.status === 'success' && resolveRuntimeFeatureToolResult(resolveFeatureToolResult, run)
          ?.contribution.placement === 'assistant-timeline';
      },
      messageOrderIds: item.messageIds,
      showThinkingInTranscript,
    }),
    [contextCompactionActive, displaySegments, hookUses, item.contextCompactions, item.messageIds, pluginUses, resolveFeatureToolResult, showThinkingInTranscript],
  );
  const toolAttachments = item.toolAttachments ?? [];
  const toolRuns = useMemo(() => displaySegments.flatMap((segment) => segment.toolRuns ?? []), [displaySegments]);
  const hasRenderableContent = timelineBlocks.length > 0 || toolAttachments.length > 0;
  const hasWorkBlock = timelineBlocks.some((block) => block.type === 'work');
  const hasAnchoredTimelineContent = timelineBlocks.some((block) => (
    block.type === 'content' || block.type === 'toolResult'
  ));
  const hasActiveThinking = timelineBlocks.some((block) => (
    block.type === 'work' && block.thinkingSegments.some((segment) => segment.active)
  ));
  const hasFinalAnswerContent = timelineBlocks.some((block) => (
    block.type === 'content' && block.finalAnswer && block.content.trim()
  ));
  const hasHiddenOnlyFinalAnswer = !hasFinalAnswerContent && displaySegments.some((segment) => (
    segment.phase === 'final_answer'
    && segment.status !== 'streaming'
    && Boolean(segment.content.trim())
    && !visibleMarkdownContent(segment.content).trim()
  ));
  // 同一轮可能分成多个回复。只有最后一段显示实时等待状态，所有段的工作记录都要等整轮结束。
  const workHistoryState = workHistoryDisplayState({ hasFinalAnswerContent, runActive: turnActive });
  const showActiveWorkPlaceholder = active
    && status !== 'error'
    && !hasWorkBlock
    && !hasAnchoredTimelineContent;
  const showWaiting = !showActiveWorkPlaceholder && !hasActiveThinking && shouldShowAssistantWaiting({
    active,
    hasRenderableContent,
    status,
    toolRuns,
  });
  const guidanceMessageIds = useMemo(() => new Set(item.handledSteerMessageIds), [item.handledSteerMessageIds]);
  const assistantGuidanceMessages = item.steerMessages;
  const timelinePlan = useMemo(
    () =>
      createAssistantGuidanceTimelinePlan({
        blocks: timelineBlocks,
        guidanceMessages: assistantGuidanceMessages,
        messageOrderIds: item.messageIds,
        showThinkingInTranscript,
        turnActive: active,
      }),
    [active, assistantGuidanceMessages, item.messageIds, showThinkingInTranscript, timelineBlocks],
  );
  const guidanceBeforeFirstBlock = timelinePlan.placeholderGuidance;
  const leadingGuidance = guidanceBeforeFirstBlock.length ? <GuidanceMessageList handledMessageIds={guidanceMessageIds} markerMode="handled" messages={guidanceBeforeFirstBlock} /> : null;
  const fileChanges = useMemo(() => {
    if (active || !hasFinalAnswerContent) return null;
    // Operation scope follows the full turn, independently of the timeline window.
    const runs = fileChangeRunsForMessages(item.segments, fileChangeGroups);
    const summary = fileChangeSummaryFromRuns(runs);
    return summary ? { summary, toolCallIds: fileChangeToolCallIds(runs) } : null;
  }, [active, fileChangeGroups, hasFinalAnswerContent, item.segments]);
  const memoryCitations = useMemo(() => memoryCitationEntriesFromMessages(displaySegments), [displaySegments]);
  const goalExitSummary = item.goalExit ? formatGoalExitSummary(item.goalExit, t, locale) : null;
  const reviewExit = item.reviewExit;
  if (!hasRenderableContent && (hasStreamingSegment || active)) {
    return active ? (
      <div className="chat-assistant-run">
        <ActiveWorkPlaceholder segments={displaySegments}>{leadingGuidance}</ActiveWorkPlaceholder>
      </div>
    ) : (
      <AssistantLoadingIndicator label={t('chat.assistant.thinking')} />
    );
  }
  if (planSegment) {
    const activityItems = timelineBlocks.flatMap((block) => block.type === 'work'
      ? block.items.filter((entry) => entry.type === 'pluginUses' || entry.type === 'hookRuns')
      : []);
    return (
      <div className="chat-assistant-run">
        {activityItems.length ? <ChatWorkHistoryTimeline
          active={workHistoryState.active}
          defaultExpanded={workHistoryState.expanded}
          itemId={chatDisplayItemRenderKey(item)}
          onExpandedChange={onWorkHistoryExpandedChange}
          sections={[{
            type: 'work', id: `${planSegment.id}:activity`, hasDetails: true,
            hasFollowingContent: false, segments: displaySegments,
            children: activityItems.flatMap((entry) => assistantWorkItemNodes(entry, onAnswerApproval)),
          }]}
        /> : null}
        <PlanCard message={planSegment} />
      </div>
    );
  }
  return (
    <div className="chat-assistant-run">
      {showActiveWorkPlaceholder ? (
        <ActiveWorkPlaceholder segments={displaySegments}>
          {leadingGuidance}
        </ActiveWorkPlaceholder>
      ) : leadingGuidance}
      {renderAssistantTimelinePlan({
        active,
        handledGuidanceMessageIds: guidanceMessageIds,
        itemId: chatDisplayItemRenderKey(item),
        onAnswerApproval,
        onWorkHistoryExpandedChange,
        plan: timelinePlan,
        showWaiting,
        isPersistentToolResult: (run) =>
          resolveRuntimeFeatureToolResult(
            resolveFeatureToolResult,
            run,
          )?.contribution.workHistoryPresentation === 'persistent',
        workHistoryState,
        t,
        hideFinalContent: Boolean(reviewExit),
      })}
      {!active && hasHiddenOnlyFinalAnswer && !reviewExit && !goalExitSummary ? (
        <ChatErrorMessage message={t('chat.assistant.noVisibleFinalAnswer')} />
      ) : null}
      {toolAttachments.length ? (
        <div className="chat-assistant-run__segment chat-assistant-run__attachments">
          <ChatMessageAttachments attachments={toolAttachments} variant="assistant" />
        </div>
      ) : null}
      {fileChanges ? (
        <div className="chat-assistant-run__segment">
          <FileChangesSummaryCard
            key={fileChanges.toolCallIds.join('\0')}
            summary={fileChanges.summary}
            toolCallIds={fileChanges.toolCallIds}
            onApplyChanges={onFileChangesAction ? (action) => onFileChangesAction(fileChanges.toolCallIds, action) : undefined}
            onOpenReview={onOpenFileReview}
          />
        </div>
      ) : null}
      {!active && memoryCitations.length ? <MemoryCitationCard itemId={item.id} entries={memoryCitations} /> : null}
      {!active && reviewExit ? (
        <div className="chat-assistant-run__segment">
          <ChatReviewSummaryCard notice={reviewExit} onOpenFile={onOpenFileReview} />
        </div>
      ) : null}
      {!active && goalExitSummary ? <div className="chat-assistant-run__segment">{goalExitSummary}</div> : null}
      {!active ? <RuntimeAssistantTailToolResults runs={toolRuns} /> : null}
    </div>
  );
}

function MemoryCitationCard({ itemId, entries }: { itemId: string; entries: NonNullable<RuntimeMessage['memoryCitation']>['entries'] }) {
  const { t } = useI18n();

  const details = useChatDetails(`citations:${itemId}`);
  return (
    <details className="chat-memory-citations" {...details}>
      <summary>
        <BookOpen size={13} />
        <span>{t('chat.memory.used', { count: entries.length })}</span>
      </summary>
      <div className="chat-memory-citations__list">
        {entries.map((entry) => (
          <div key={`${entry.path}:${entry.lineStart}:${entry.lineEnd}`}>
            <code>
              {entry.path}:{entry.lineStart}
              {entry.lineEnd !== entry.lineStart ? `-${entry.lineEnd}` : ''}
            </code>
            <span>{entry.note}</span>
          </div>
        ))}
      </div>
    </details>
  );
}

function PlanCard({ message }: { message: RuntimeMessage }) {
  const { t } = useI18n();
  const planMode = message.planMode;
  if (!planMode) return null;
  const status = planMode.status;
  const streaming = message.status === 'streaming';
  const awaiting = status === 'awaiting_confirmation';
  const statusLabel = awaiting
    ? t('chat.plan.awaiting')
    : status === 'accepted'
      ? t('chat.plan.accepted')
      : t('chat.plan.dismissed');
  const body = message.content.trim()
    ? <MarkdownRenderer sourceMessage={message} content={message.content} streaming={streaming} />
    : streaming
      ? <AssistantLoadingIndicator label={t('chat.plan.drafting')} />
      : null;
  return (
    <section className={`chat-plan-card chat-plan-card--${status}${streaming ? ' is-streaming' : ''}`}>
      <header className="chat-plan-card__header">
        <span className="chat-plan-card__title">{t('chat.plan.title')}</span>
        <span className={`chat-plan-card__status chat-plan-card__status--${status}`}>{statusLabel}</span>
      </header>
      <div className="chat-plan-card__body">{body}</div>
    </section>
  );
}

function GuidanceMessageList({ handledMessageIds, markerMode = 'none', messages }: { handledMessageIds: Set<string>; markerMode?: 'none' | 'handled' | 'always'; messages: RuntimeMessage[] }) {
  if (!messages.length) return null;
  const showMarker = markerMode === 'always' || (markerMode === 'handled' && messages.some((message) => handledMessageIds.has(message.id)));
  return (
    <div className="chat-guidance-list">
      {messages.map((message) => (
        <GuidanceMessage key={message.id} message={message} />
      ))}
      {showMarker ? <GuidanceProcessedMarker /> : null}
    </div>
  );
}

function GuidanceMessage({ message }: { message: RuntimeMessage }) {
  return (
    <MessageBubble
      className="chat-guidance-message"
      header={<UserMessageMetadata message={message} />}
      content={<UserMessageContent message={message} streaming={false} />}
      footer={<ChatMessageFooter align="end" message={message} forkMessageId={null} timePosition="none" />}
      align="end"
      variant="soft"
    />
  );
}

function GuidanceProcessedMarker() {
  const { t } = useI18n();

  return (
    <div className="chat-guidance-marker" aria-label={t('chat.guidance.processed')}>
      {t('chat.guidance.processed')}
    </div>
  );
}

function renderAssistantTimelinePlan({
  active,
  handledGuidanceMessageIds,
  itemId,
  onAnswerApproval,
  onWorkHistoryExpandedChange,
  plan,
  showWaiting,
  isPersistentToolResult,
  t,
  workHistoryState,
  hideFinalContent = false,
}: {
  active: boolean;
  handledGuidanceMessageIds: Set<string>;
  itemId: string;
  onAnswerApproval: AnswerApprovalHandler;
  onWorkHistoryExpandedChange: WorkHistoryExpandedChangeHandler;
  plan: AssistantGuidanceTimelinePlan;
  showWaiting: boolean;
  isPersistentToolResult: (run: RuntimeToolRun) => boolean;
  t: Translate;
  workHistoryState: WorkHistoryDisplayState;
  hideFinalContent?: boolean;
}): ReactNode {
  const sections: WorkHistoryTimelineSection[] = [];

  plan.nodes.forEach((node) => {
    if (node.type === 'workHistory') {
      const section = assistantWorkHistorySection({
        handledGuidanceMessageIds,
        itemId,
        onAnswerApproval,
        plan: node,
        isPersistentToolResult,
      });
      if (section) sections.push(section);
      return;
    }

    const nodes: ReactNode[] = [];
    if (!(hideFinalContent && node.block.type === 'content' && node.block.finalAnswer)) {
      const content = assistantTimelineNode(node.block, active, onAnswerApproval, t);
      if (content) nodes.push(content);
    }
    if (node.guidanceAfter.length) {
      nodes.push(<GuidanceMessageList handledMessageIds={handledGuidanceMessageIds} key={`${node.block.id}:guidance`} markerMode="handled" messages={node.guidanceAfter} />);
    }
    if (nodes.length) sections.push({ type: 'content', id: node.block.id, children: nodes });
  });

  const thinking = plan.currentThinking;
  const activity = thinking
    ? <ChatThinkingDisclosure key={thinking.id} active content={thinking.content} scrollStateKey={thinking.id} />
    : showWaiting ? <AssistantLoadingIndicator label={t('chat.assistant.processing')} showLabel={false} /> : null;
  return (
    <ChatWorkHistoryTimeline
      active={workHistoryState.active}
      activity={active ? activity : undefined}
      defaultExpanded={workHistoryState.expanded}
      itemId={itemId}
      onExpandedChange={onWorkHistoryExpandedChange}
      sections={sections}
    />
  );
}

function assistantWorkHistorySection({
  handledGuidanceMessageIds,
  itemId,
  onAnswerApproval,
  plan,
  isPersistentToolResult,
}: {
  handledGuidanceMessageIds: Set<string>;
  itemId: string;
  onAnswerApproval: AnswerApprovalHandler;
  plan: Extract<AssistantGuidanceTimelinePlan['nodes'][number], { type: 'workHistory' }>;
  isPersistentToolResult: (run: RuntimeToolRun) => boolean;
}): Extract<WorkHistoryTimelineSection, { type: 'work' }> | null {
  const surfaces = splitWorkHistorySurfaces(plan.entries, isPersistentToolResult);
  const workNodes: ReactNode[] = [];
  const persistentNodes: ReactNode[] = [];
  let persistentWorkGroup: Array<{ id: string; node: ReactNode }> = [];
  let hasCollapsibleDetails = false;
  const flushPersistentWorkGroup = () => {
    const first = persistentWorkGroup[0];
    if (!first) return;
    workNodes.push(
      <div className="chat-persistent-tool-result-grid" key={`persistent-tool-result-grid:${first.id}`}>
        {persistentWorkGroup.map(({ node }) => node)}
      </div>,
    );
    persistentWorkGroup = [];
  };
  for (const surface of surfaces) {
    if (surface.type === 'persistentToolResult') {
      const card = (
        <RuntimeToolRuns
          key={`persistent-tool-result:${surface.run.id}`}
          onAnswerApproval={onAnswerApproval}
          runs={[surface.run]}
        />
      );
      persistentWorkGroup.push({ id: surface.run.id, node: card });
      persistentNodes.push(card);
      continue;
    }
    flushPersistentWorkGroup();
    const surfaceNodes = assistantWorkEntriesNodes(
      surface.entries,
      onAnswerApproval,
      handledGuidanceMessageIds,
    );
    if (surfaceNodes.length) {
      hasCollapsibleDetails = true;
      workNodes.push(...surfaceNodes);
    }
  }
  flushPersistentWorkGroup();
  if (!workNodes.length && !plan.active) return null;
  return {
    type: 'work',
    id: plan.blocks[0]?.id ?? itemId,
    segments: plan.blocks.flatMap((block) => block.segments),
    dispatchApprovals: plan.entries.flatMap((entry) => entry.type === 'workItem' && entry.item.type === 'dispatchApproval' ? [entry.item.toolRuns[0]] : []),
    hasFollowingContent: plan.hasFollowingContent,
    hasDetails: hasCollapsibleDetails,
    children: workNodes,
    persistentChildren: persistentNodes.length ? (
      <div className="chat-persistent-tool-result-grid">{persistentNodes}</div>
    ) : undefined,
  };
}

type AssistantWorkHistorySurface =
  | { type: 'work'; entries: AssistantWorkHistoryPlanEntry[] }
  | { type: 'persistentToolResult'; run: RuntimeToolRun };

/** 将 Feature 声明的持久结果提升到顶层，同时按事件原顺序切开前后的可折叠工作段。 */
function splitWorkHistorySurfaces(
  entries: AssistantWorkHistoryPlanEntry[],
  isPersistentToolResult: (run: RuntimeToolRun) => boolean,
): AssistantWorkHistorySurface[] {
  const surfaces: AssistantWorkHistorySurface[] = [];
  let workEntries: AssistantWorkHistoryPlanEntry[] = [];
  const flushWork = () => {
    if (!workEntries.length) return;
    surfaces.push({ type: 'work', entries: workEntries });
    workEntries = [];
  };
  for (const entry of entries) {
    if (entry.type !== 'workItem' || entry.item.type !== 'toolRuns') {
      workEntries.push(entry);
      continue;
    }
    const toolItem = entry.item;
    let runChunk: RuntimeToolRun[] = [];
    const flushRunChunk = () => {
      if (!runChunk.length) return;
      const firstRun = runChunk[0];
      if (!firstRun) return;
      workEntries.push({
        ...entry,
        item: {
          ...toolItem,
          // A persistent Feature result can split one tool item into sibling disclosures.
          // Anchor each chunk to its first append-only run so keys stay unique and stable.
          id: `${toolItem.id}:chunk:${firstRun.id}`,
          toolRuns: runChunk,
        },
      });
      runChunk = [];
    };
    for (const run of toolItem.toolRuns) {
      if (isPersistentToolResult(run)) {
        if (!isDisplayableRuntimeToolRun(run)) continue;
        flushRunChunk();
        flushWork();
        surfaces.push({ type: 'persistentToolResult', run });
      } else {
        runChunk.push(run);
      }
    }
    flushRunChunk();
  }
  flushWork();
  return surfaces;
}

function assistantTimelineNode(
  block: Exclude<AssistantRunTimelineBlock, { type: 'work' }>,
  runActive: boolean,
  onAnswerApproval: AnswerApprovalHandler,
  t: Translate,
): ReactNode {
  if (block.type === 'content') {
    return (
      <div className="chat-assistant-run__segment" key={block.id} data-segment-id={block.segment.id}>
        <MarkdownRenderer
          sourceMessage={block.segment}
          content={block.content}
          legacyThinkingTags={block.segment.streamParts === undefined}
          streaming={block.segment.status === 'streaming'}
        />
      </div>
    );
  }
  if (block.type === 'toolResult') {
    if (isUserInputReplyRun(block.run)) return <ChatUserInputReply key={block.id} run={block.run} />;
    return (
      <div className="chat-assistant-run__segment chat-assistant-run__tool-result" key={block.id}>
        <RuntimeToolRuns onAnswerApproval={onAnswerApproval} runs={[block.run]} />
      </div>
    );
  }
  if (block.type === 'loading') {
    if (runActive) return null;
    return (
      <div className="chat-assistant-run__segment" key={block.id}>
        <AssistantLoadingIndicator label={t('chat.assistant.processing')} />
      </div>
    );
  }
  if (block.type === 'error') {
    return (
      <div className="chat-assistant-run__segment" key={block.id}>
        <ChatErrorMessage message={block.segment.error ?? t('common.unknownError')} />
      </div>
    );
  }
}

function assistantWorkEntriesNodes(
  entries: AssistantWorkHistoryPlanEntry[],
  onAnswerApproval: AnswerApprovalHandler,
  handledGuidanceMessageIds: Set<string>,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (!entry) continue;
    if (entry.type === 'guidance') {
      nodes.push(<GuidanceMessageList handledMessageIds={handledGuidanceMessageIds} key={entry.id} markerMode="handled" messages={entry.messages} />);
      continue;
    }
    const nestedThinkingNodes: ReactNode[] = [];
    if (entry.item.type === 'toolRuns' && entry.item.toolRuns.some(isDisplayableRuntimeToolRun)) {
      let followingIndex = index + 1;
      while (true) {
        const thinkingEntry = entries[followingIndex];
        if (
          thinkingEntry?.type !== 'workItem'
          || thinkingEntry.item.type !== 'thinking'
          || thinkingEntry.item.segment.active
        ) break;
        nestedThinkingNodes.push(...assistantWorkItemNodes(thinkingEntry.item, onAnswerApproval));
        followingIndex += 1;
      }
      // 活动思考保持在外层提供实时反馈；完成后才归入对应工具批次的折叠明细。
      if (nestedThinkingNodes.length) index = followingIndex - 1;
    }
    nodes.push(...assistantWorkItemNodes(
      entry.item,
      onAnswerApproval,
      nestedThinkingNodes.length ? nestedThinkingNodes : undefined,
    ));
  }
  return nodes;
}

function assistantWorkItemNodes(
  item: Extract<AssistantRunTimelineBlock, { type: 'work' }>['items'][number],
  onAnswerApproval: AnswerApprovalHandler,
  nestedDetails?: ReactNode,
): ReactNode[] {
  if (item.type === 'dispatchApproval') {
    return [<RuntimeToolRuns key={item.id} runs={item.toolRuns} dispatchApproval={item.toolRuns[0]} onAnswerApproval={onAnswerApproval} />];
  }
  if (item.type === 'content') {
    return [
      <MarkdownRenderer
        sourceMessage={item.segment.segment}
        key={item.segment.id}
        content={item.segment.content}
        legacyThinkingTags={item.segment.segment.streamParts === undefined}
        streaming={item.segment.segment.status === 'streaming'}
      />,
    ];
  }
  if (item.type === 'pluginUses') {
    return [<RuntimePluginUses key={item.id} plugins={item.plugins} />];
  }
  if (item.type === 'hookRuns') {
    return [<RuntimeHookRuns key={item.id} runs={item.runs} />];
  }
  if (item.type === 'thinking') {
    return item.segment.content.trim()
      ? [
          <ChatThinkingDisclosure
            key={item.segment.id}
            active={item.segment.active}
            content={item.segment.content}
            scrollStateKey={item.segment.id}
          />,
        ]
      : [];
  }
  if (item.type === 'contextCompaction') {
    return [<ContextCompactionStatus active={item.active} key={item.id} message={item.message} />];
  }
  const visibleToolRuns = item.toolRuns.filter(isDisplayableRuntimeToolRun);
  // 流式传输期间，连续工具片段会合并到此项目中，但首个片段保持稳定，
  // 从而保留非受控的 <details> DOM 节点。
  // 摘要模式只跟随工具自身的生命周期；完成项不应因外层工作区仍活跃
  // 或后续正文出现而改写。
  return visibleToolRuns.length ? [
    <RuntimeToolRuns
      key={item.id}
      runs={visibleToolRuns}
      summaryMode={visibleToolRuns.some(isActiveRuntimeToolRun) ? 'latest' : 'aggregate'}
      onAnswerApproval={onAnswerApproval}
    >
      {nestedDetails}
    </RuntimeToolRuns>,
  ] : [];
}
