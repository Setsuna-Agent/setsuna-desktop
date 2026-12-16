import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { chatViewportTopInset, findChatMessageAnchorTarget } from '../chatHistoryScrollAnchor.js';
import { pageScaleInverse } from '../../../../shared/lib/zoomedPortalPosition.js';
import { activeChatMessageIndex, chatMessageReadingRange, type ChatMessageNavigationItem, type ChatMessagePosition } from './chatMessageNavigation.js';

type ChatRowPosition = (id: string) => { start: number; size: number } | undefined;
export type ChatVirtualNavigation = {
  position: ChatRowPosition;
  scrollTo(id: string, onReached: () => void): void;
};

export function useChatMessageRail({ items, position, scrollRef, contentRef }: {
  position?: ChatRowPosition;
  items: ChatMessageNavigationItem[];
  scrollRef: RefObject<HTMLDivElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
}) {
  const identity = useMemo(() => JSON.stringify(items.map((item) => item.id)), [items]);
  const ids = useMemo<string[]>(() => JSON.parse(identity), [identity]);
  const targetsRef = useRef(new Map<string, HTMLElement>());
  const [layout, setLayout] = useState({
    activeIndex: 0, readingStart: 0, readingEnd: 0, height: 0, top: 0, width: 0,
    pixelScale: 1, pixelTop: 0, visible: false,
  });

  const measure = useCallback(() => {
    const viewport = scrollRef.current;
    const content = contentRef.current;
    if (!viewport || !content) return null;
    const viewportRect = viewport.getBoundingClientRect();
    const contentRect = content.getBoundingClientRect();
    const viewportTop = viewportRect.top;
    const inverse = pageScaleInverse();
    const style = window.getComputedStyle(viewport);
    const topInset = Number.parseFloat(style.scrollPaddingBlockStart) || 0;
    const requiredGutter = ['inset', 'width', 'gap'].reduce((total, part) => (
      total + Number.parseFloat(style.getPropertyValue(`--chat-message-rail-${part}`))
    ), 0);
    // Transforms do not trigger ResizeObserver. Keep the rail out of moving content,
    // then compare the settled bounds in unscaled CSS pixels against the hit area.
    const moving = content.getAnimations?.().some((animation) => animation.playState === 'running'
      && 'transitionProperty' in animation && animation.transitionProperty === 'transform') ?? false;
    const hasGutter = !moving && viewportRect.width > 0 && contentRect.width > 0
      && Number.isFinite(requiredGutter) && requiredGutter > 0
      && (contentRect.left - viewportRect.left) * inverse >= requiredGutter;
    // Offscreen rows have no DOM node. Use the same estimates and measurements
    // as the list so the rail can address every loaded message.
    const listTop = viewport.scrollTop + (contentRect.top - viewportTop) * inverse;
    // Reading interpolation only needs the visible messages and their neighbours.
    const top = viewport.scrollTop - listTop;
    const first = position && hasGutter ? Math.max(0, indexAt(ids, position, top) - 3) : 0;
    const end = position && hasGutter ? indexAt(ids, position, top + viewport.clientHeight) + 4 : ids.length;
    const measuredIds = hasGutter ? ids.slice(first, end) : [];
    const positions: ChatMessagePosition[] = measuredIds.flatMap((id) => {
      if (position) {
        const row = position(id);
        return row ? [{ id, top: listTop + row.start, height: row.size }] : [];
      }
      const target = targetsRef.current.get(id);
      if (!target) return [];
      const rect = target.getBoundingClientRect();
      return [{ id, top: viewport.scrollTop + (rect.top - viewportTop) * inverse, height: rect.height * inverse }];
    });
    return {
      first, positions,
      hasGutter,
      pixelScale: window.devicePixelRatio / inverse,
      pixelTop: (viewportTop + topInset / inverse) * window.devicePixelRatio,
      topInset,
    };
  }, [contentRef, ids, position, scrollRef]);

  useLayoutEffect(() => {
    const viewport = scrollRef.current;
    const content = contentRef.current;
    if (!viewport || !content) return undefined;
    targetsRef.current = position ? new Map() : new Map(Array.from(content.querySelectorAll<HTMLElement>('[data-message-id]'))
      .map((node) => [node.dataset.messageId!, node]));
    let frame: number | null = null;
    const sync = () => {
      frame = null;
      const measured = measure();
      if (!measured) return;
      const { first, positions, hasGutter, pixelScale, pixelTop, topInset } = measured;
      const height = Math.max(0, viewport.clientHeight - topInset);
      const readingRange = chatMessageReadingRange(positions, viewport.scrollTop + topInset, height);
      const next = {
        activeIndex: first + activeChatMessageIndex(positions, viewport.scrollTop, viewport.clientHeight, viewport.scrollHeight),
        readingStart: first + readingRange.start,
        readingEnd: first + readingRange.end,
        height,
        top: viewport.offsetTop + topInset,
        width: viewport.clientWidth,
        pixelScale,
        pixelTop,
        visible: hasGutter && positions.length > 1 && height > 0 && viewport.scrollHeight > viewport.clientHeight + 1,
      };
      setLayout((current) => current.activeIndex === next.activeIndex && current.height === next.height
        && current.readingStart === next.readingStart && current.readingEnd === next.readingEnd
        && current.pixelScale === next.pixelScale && current.pixelTop === next.pixelTop
        && current.top === next.top && current.width === next.width && current.visible === next.visible ? current : next);
    };
    const schedule = () => {
      if (frame === null) frame = window.requestAnimationFrame(sync);
    };
    const onTransition = (event: TransitionEvent) => {
      if (event.target === content && event.propertyName === 'transform') schedule();
    };
    sync();
    viewport.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    const observer = new ResizeObserver(schedule);
    observer.observe(viewport);
    observer.observe(content);
    // Expanding one message can move another without changing the total content height.
    for (const target of targetsRef.current.values()) observer.observe(target);
    // Overview placement can change without resizing either observed box, including
    // when reduced motion makes the transform change instantaneously.
    const placementObserver = new MutationObserver(schedule);
    if (viewport.parentElement) placementObserver.observe(viewport.parentElement, { attributes: true, attributeFilter: ['class', 'style'] });
    const transitionEvents = ['transitionrun', 'transitionend', 'transitioncancel'] as const;
    for (const event of transitionEvents) content.addEventListener(event, onTransition);
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      viewport.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      observer.disconnect();
      placementObserver.disconnect();
      for (const event of transitionEvents) content.removeEventListener(event, onTransition);
    };
  }, [contentRef, measure, position, scrollRef]);

  const messageOffset = useCallback((id: string): number | null => {
    const viewport = scrollRef.current;
    if (!viewport) return null;
    const target = findChatMessageAnchorTarget(viewport, { id, offset: 0 });
    if (!target) return null;
    const rect = target.getBoundingClientRect();
    const inverse = pageScaleInverse();
    const top = viewport.scrollTop + (rect.top - viewport.getBoundingClientRect().top) * inverse;
    return Math.max(0, top - Math.max(chatViewportTopInset(viewport), (viewport.clientHeight - rect.height * inverse) / 2));
  }, [scrollRef]);

  return { layout, messageOffset };
}

function indexAt(ids: string[], position: ChatRowPosition, offset: number) {
  let low = 0;
  let high = ids.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if ((position(ids[mid])?.start ?? 0) <= offset) low = mid + 1;
    else high = mid;
  }
  return Math.max(0, low - 1);
}

const tickStep = 12;
const maxVisibleTicks = 32;

/** Keep a separate scroll position for browsing the rail. Its fixed pitch also
 * lets us window thousands of marks without measuring a second set of rows. */
export function useChatRailWindow(count: number, availableHeight: number, current: number, browsing: boolean) {
  const scrollerRef = useRef<HTMLElement>(null);
  const wasBrowsing = useRef(false);
  const [offset, setOffset] = useState(0);
  const total = count * tickStep;
  const capacity = Math.max(2, Math.floor((availableHeight - 48) / tickStep));
  const visibleCount = Math.min(count, capacity, maxVisibleTicks);
  const height = visibleCount * tickStep;
  const fade = Math.min(2 * tickStep, height / 4);
  const maxOffset = total - height;
  const top = Math.max(0, Math.min(offset, maxOffset));

  useLayoutEffect(() => {
    const node = scrollerRef.current;
    const leaving = wasBrowsing.current;
    wasBrowsing.current = browsing;
    if (!node || browsing) return;
    const follow = () => {
      // Recenter only when the current mark reaches a faded end.
      const center = (current + 0.5) * tickStep;
      if (center < node.scrollTop + fade || center > node.scrollTop + height - fade) {
        const first = current - Math.floor(visibleCount / 2);
        node.scrollTop = Math.max(0, Math.min(maxOffset, first * tickStep));
      }
      setOffset(node.scrollTop);
    };
    if (!leaving) return follow();
    // Moving between virtual buttons can briefly clear hover. Let the next
    // pointer entry cancel the return before it moves the intended target.
    const frame = window.requestAnimationFrame(follow);
    return () => window.cancelAnimationFrame(frame);
  }, [browsing, current, fade, height, maxOffset, visibleCount]);

  const start = Math.max(0, Math.floor(top / tickStep) - 3);
  const end = Math.min(count, Math.ceil((top + height) / tickStep) + 3);
  const indices = Array.from({ length: end - start }, (_, i) => start + i);
  // Keep the keyboard tab stop mounted even when the pointer browses elsewhere.
  if (current >= 0 && current < start) indices.unshift(current);
  if (current >= end && current < count) indices.push(current);
  return {
    scrollerRef, setOffset, indices, top, height, total, step: tickStep,
    fadeTop: Math.min(fade, top), fadeBottom: Math.min(fade, maxOffset - top),
  };
}
