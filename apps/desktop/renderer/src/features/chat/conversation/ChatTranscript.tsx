import { ToastNotice, Button } from '@setsuna-desktop/renderer-ui';
import type { ChatTurnNavigationRequest } from '@setsuna-desktop/renderer-contracts/chat';
import type {
  DesktopConversationExportFormat,
  MessagePatch,
  RuntimeMessage,
  WorkspaceFileChangeAction,
  ThreadFileChangesResult,
  RuntimePluginSummary,
  RuntimeSkillSummary,
  RuntimeThread,
} from '@setsuna-desktop/contracts';
import { ArrowDown } from 'lucide-react';
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { ChatFindRequest } from '../../../app/types.js';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import type { DesktopReviewOpenHandler } from '../../workspace/model.js';
import {
  reconcileRuntimePluginUsesByTurn,
  runtimePluginUsesByTurn,
  type RuntimePluginUse,
} from '../plugin-usage/runtimePluginUsage.js';
import type { UserMessageEditorStateProps } from './messages/UserMessageEditor.js';
import { UserMessageDisclosureContext } from './messages/useUserMessageDisclosure.js';
import { useChatMessageOperations } from '../hooks/useChatMessageOperations.js';
import { useThreadMessageHistory } from '../hooks/useThreadMessageHistory.js';
import { MarkdownViewportProvider } from '../markdown/MarkdownViewportProvider.js';
import { SkillReferenceCatalogProvider } from '../skills/SkillReference.js';
import { PluginReferenceCatalogProvider } from '../references/PluginReference.js';
import {
  MessageItem,
} from './ChatMessageItem.js';
import { ChatSelectionBar } from './ChatSelectionBar.js';
import { AssistantLoadingIndicator } from './ChatWorkHistory.js';
import { ChatTurnStartWork } from './activity/ChatTurnStartWork.js';
import { runtimeHookUsesByTurn, type RuntimeHookUse } from './activity/runtimeHookUsage.js';
import { usePinnedChatScroll } from './ChatWorkspaceScroll.js';
import { chatMessageAnchorTop, chatViewportTopInset, readHistoryScrollAnchor, restoredHistoryScrollTop, type HistoryScrollAnchor } from './chatHistoryScrollAnchor.js';
import { chatReadingPosition, useChatReadingPosition, type ChatReadingPosition, type ChatReadingPositionScope } from './useChatReadingPosition.js';
import { ChatMessageRail } from './navigation/ChatMessageRail.js';
import { useVirtualChatRows } from './navigation/useVirtualChatRows.js';
import { chatTurnNavigationTarget, useChatTurnNavigation } from './navigation/useChatTurnNavigation.js';
import { useChatFindRows } from './search/useChatFindRows.js';
import { ChatFindBar } from './search/ChatFindBar.js';
import { createChatMessageNavigation } from './navigation/chatMessageNavigation.js';
import { ContextCompactionStatus } from './ContextCompactionStatus.js';
import { StreamingScrollPinProvider } from './StreamingScrollPinProvider.js';
import { ChatThreadProvider, ChatTurnDetailsContext } from './ChatThreadProvider.js';
import type { AnswerApprovalHandler, ChatPresentation, WorkHistoryExpandedChangeHandler } from './chat-workspace-types.js';
import { ChatMessageTimestamp } from './messenger/ChatMessageTimestamp.js';
import { messengerDisplayItems, messengerItemTimestamp } from './messenger/chatMessengerMessages.js';
import {
  activeAssistantRunItemId,
  chatDisplayItemRenderKey,
  createChatDisplayItems,
  createChatRenderWindow,
  createChatScrollSignal,
  reconcileChatDisplayItems,
  type ChatDisplayItem,
} from './chatMessageDisplay.js';
import { hasExpandedWorkHistoryPanel } from './chatWorkHistoryState.js';

export type ChatTranscriptMessageHistory = ReturnType<typeof useThreadMessageHistory>;

const emptyRuntimePluginUses: RuntimePluginUse[] = [];
const emptyRuntimeHookUses: RuntimeHookUse[] = [];
const emptyPendingMessages: RuntimeMessage[] = [];
const earlierHistoryThresholdPx = 120;

// A new delta changes the selection groups and workspace callbacks. Keep memoized
// rows subscribed to the latest committed actions without re-rendering the history.
function useMessageAction<Args extends unknown[], Result>(action: ((...args: Args) => Result) | undefined) {
  const latest = useRef(action);
  useLayoutEffect(() => { latest.current = action; }, [action]);
  return useCallback((...args: Args) => latest.current?.(...args), []);
}

type ChatTranscriptMutationProps =
  | {
      readOnly: true;
      onDeleteMessages?: never;
      onSelectionModeChange?: never;
      onExportMessages?: never;
      onEditUserMessage?: never;
      renderMessageEditor?: never;
    }
  | {
      readOnly?: false;
      onDeleteMessages: (messageIds: string[]) => void | Promise<void>;
      onSelectionModeChange?: (active: boolean) => void;
      onExportMessages?: (messageIds: string[], format: DesktopConversationExportFormat) => Promise<{ cancelled?: boolean }>;
      onEditUserMessage: (messageId: string, input: MessagePatch) => void | Promise<void>;
      renderMessageEditor: (props: UserMessageEditorStateProps) => ReactNode;
    };

type ChatTranscriptProps = ChatTranscriptMutationProps & {
  presentation?: ChatPresentation;
  readingPositionScope?: ChatReadingPositionScope;
  turnNavigationRequest?: ChatTurnNavigationRequest;
  findRequest?: ChatFindRequest;
  onFindRequestConsumed?(requestId: number): void;
  activeTurnId: string | null;
  contextCompactionRunning: boolean;
  contentRef: React.MutableRefObject<HTMLDivElement | null>;
  onContentNodeChange?: (node: HTMLDivElement | null) => void;
  currentThread: RuntimeThread | null;
  messageHistory: ChatTranscriptMessageHistory;
  messages: RuntimeMessage[];
  pendingMessages?: RuntimeMessage[];
  onAnswerApproval: AnswerApprovalHandler;
  onFileChangesAction?: (toolCallIds: string[], action: WorkspaceFileChangeAction) => void | Promise<void | ThreadFileChangesResult>;
  onOpenFileReview?: DesktopReviewOpenHandler;
  plugins: RuntimePluginSummary[];
  scrollToBottomRef?: React.MutableRefObject<(() => void) | null>;
  showEmptyStarter?: boolean;
  showThinkingInTranscript: boolean;
  skills: RuntimeSkillSummary[];
  starterContent?: ReactNode;
};

/**
 * 只读 + 主对话共用的消息流渲染：展示项、分页历史、滚动锚定、工具运行、
 * 审批按钮与删除/编辑交互。Subagent 面板通过 readOnly 关闭删除/编辑入口。
 *
 * 组件不拥有数据 hook；messages 与 messageHistory 由父级提供，滚动锚定所需的
 * contentRef 由父级注入；节点挂载/替换通过回调通知外层环境面板重绑尺寸监听。
 */
export function ChatTranscript({
  presentation = 'workspace',
  readingPositionScope,
  turnNavigationRequest,
  findRequest,
  onFindRequestConsumed,
  activeTurnId,
  contextCompactionRunning: compactionRunning,
  contentRef,
  onContentNodeChange,
  currentThread,
  messageHistory,
  messages,
  pendingMessages = emptyPendingMessages,
  onAnswerApproval,
  onDeleteMessages,
  onExportMessages,
  onSelectionModeChange,
  onFileChangesAction,
  onEditUserMessage,
  onOpenFileReview,
  plugins,
  readOnly = false,
  renderMessageEditor,
  showEmptyStarter = false,
  showThinkingInTranscript,
  skills,
  starterContent,
  scrollToBottomRef,
}: ChatTranscriptProps) {
  const { t } = useI18n();
  const threadId = currentThread?.id ?? null;
  const messenger = presentation === 'messenger';
  const details = useContext(ChatTurnDetailsContext);
  const turnsById = useMemo(() => details && !messenger
    ? new Map(currentThread?.turns?.map((turn) => [turn.id, turn])) : undefined, [details, currentThread?.turns, messenger]);
  const contextCompactionRunning = !messenger && compactionRunning;
  const attachContent = useCallback((node: HTMLDivElement | null) => {
    contentRef.current = node;
    onContentNodeChange?.(node);
  }, [contentRef, onContentNodeChange]);
  const historyThread = useMemo(
    () => currentThread ? { ...currentThread, messages } : null,
    [currentThread, messages],
  );
  const displayItemsRef = useRef<{ items: ReturnType<typeof createChatDisplayItems>; threadId: string | null }>({
    items: [],
    threadId: null,
  });
  const pendingMessageIds = useMemo(() => new Set(pendingMessages.map((message) => message.id)), [pendingMessages]);
  const displayItems = useMemo(() => {
    const threadId = currentThread?.id ?? null;
    const transcriptItems = createChatDisplayItems(pendingMessages.length ? [...messages, ...pendingMessages] : messages);
    const next = messenger ? messengerDisplayItems(transcriptItems) : transcriptItems;
    const items = displayItemsRef.current.threadId === threadId
      ? reconcileChatDisplayItems(displayItemsRef.current.items, next)
      : next;
    displayItemsRef.current = { items, threadId };
    return items;
  }, [currentThread?.id, messages, messenger, pendingMessages]);
  // Pending submissions cannot participate in operations against persisted message IDs.
  const mutableDisplayItems = useMemo(() => displayItems.filter((item) => !pendingMessageIds.has(item.id)), [displayItems, pendingMessageIds]);
  const historyScrollAnchorRef = useRef<HistoryScrollAnchor | null>(null);
  const historyLoadingRowRef = useRef<HTMLDivElement | null>(null);
  const pendingReadingPositionRef = useRef<ChatReadingPosition>();
  const cancelPendingNavigation = useMessageAction(() => {
    pendingReadingPositionRef.current = undefined;
    virtual.cancelScroll();
  });
  useLayoutEffect(() => { historyScrollAnchorRef.current = null; }, [currentThread?.id]);
  const pluginUsesByTurnIdRef = useRef<ReturnType<typeof runtimePluginUsesByTurn>>(new Map());
  const pluginUsesByTurnId = useMemo(
    () => {
      const next = messenger ? new Map() : runtimePluginUsesByTurn(historyThread, skills, plugins);
      const reconciled = reconcileRuntimePluginUsesByTurn(pluginUsesByTurnIdRef.current, next);
      pluginUsesByTurnIdRef.current = reconciled;
      return reconciled;
    },
    [historyThread, messenger, plugins, skills],
  );
  const hookUsesByTurnIdRef = useRef(new Map<string, RuntimeHookUse[]>());
  const hookUsesByTurnId = useMemo(() => {
    const next = messenger ? new Map<string, RuntimeHookUse[]>() : runtimeHookUsesByTurn(historyThread, hookUsesByTurnIdRef.current);
    hookUsesByTurnIdRef.current = next;
    return next;
  }, [historyThread, messenger]);
  const {
    actionError,
    cancelEditingMessage,
    editingMessageId,
    editingSubmitting,
    selection,
    startDeleteSelection,
    startExportSelection,
    startEditingMessage,
    submitEditingMessage,
  } = useChatMessageOperations({
    activeTurnId,
    composerKey: readOnly ? `subagent-readonly:${currentThread?.id ?? 'none'}` : 'chat-transcript',
    currentThreadId: currentThread?.id,
    displayItems: mutableDisplayItems,
    onDeleteMessages,
    onExportMessages,
    onEditUserMessage,
    readOnly,
  });
  const selectingMessages = selection.mode !== null;
  const [fullHistoryThreadId, setFullHistoryThreadId] = useState<string | null>(null);
  const showFullHistory = fullHistoryThreadId !== null && fullHistoryThreadId === threadId;
  const revealFullHistory = useCallback(() => setFullHistoryThreadId(threadId), [threadId]);
  const [scrollLoadBoundary, setScrollLoadBoundary] = useState<{
    threadId: string;
    beforeMessageId?: string;
  } | null>(null);
  const [findSession, setFindSession] = useState<ChatFindRequest>();
  const findOpen = findSession?.threadId === threadId;
  const focusRequest = findRequest?.threadId === threadId && (!findRequest.match || findRequest === findSession)
    ? findRequest.requestId : 0;
  const closeFind = useCallback(() => setFindSession(undefined), []);
  useLayoutEffect(() => { setFindSession(undefined); }, [threadId]);
  useLayoutEffect(() => {
    if (findRequest?.threadId !== threadId) return;
    // Refocusing keeps the local query. A global result starts a fresh search even for the same word.
    setFindSession((current) => !findRequest.match && current?.threadId === threadId ? current : findRequest);
  }, [threadId, findRequest]);
  const [expandedWorkHistoryItemIds, setExpandedWorkHistoryItemIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    setFullHistoryThreadId((current) => current === threadId ? current : null);
    setScrollLoadBoundary(null);
    setExpandedWorkHistoryItemIds(new Set());
  }, [threadId]);
  useEffect(() => {
    onSelectionModeChange?.(readOnly ? false : selectingMessages);
    // A new empty chat can unmount this transcript while selection is still active.
    return () => onSelectionModeChange?.(false);
  }, [selectingMessages, onSelectionModeChange, readOnly]);
  const assistantItemIdByTurnIdRef = useRef(new Map<string, string>());
  const assistantItemIdByTurnId = useMemo(() => {
    const itemIdByTurnId = new Map<string, string>();
    for (const item of displayItems) {
      if (item.type !== 'assistant') continue;
      for (const segment of item.segments) {
        if (segment.turnId) itemIdByTurnId.set(segment.turnId, chatDisplayItemRenderKey(item));
      }
    }
    if (sameStringMap(assistantItemIdByTurnIdRef.current, itemIdByTurnId)) {
      return assistantItemIdByTurnIdRef.current;
    }
    assistantItemIdByTurnIdRef.current = itemIdByTurnId;
    return itemIdByTurnId;
  }, [displayItems]);
  const handleWorkHistoryExpandedChange = useCallback<WorkHistoryExpandedChangeHandler>((itemId, expanded) => {
    setExpandedWorkHistoryItemIds((current) => {
      const alreadyExpanded = current.has(itemId);
      if (alreadyExpanded === expanded) return current;
      const next = new Set(current);
      if (expanded) next.add(itemId);
      else next.delete(itemId);
      return next;
    });
  }, []);
  const answerApproval = useMessageAction(onAnswerApproval);
  const applyFileChanges = useMessageAction(onFileChangesAction);
  const openFileReview = useMessageAction(onOpenFileReview);
  const startDelete = useMessageAction(startDeleteSelection);
  const startExport = useMessageAction(startExportSelection);
  const toggleSelection = useMessageAction(selection.toggle);
  const messageMutationHandlers = readOnly
    ? {}
    : {
        onStartEdit: startEditingMessage,
        onStartDelete: startDelete,
        onStartExport: onExportMessages ? startExport : undefined,
        onToggleSelection: toggleSelection,
      };
  const navigatingToTurn = Boolean(turnNavigationRequest && turnNavigationRequest.threadId === currentThread?.id);
  const windowingEnabled = !selectingMessages && !showFullHistory && !findOpen && !navigatingToTurn;
  const renderWindow = useMemo(() => createChatRenderWindow(displayItems, {
    activeTurnId, enabled: windowingEnabled,
  }), [activeTurnId, displayItems, windowingEnabled]);
  const renderedDisplayItems = renderWindow.items;
  const firstRenderedItem = renderedDisplayItems[0];
  const firstRenderedMessageId = firstRenderedItem && ('messageIds' in firstRenderedItem
    ? firstRenderedItem.messageIds[0]
    : firstRenderedItem.message.id);
  const navigationItems = useMemo(() => createChatMessageNavigation(renderedDisplayItems), [renderedDisplayItems]);
  const activeAssistantItemId = useMemo(() => activeAssistantRunItemId(renderedDisplayItems, activeTurnId), [activeTurnId, renderedDisplayItems]);
  const activeAssistantVisible = Boolean(activeAssistantItemId);
  const activeUserVisible = useMemo(() => Boolean(activeTurnId && renderedDisplayItems.some((item) => item.type === 'user' && item.message.turnId === activeTurnId)), [activeTurnId, renderedDisplayItems]);
  // 续写可能没有本轮用户气泡。压缩期间只隐藏等待点，保留已出现的 Hook 和插件记录。
  const showActiveTurnPlaceholder = Boolean(!messenger && activeTurnId && !activeAssistantVisible);
  const activePlaceholderUserItemId = useMemo(() => {
    if (!showActiveTurnPlaceholder || !activeTurnId) return null;
    return [...renderedDisplayItems].reverse().find((item) => item.type === 'user' && item.message.turnId === activeTurnId)?.id ?? null;
  }, [activeTurnId, renderedDisplayItems, showActiveTurnPlaceholder]);
  const pluginUseScrollSignal = useMemo(
    () => [...pluginUsesByTurnId].map(([turnId, uses]) => `${turnId}:${uses.map((use) => use.id).join(',')}`).join('|'),
    [pluginUsesByTurnId],
  );
  const scrollSignal = useMemo(
    () => `${createChatScrollSignal(renderWindow, { activeTurnId, contextCompactionRunning, threadId: currentThread?.id })}:plugins:${pluginUseScrollSignal}`,
    [activeTurnId, contextCompactionRunning, currentThread?.id, pluginUseScrollSignal, renderWindow],
  );
  const { hasMore: hasEarlierMessages, loadOlder, loading: historyLoading } = messageHistory;
  const activeScrollLoadBoundary = historyLoading && scrollLoadBoundary?.threadId === currentThread?.id ? scrollLoadBoundary : null;
  const historyLoadingRow = !showEmptyStarter && historyLoading ? (
    <div className="chat-history-loading" ref={historyLoadingRowRef}>
      <AssistantLoadingIndicator label={t('common.loading')} showLabel={false} />
    </div>
  ) : null;
  const historyBoundary = activeScrollLoadBoundary?.beforeMessageId;
  // Follow the history boundary even when prepended segments merge into its assistant item.
  const historyLoadingIndex = historyBoundary ? Math.max(0, renderedDisplayItems.findIndex((item) => (
    'messageIds' in item ? item.messageIds.includes(historyBoundary) : item.message.id === historyBoundary
  ))) : 0;
  const hasHiddenHistory = renderWindow.hiddenItemCount > 0;
  const captureHistoryScrollAnchor = useCallback((node: HTMLDivElement, expandingWindow = false) => {
    historyScrollAnchorRef.current = readHistoryScrollAnchor(node, historyLoadingRowRef.current, expandingWindow);
  }, []);
  const requestEarlierMessages = useCallback((node: HTMLDivElement | null, expandingWindow = false, stopBefore?: number) => {
    if (node) captureHistoryScrollAnchor(node, expandingWindow);
    if (hasEarlierMessages) void loadOlder(stopBefore);
  }, [captureHistoryScrollAnchor, hasEarlierMessages, loadOlder]);
  const loadHistoryOnScrollUp = useCallback((node: HTMLDivElement) => {
    // At the top a wheel gesture may not produce a native scroll event. Refresh
    // the anchor even if a previous request still owns the history cursor.
    if (historyLoading) {
      if (historyScrollAnchorRef.current) captureHistoryScrollAnchor(node);
      return;
    }
    if (!threadId || showEmptyStarter || node.scrollTop > earlierHistoryThresholdPx
      || (!hasHiddenHistory && !hasEarlierMessages)) return;
    if (hasEarlierMessages) setScrollLoadBoundary({ threadId, beforeMessageId: firstRenderedMessageId });
    revealFullHistory();
    // Prepending whole rows keeps the current message as an anchor. Only
    // revealing hidden segments inside a reply needs a height-based fallback.
    const revealingSegments = hasHiddenHistory && renderedDisplayItems.some((item) => item.type === 'assistant' && item.displaySegments);
    requestEarlierMessages(node, revealingSegments);
  }, [captureHistoryScrollAnchor, firstRenderedMessageId, hasEarlierMessages, hasHiddenHistory, historyLoading, renderedDisplayItems, requestEarlierMessages, revealFullHistory, showEmptyStarter, threadId]);
  const {
    handleScroll, handleScrollPointerDown, handleScrollKeyDown, handleScrollTouchStart, handleScrollTouchMove,
    handleScrollWheel, isFollowingBottom, listRef, restoreHistoryOffset, scrollRef: scrollRefInternal, scrollToBottom, scrollToOffset, showScrollBottom,
  } = usePinnedChatScroll({
    contentRef,
    onScrollIntent: cancelPendingNavigation,
    onScrollUp: loadHistoryOnScrollUp,
    scrollSignal,
    showEmptyStarter,
    threadId,
  });
  const findRows = useChatFindRows(displayItems, contentRef, findOpen, findSession?.match?.messageId);
  const targetId = useMemo(() => navigatingToTurn && turnNavigationRequest
    ? chatTurnNavigationTarget(renderedDisplayItems, turnNavigationRequest.turnId, hasEarlierMessages) : null,
  [hasEarlierMessages, navigatingToTurn, renderedDisplayItems, turnNavigationRequest]);
  const virtual = useVirtualChatRows({
    items: renderedDisplayItems, scrollRef: scrollRefInternal, messenger, activeAssistantItemId, editingMessageId,
    // The current page anchor and the bookmark we are paging towards can be far apart.
    historyId: historyScrollAnchorRef.current?.message?.id,
    readingId: readingPositionScope && chatReadingPosition(readingPositionScope)?.message?.id,
    targetId,
    searchRows: findRows.pins,
    showEmptyStarter,
  });
  useLayoutEffect(() => {
    if (scrollToBottomRef) scrollToBottomRef.current = scrollToBottom;
    return () => {
      if (scrollToBottomRef) scrollToBottomRef.current = null;
    };
  }, [scrollToBottom, scrollToBottomRef]);
  const scrollToReadingOffset = useCallback((top: number, behavior: ScrollBehavior = 'smooth') => {
    cancelPendingNavigation();
    scrollToOffset(top, behavior);
    // A search/rail jump during pagination supersedes the position at request start.
    const node = scrollRefInternal.current;
    if (historyScrollAnchorRef.current && node) captureHistoryScrollAnchor(node);
  }, [cancelPendingNavigation, captureHistoryScrollAnchor, scrollRefInternal, scrollToOffset]);
  const handleTranscriptScroll = useCallback(() => {
    const node = scrollRefInternal.current;
    if (historyScrollAnchorRef.current && node) captureHistoryScrollAnchor(node);
    handleScroll();
  }, [captureHistoryScrollAnchor, handleScroll, scrollRefInternal]);
  const userMessageDisclosure = useMemo(() => ({
    forceExpanded: findOpen,
    onToggle: (element: HTMLElement, expanded: boolean) => {
      const viewport = scrollRefInternal.current;
      if (!viewport) return;
      // Stop following before expansion; bring an offscreen message start back
      // into view before collapse removes the text currently being read.
      const top = expanded ? viewport.scrollTop : Math.min(viewport.scrollTop,
        chatMessageAnchorTop(viewport, element, Math.max(8, chatViewportTopInset(viewport))));
      scrollToReadingOffset(Math.max(0, top), 'auto');
    },
  }), [findOpen, scrollRefInternal, scrollToReadingOffset]);
  const loadEarlierMessages = useCallback(() => {
    cancelPendingNavigation();
    setScrollLoadBoundary(null);
    const scrollNode = scrollRefInternal.current;
    if (scrollNode) scrollToOffset(scrollNode.scrollTop, 'auto');
    requestEarlierMessages(scrollNode);
  }, [cancelPendingNavigation, requestEarlierMessages, scrollRefInternal, scrollToOffset]);

  useLayoutEffect(() => {
    const anchor = historyScrollAnchorRef.current;
    const scrollNode = scrollRefInternal.current;
    if (!anchor || !scrollNode) return;
    if (isFollowingBottom()) {
      restoreHistoryOffset(Math.max(0, scrollNode.scrollHeight - scrollNode.clientHeight));
      historyScrollAnchorRef.current = null;
      return;
    }
    const loadingRow = activeScrollLoadBoundary ? historyLoadingRowRef.current : null;
    const top = restoredHistoryScrollTop(scrollNode, anchor, loadingRow);
    if (top !== scrollNode.scrollTop) restoreHistoryOffset(top);
    if (historyLoading) captureHistoryScrollAnchor(scrollNode);
    else historyScrollAnchorRef.current = null;
  }, [activeScrollLoadBoundary, captureHistoryScrollAnchor, historyLoading, isFollowingBottom, messageHistory.nextBefore, messages.length, restoreHistoryOffset, scrollRefInternal, showFullHistory]);

  useChatReadingPosition({
    scope: readingPositionScope,
    pendingPositionRef: pendingReadingPositionRef,
    scrollRef: scrollRefInternal,
    isFollowingBottom,
    scrollToOffset,
    history: messageHistory,
    hasHiddenHistory,
    expandedHistory: !windowingEnabled,
    revealHistory: revealFullHistory,
    requestEarlierMessages,
    navigatingToTurn,
  });

  useChatTurnNavigation({
    request: turnNavigationRequest,
    threadId: currentThread?.id,
    targetId,
    history: messageHistory,
    contentRef,
    scrollRef: scrollRefInternal,
    onLoadOlder: loadEarlierMessages,
    onScrollToOffset: scrollToReadingOffset,
  });

  return (
    <UserMessageDisclosureContext.Provider value={userMessageDisclosure}>
      <div
        className={`chat-messages ${showEmptyStarter ? 'chat-messages--starter' : ''}`}
        ref={scrollRefInternal}
        tabIndex={0}
        aria-label={t('chat.navigation.messages')}
        onKeyDownCapture={handleScrollKeyDown}
        onPointerDownCapture={handleScrollPointerDown}
        onScroll={handleTranscriptScroll}
        onTouchStartCapture={handleScrollTouchStart}
        onTouchMoveCapture={handleScrollTouchMove}
        onWheelCapture={handleScrollWheel}
      >
        <MarkdownViewportProvider scrollRef={scrollRefInternal} renderAll={findOpen}>
          <div className="chat-content-frame" ref={attachContent}>
            {showEmptyStarter ? (
              starterContent
            ) : (
              <StreamingScrollPinProvider key={currentThread?.id ?? 'no-thread'}>
                <PluginReferenceCatalogProvider plugins={plugins}><SkillReferenceCatalogProvider skills={skills}>
                  <ChatThreadProvider threadId={threadId} fileChangeStates={currentThread?.fileChangeStates} fileChangeGroups={messageHistory.fileChangeGroups}>
                    <div
                      className="chat-bubble-list"
                      ref={listRef}
                      style={{ rowGap: virtual.gap }}
                    >
                      {renderedDisplayItems.length === 0 ? historyLoadingRow : null}
                      {virtual.rows.map(({ item, index, style }) => (
                        <div key={chatDisplayItemRenderKey(item)} className="chat-transcript-row" data-index={index} ref={virtual.measure} style={style}>
                          {index === historyLoadingIndex ? historyLoadingRow : null}
                          {messenger ? <ChatMessageTimestamp value={messengerItemTimestamp(item)} previous={messengerItemTimestamp(renderedDisplayItems[index - 1])} /> : null}
                          <MessageItem
                            presentation={presentation}
                            {...messageMutationHandlers}
                            activeAssistantItemId={activeAssistantItemId}
                            activeTurnId={activeTurnId}
                            contextCompactionRunning={contextCompactionRunning}
                            selectionMode={!readOnly && selectingMessages && !pendingMessageIds.has(item.id)}
                            selectionDisabled={selection.loading}
                            editor={!readOnly && item.type === 'user' && editingMessageId === item.message.id ? renderMessageEditor?.({
                              message: item.message, disabled: Boolean(activeTurnId), submitting: editingSubmitting,
                              onCancel: cancelEditingMessage, onSubmit: (input) => submitEditingMessage(item.message.id, input),
                            }) : undefined}
                            item={item}
                            completedTurn={turnsById && item.type === 'assistant' && item.turnId && item.turnId !== activeTurnId
                              && assistantItemIdByTurnId.get(item.turnId) === chatDisplayItemRenderKey(item) ? turnsById.get(item.turnId) : undefined}
                            pending={pendingMessageIds.has(item.id)}
                            onAnswerApproval={answerApproval}
                            onFileChangesAction={!readOnly && onFileChangesAction ? applyFileChanges : undefined}
                            onOpenFileReview={onOpenFileReview ? openFileReview : undefined}
                            onWorkHistoryExpandedChange={handleWorkHistoryExpandedChange}
                            pluginUses={item.type === 'assistant' && item.turnId ? (pluginUsesByTurnId.get(item.turnId) ?? emptyRuntimePluginUses) : emptyRuntimePluginUses}
                            hookUses={item.type === 'assistant' && item.turnId ? (hookUsesByTurnId.get(item.turnId) ?? emptyRuntimeHookUses) : emptyRuntimeHookUses}
                            selected={!readOnly && selection.selectedItemIds.has(item.id)}
                            showThinkingInTranscript={showThinkingInTranscript}
                            workHistoryExpanded={userTurnWorkHistoryExpanded(item, assistantItemIdByTurnId, expandedWorkHistoryItemIds)}
                          />
                          {!messenger && item.type === 'user' && (item.id === activePlaceholderUserItemId || (
                            item.message.turnId && !assistantItemIdByTurnId.has(item.message.turnId)
                            && hookUsesByTurnId.has(item.message.turnId)
                          )) ? (
                            <ChatTurnStartWork
                              active={item.message.turnId === activeTurnId}
                              showWaiting={!contextCompactionRunning}
                              hookUses={hookUsesByTurnId.get(item.message.turnId ?? '') ?? emptyRuntimeHookUses}
                              pluginUses={pluginUsesByTurnId.get(item.message.turnId ?? '') ?? emptyRuntimePluginUses}
                              segments={[item.message]}
                            />
                          ) : null}
                        </div>
                      ))}
                      {showActiveTurnPlaceholder && !activeUserVisible ? (
                        <ChatTurnStartWork
                          active
                          showWaiting={!contextCompactionRunning}
                          hookUses={hookUsesByTurnId.get(activeTurnId ?? '') ?? emptyRuntimeHookUses}
                          pluginUses={pluginUsesByTurnId.get(activeTurnId ?? '') ?? emptyRuntimePluginUses}
                          segments={[]}
                        />
                      ) : null}
                      {contextCompactionRunning && !activeAssistantVisible ? <ContextCompactionStatus active /> : null}
                      <div className="chat-bubble-list__bottom-spacer" aria-hidden="true" />
                    </div>
                  </ChatThreadProvider>
                </SkillReferenceCatalogProvider></PluginReferenceCatalogProvider>
              </StreamingScrollPinProvider>
            )}
          </div>
        </MarkdownViewportProvider>
      </div>
      {findOpen ? (
        <ChatFindBar
          key={findSession.requestId}
          initialMatch={findSession.match}
          projectMatches={findRows.projectMatches}
          scanning={findRows.scanning}
          initialTargetKey={findRows.targetKey}
          contentRef={contentRef}
          scrollRef={scrollRefInternal}
          focusRequest={focusRequest}
          history={messageHistory}
          onLoadOlder={loadEarlierMessages}
          onFocusRequestConsumed={onFindRequestConsumed}
          onClose={closeFind}
          onScrollToOffset={scrollToReadingOffset}
        />
      ) : null}
      {!messenger && !showEmptyStarter && !selectingMessages && !editingMessageId ? (
        <ChatMessageRail
          key={currentThread?.id ?? 'no-thread'}
          items={navigationItems}
          navigation={virtual.navigation}
          scrollRef={scrollRefInternal}
          contentRef={contentRef}
          onScrollToOffset={scrollToReadingOffset}
          onScrollToBottom={scrollToBottom}
        />
      ) : null}
      {/* 锚点常驻，用 hidden 切换显隐，让 CSS 在出现和隐藏时都能过渡。 */}
      {!showEmptyStarter ? (
        <div className="chat-scroll-bottom-anchor" hidden={!showScrollBottom}>
          <Button variant="ghost" className="chat-scroll-bottom" type="button" aria-label={t('chat.scrollBottom')} onClick={() => scrollToBottom()}>
            <ArrowDown size={16} />
          </Button>
        </div>
      ) : null}
      {actionError || messageHistory.error ? (
        <ToastNotice message={actionError ?? messageHistory.error} />
      ) : null}
      {!showEmptyStarter && !readOnly && selection.mode ? (
        <ChatSelectionBar
          mode={selection.mode}
          allChecked={selection.allChecked}
          disabled={!selection.messageIds.length || selection.loading || (selection.mode === 'delete' && Boolean(activeTurnId))}
          indeterminate={selection.indeterminate}
          loading={selection.loading}
          selectedCount={selection.selectedCount}
          totalCount={selection.totalCount}
          onCancel={selection.cancel}
          onConfirm={(format) => void selection.confirm(format)}
          onToggleAll={selection.toggleAll}
        />
      ) : null}
    </UserMessageDisclosureContext.Provider>
  );
}

function userTurnWorkHistoryExpanded(
  item: ChatDisplayItem,
  assistantItemIdByTurnId: Map<string, string>,
  expandedWorkHistoryItemIds: ReadonlySet<string>,
): boolean {
  if (item.type !== 'user' || !item.message.turnId) return false;
  const assistantItemId = assistantItemIdByTurnId.get(item.message.turnId);
  return assistantItemId ? hasExpandedWorkHistoryPanel(expandedWorkHistoryItemIds, assistantItemId) : false;
}

function sameStringMap(left: Map<string, string>, right: Map<string, string>): boolean {
  return left.size === right.size
    && [...left].every(([key, value]) => right.get(key) === value);
}
