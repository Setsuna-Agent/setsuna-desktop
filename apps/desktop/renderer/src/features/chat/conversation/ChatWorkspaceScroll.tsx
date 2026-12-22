import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type TouchEvent as ReactTouchEvent,
  type WheelEvent as ReactWheelEvent,
  type RefObject,
} from 'react';
import { useSmoothScroll } from '../../../shared/hooks/useSmoothScroll.js';
import { conversationOverviewLayout, type ConversationOverviewLayout } from './conversationOverviewLayout.js';

const scrollBottomThresholdPx = 56;
const followScrollTimeConstantMs = 80;
const keyboardScrollIntentKeys = new Set([
  'ArrowDown',
  'ArrowUp',
  'End',
  'Home',
  'PageDown',
  'PageUp',
  ' ',
]);

/**
 * 在用户没有主动离开底部时，让流式聊天持续吸附到底部。
 *
 * @param scrollSignal 影响滚动高度或活动状态的紧凑信号。
 * @param showEmptyStarter 当前是否处于空线程 starter 页面。
 * @param threadId 当前线程 ID，切换线程时用于重置滚动状态。
 * @param onScrollUp 用户向上滚动，或已在顶部时继续尝试上滚。
 * @param onScrollIntent 用户手势或显式回到底部。
 */
export function usePinnedChatScroll({ contentRef, scrollSignal, showEmptyStarter, threadId, onScrollUp, onScrollIntent }: {
  contentRef: RefObject<HTMLDivElement | null>;
  scrollSignal: string;
  showEmptyStarter: boolean;
  threadId: string | null;
  onScrollUp?: (viewport: HTMLDivElement) => void;
  onScrollIntent?: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const { cancelSmoothScroll, setScrollPosition } = useSmoothScroll({
    scrollRef, contentRef, enabled: !showEmptyStarter, resetKey: threadId,
  });
  // sticky 状态放在 ref 里，滚动事件高频触发时不需要每次 rerender。
  const shouldStickToBottomRef = useRef(true);
  const userScrollIntentRef = useRef(false);
  const scrollbarDragRef = useRef(false);
  const lastScrollTopRef = useRef(0);
  const lastTouchYRef = useRef<number | null>(null);
  const scrollFrameRef = useRef<number | null>(null);
  // token 递增会让已排队的 animation-frame 滚动失效，用于线程切换或用户手势打断。
  const scrollScheduleTokenRef = useRef(0);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const scrollDistanceToBottom = useCallback((node: HTMLDivElement) => Math.max(0, node.scrollHeight - node.scrollTop - node.clientHeight), []);
  const cancelScheduledScroll = useCallback(() => {
    // 先递增 token，再 cancel frame，覆盖已经进入回调队列但尚未执行的情况。
    scrollScheduleTokenRef.current += 1;
    if (scrollFrameRef.current !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(scrollFrameRef.current);
    }
    scrollFrameRef.current = null;
  }, []);
  // A prepend can commit between a wheel gesture and its native scroll event.
  // Rebase the viewport without clearing that gesture or restarting bottom follow.
  const restoreHistoryOffset = useCallback((top: number) => {
    const node = scrollRef.current;
    if (!node) return;
    cancelScheduledScroll();
    setScrollPosition(top, 'auto');
    lastScrollTopRef.current = node.scrollTop;
    setShowScrollBottom(!shouldStickToBottomRef.current && scrollDistanceToBottom(node) > scrollBottomThresholdPx);
  }, [cancelScheduledScroll, scrollDistanceToBottom, setScrollPosition]);

  const schedulePinnedScroll = useCallback((immediate = false) => {
    if (showEmptyStarter || scrollbarDragRef.current || !shouldStickToBottomRef.current) return;
    // Streaming updates move the destination; they must not restart an in-flight glide.
    if (scrollFrameRef.current !== null) {
      if (!immediate) return;
      cancelScheduledScroll();
    }
    const token = ++scrollScheduleTokenRef.current;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let previousTime = performance.now();
    const tick = (now: number) => {
      if (token !== scrollScheduleTokenRef.current) return;
      scrollFrameRef.current = null;
      const node = scrollRef.current;
      if (!node || !shouldStickToBottomRef.current) return;
      const target = Math.max(0, node.scrollHeight - node.clientHeight);
      const top = node.scrollTop;
      const distance = target - top;
      // 工具状态和思考增量也会触发跟随。已贴底时不重写位置，忽略页面缩放带来的亚像素误差。
      if (Math.abs(distance) < 1) {
        lastScrollTopRef.current = top;
        setShowScrollBottom(false);
        return;
      }
      const elapsed = Math.max(1, now - previousTime);
      previousTime = now;
      const progress = 1 - Math.exp(-elapsed / followScrollTimeConstantMs);
      const step = Math.max(1, Math.abs(distance) * progress);
      const nextTop = immediate || reducedMotion.matches || Math.abs(distance) <= step + 1
        ? target
        : top + Math.sign(distance) * step;
      setScrollPosition(nextTop, 'auto');
      lastScrollTopRef.current = node.scrollTop;
      setShowScrollBottom(false);
      if (nextTop !== target && Math.abs(target - node.scrollTop) >= 1) {
        scrollFrameRef.current = window.requestAnimationFrame(tick);
      }
    };
    scrollFrameRef.current = window.requestAnimationFrame(tick);
  }, [cancelScheduledScroll, setScrollPosition, showEmptyStarter]);

  const syncScrollBottomState = useCallback((movingTowardBottom = false) => {
    const node = scrollRef.current;
    if (!node || showEmptyStarter) {
      setShowScrollBottom(false);
      return;
    }

    const distanceToBottom = scrollDistanceToBottom(node);
    const atBottom = distanceToBottom <= scrollBottomThresholdPx;
    // Native thumb drags can snap back to their origin when the pointer moves sideways.
    // Reaching the bottom mid-drag must not let follow compete with the next native move.
    if (scrollbarDragRef.current) {
      shouldStickToBottomRef.current = false;
      setShowScrollBottom(!atBottom);
      return;
    }
    if (atBottom && (shouldStickToBottomRef.current || (userScrollIntentRef.current && movingTowardBottom))) {
      // 向上滚动时即使仍在底部容差内也不能重新吸附；尺寸通知同样不能恢复跟随。
      userScrollIntentRef.current = false;
      shouldStickToBottomRef.current = true;
      setShowScrollBottom(false);
      return;
    }

    const nearBottom = distanceToBottom <= scrollBottomThresholdPx;
    // Resize 和程序滚动也会触发 scroll；只有明确用户手势才允许解除 sticky。
    if (userScrollIntentRef.current) {
      shouldStickToBottomRef.current = false;
      setShowScrollBottom(!nearBottom);
      return;
    }

    if (shouldStickToBottomRef.current) {
      setShowScrollBottom(false);
      schedulePinnedScroll();
      return;
    }

    setShowScrollBottom(true);
  }, [schedulePinnedScroll, scrollDistanceToBottom, showEmptyStarter]);

  const handleScroll = useCallback(() => {
    const node = scrollRef.current;
    if (!node) return;
    const top = node.scrollTop;
    const movingTowardBottom = top > lastScrollTopRef.current;
    const userScrolledUp = top < lastScrollTopRef.current
      && (userScrollIntentRef.current || scrollbarDragRef.current);
    lastScrollTopRef.current = top;
    syncScrollBottomState(movingTowardBottom);
    if (userScrolledUp) onScrollUp?.(node);
  }, [onScrollUp, syncScrollBottomState]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    onScrollIntent?.();
    cancelSmoothScroll();
    userScrollIntentRef.current = false;
    shouldStickToBottomRef.current = true;
    setShowScrollBottom(false);
    schedulePinnedScroll(behavior !== 'smooth');
  }, [cancelSmoothScroll, onScrollIntent, schedulePinnedScroll]);

  const scrollToOffset = useCallback((top: number, behavior: ScrollBehavior = 'smooth') => {
    cancelScheduledScroll();
    shouldStickToBottomRef.current = false;
    // A rail jump is not a downward user gesture and must not silently re-enable follow.
    userScrollIntentRef.current = false;
    const node = scrollRef.current;
    if (!node) return;
    setScrollPosition(top, behavior);
    lastScrollTopRef.current = node.scrollTop;
    setShowScrollBottom(scrollDistanceToBottom(node) > scrollBottomThresholdPx);
  }, [cancelScheduledScroll, scrollDistanceToBottom, setScrollPosition]);

  const markUserScrollIntent = useCallback(() => {
    if (showEmptyStarter) return;
    onScrollIntent?.();
    userScrollIntentRef.current = true;
  }, [onScrollIntent, showEmptyStarter]);

  const releasePinnedScrollForUser = useCallback(() => {
    if (showEmptyStarter) return;
    cancelScheduledScroll();
    // 用户主动滚动后保持当前位置，直到用户点击“滚动到底部”或真的回到底部。
    markUserScrollIntent();
    shouldStickToBottomRef.current = false;
    const node = scrollRef.current;
    if (!node) return;
    lastScrollTopRef.current = node.scrollTop;
    setShowScrollBottom(scrollDistanceToBottom(node) > scrollBottomThresholdPx);
  }, [cancelScheduledScroll, markUserScrollIntent, scrollDistanceToBottom, showEmptyStarter]);

  const handleScrollPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const node = scrollRef.current;
    if (!node || event.target !== node || event.button !== 0) return;
    // Native scrollbar hits are outside clientWidth; convert the gutter edge for app zoom.
    const bounds = node.getBoundingClientRect();
    const scale = node.offsetWidth > 0 ? bounds.width / node.offsetWidth : 1;
    const contentRight = bounds.left + (node.clientLeft + node.clientWidth) * scale;
    if (event.clientX < contentRight || event.clientX >= bounds.right) return;
    scrollbarDragRef.current = true;
    cancelSmoothScroll();
    releasePinnedScrollForUser();
  }, [cancelSmoothScroll, releasePinnedScrollForUser]);

  useEffect(() => {
    const finishDrag = (event: Event) => {
      if (!scrollbarDragRef.current) return;
      scrollbarDragRef.current = false;
      cancelSmoothScroll();
      const node = scrollRef.current;
      if (!node) return;
      lastScrollTopRef.current = node.scrollTop;
      if (event.type === 'pointerup' && scrollDistanceToBottom(node) <= scrollBottomThresholdPx) {
        scrollToBottom();
      } else {
        syncScrollBottomState();
      }
    };
    // The release may target the overview or another panel, outside the scroll viewport.
    window.addEventListener('pointerup', finishDrag, true);
    window.addEventListener('pointercancel', finishDrag, true);
    window.addEventListener('blur', finishDrag);
    return () => {
      scrollbarDragRef.current = false;
      window.removeEventListener('pointerup', finishDrag, true);
      window.removeEventListener('pointercancel', finishDrag, true);
      window.removeEventListener('blur', finishDrag);
    };
  }, [cancelSmoothScroll, scrollDistanceToBottom, scrollToBottom, syncScrollBottomState, threadId]);

  const handleUpwardGestureAtTop = useCallback((event: Event) => {
    const node = scrollRef.current;
    // The viewport cannot emit a native scroll event once it reaches the top.
    if (!event.defaultPrevented && node && node.scrollTop <= 0 && onScrollUp && upwardGestureReachesViewport(event, node)) {
      onScrollUp(node);
    }
  }, [onScrollUp]);

  const handleScrollWheel = useCallback(
    (event: ReactWheelEvent<HTMLDivElement>) => {
      if (showEmptyStarter || event.ctrlKey || event.deltaY === 0) return;
      const node = scrollRef.current;
      if (!node) return;
      cancelSmoothScroll();
      const distanceToBottom = scrollDistanceToBottom(node);
      if (event.deltaY < 0 || distanceToBottom > scrollBottomThresholdPx) {
        releasePinnedScrollForUser();
        if (event.deltaY < 0) handleUpwardGestureAtTop(event.nativeEvent);
        return;
      }
      markUserScrollIntent();
    },
    [cancelSmoothScroll, handleUpwardGestureAtTop, markUserScrollIntent, releasePinnedScrollForUser, scrollDistanceToBottom, showEmptyStarter],
  );

  const handleScrollTouchStart = useCallback((event: ReactTouchEvent<HTMLDivElement>) => {
    lastTouchYRef.current = event.touches.length === 1 ? event.touches[0].clientY : null;
  }, []);

  const handleScrollTouchMove = useCallback(
    (event: ReactTouchEvent<HTMLDivElement>) => {
      cancelSmoothScroll();
      releasePinnedScrollForUser();
      const previousY = lastTouchYRef.current;
      const touchY = event.touches.length === 1 ? event.touches[0].clientY : null;
      lastTouchYRef.current = touchY;
      if (touchY !== null && previousY !== null && touchY > previousY) {
        handleUpwardGestureAtTop(event.nativeEvent);
      }
    },
    [cancelSmoothScroll, handleUpwardGestureAtTop, releasePinnedScrollForUser],
  );

  const handleScrollKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (!keyboardScrollIntentKeys.has(event.key)) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, button, [contenteditable="true"], [role="combobox"]')) return;
      cancelSmoothScroll();
      if (event.key === 'End') {
        markUserScrollIntent();
        return;
      }
      releasePinnedScrollForUser();
      if (event.key === 'ArrowUp' || event.key === 'PageUp' || event.key === 'Home' || (event.key === ' ' && event.shiftKey)) {
        handleUpwardGestureAtTop(event.nativeEvent);
      }
    },
    [cancelSmoothScroll, handleUpwardGestureAtTop, markUserScrollIntent, releasePinnedScrollForUser],
  );

  useLayoutEffect(() => {
    cancelScheduledScroll();
    scrollbarDragRef.current = false;
    userScrollIntentRef.current = false;
    const node = scrollRef.current;
    if (!node) return;
    if (showEmptyStarter) {
      // starter 页面没有 transcript，滚动位置固定在顶部，避免 composer 被强行贴底。
      setScrollPosition(0, 'auto');
      shouldStickToBottomRef.current = false;
      setShowScrollBottom(false);
      return;
    }
    shouldStickToBottomRef.current = true;
    schedulePinnedScroll(true);
  }, [cancelScheduledScroll, schedulePinnedScroll, setScrollPosition, showEmptyStarter, threadId]);

  useLayoutEffect(() => {
    if (showEmptyStarter) return;
    if (shouldStickToBottomRef.current) {
      schedulePinnedScroll();
    } else {
      syncScrollBottomState();
    }
  }, [schedulePinnedScroll, scrollSignal, showEmptyStarter, syncScrollBottomState]);

  useLayoutEffect(() => {
    const contentNode = contentRef.current;
    const listNode = listRef.current;
    const scrollNode = scrollRef.current;
    if (!scrollNode || showEmptyStarter || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      // 监听内容和容器尺寸变化，覆盖图片/代码块/工具面板异步撑高的情况。
      if (shouldStickToBottomRef.current) {
        schedulePinnedScroll();
      } else {
        syncScrollBottomState();
      }
    });
    if (contentNode) observer.observe(contentNode);
    if (listNode && listNode !== contentNode) observer.observe(listNode);
    observer.observe(scrollNode);
    return () => observer.disconnect();
  }, [contentRef, schedulePinnedScroll, showEmptyStarter, syncScrollBottomState, threadId]);

  useEffect(() => cancelScheduledScroll, [cancelScheduledScroll]);
  const isFollowingBottom = useCallback(() => shouldStickToBottomRef.current, []);

  return {
    contentRef,
    handleScroll,
    handleScrollPointerDown,
    handleScrollKeyDown,
    handleScrollTouchStart,
    handleScrollTouchMove,
    handleScrollWheel,
    isFollowingBottom,
    listRef,
    restoreHistoryOffset,
    scrollRef,
    scrollToBottom,
    scrollToOffset,
    showScrollBottom,
  };
}

function upwardGestureReachesViewport(event: Event, viewport: HTMLElement): boolean {
  for (const target of event.composedPath()) {
    if (target === viewport) return true;
    if (!(target instanceof HTMLElement) || target.scrollHeight <= target.clientHeight) continue;
    const { overflowY, overscrollBehaviorY } = getComputedStyle(target);
    if (overflowY !== 'auto' && overflowY !== 'scroll' && overflowY !== 'overlay') continue;
    if (target.scrollTop > 0 || overscrollBehaviorY === 'contain' || overscrollBehaviorY === 'none') return false;
  }
  return false;
}

export function useConversationOverviewLayout(
  conversationRef: RefObject<HTMLElement | null>,
  contentNode: HTMLElement | null,
): ConversationOverviewLayout {
  const [layout, setLayout] = useState<ConversationOverviewLayout>('hidden');
  const layoutRef = useRef(layout);
  const sync = useCallback(() => {
    const conversationNode = conversationRef.current;
    const next = conversationNode && contentNode
      ? readConversationOverviewLayout(conversationNode, contentNode)
      : 'hidden';
    if (layoutRef.current === next) return;
    layoutRef.current = next;
    setLayout(next);
  }, [conversationRef, contentNode]);

  // Shell width targets change in the same commit as a sidebar toggle. Resolve
  // the overview before paint so its offset starts with the grid transition.
  useLayoutEffect(sync);

  useLayoutEffect(() => {
    const conversationNode = conversationRef.current;
    if (!conversationNode || !contentNode) return undefined;

    window.addEventListener('resize', sync);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync);
    observer?.observe(conversationNode);
    observer?.observe(contentNode);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, [conversationRef, contentNode, sync]);

  return layout;
}

function readConversationOverviewLayout(conversation: HTMLElement, content: HTMLElement): ConversationOverviewLayout {
  const contentStyle = window.getComputedStyle(content);
  const measuredOverviewWidth = Number.parseFloat(contentStyle.getPropertyValue('--chat-overview-panel-width'));
  const overviewWidth = measuredOverviewWidth > 0 ? measuredOverviewWidth : undefined;
  const workbench = conversation.closest<HTMLElement>('.app-workbench');
  if (workbench && !conversation.closest('.desktop-chat-panel--side')) {
    const shellStyle = window.getComputedStyle(workbench);
    const sidebarWidth = Number.parseFloat(shellStyle.getPropertyValue('--app-sidebar-width'));
    const workspaceWidth = Number.parseFloat(shellStyle.getPropertyValue('--desktop-agent-workspace-width'));
    const maxContentWidth = Number.parseFloat(contentStyle.getPropertyValue('--chat-content-max-width'));
    if ([sidebarWidth, workspaceWidth, maxContentWidth].every(Number.isFinite)) {
      // Use the grid's destination, not its animated intermediate widths. Otherwise
      // centered -> shifted -> hidden briefly moves the Markdown out and back.
      // Narrow overlay layouts cannot fit the overview regardless of these insets.
      const conversationWidth = Math.max(0, workbench.clientWidth - sidebarWidth - workspaceWidth);
      return conversationOverviewLayout({
        conversationWidth,
        contentWidth: Math.min(maxContentWidth, conversationWidth),
        overviewWidth,
      });
    }
  }
  // Standalone/side conversations keep measuring their own CSS-pixel bounds.
  return conversationOverviewLayout({ conversationWidth: conversation.clientWidth, contentWidth: content.offsetWidth, overviewWidth });
}
