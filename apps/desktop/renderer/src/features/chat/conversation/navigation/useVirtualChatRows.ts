import { defaultRangeExtractor, measureElement, useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject, type SyntheticEvent } from 'react';
import { isActiveToolRun } from '@setsuna-desktop/contracts';
import { chatDisplayItemRenderKey, type ChatDisplayItem } from '../chatMessageDisplay.js';

type Row = { index: number; item: ChatDisplayItem; style?: CSSProperties };
const initialRowCount = 12;

export function useVirtualChatRows({
  items, scrollRef, threadId, messenger, editingMessageId, activeAssistantItemId, historyId, readingId, targetId, searchRows, showEmptyStarter,
}: {
  items: ChatDisplayItem[];
  scrollRef: RefObject<HTMLDivElement>;
  threadId: string | null;
  messenger: boolean;
  editingMessageId: string | null;
  activeAssistantItemId: string | null;
  historyId?: string;
  readingId?: string;
  targetId?: string | null;
  searchRows?: (string | undefined)[];
  showEmptyStarter: boolean;
}) {
  // A streamed delta changes the row content, but rarely its virtual identity.
  const keysRef = useRef<string[]>([]);
  const keys = useMemo(() => {
    const previous = keysRef.current;
    if (previous.length !== items.length || items.some((item, i) => chatDisplayItemRenderKey(item) !== previous[i])) {
      keysRef.current = items.map(chatDisplayItemRenderKey);
    }
    return keysRef.current;
  }, [items]);
  const indexById = useMemo(() => new Map(keys.map((key, index) => [key, index])), [keys]);
  const getItemKey = useCallback((index: number) => keys[index], [keys]);
  const pinned = useMemo(() => {
    // Keep both boundaries measurable for pagination and jumps to the latest reply.
    const indices = [0, items.length - 1];
    // Unmounting a live response or an editor would discard local input and approval state.
    items.forEach((item, index) => {
      if ((item.type === 'user' && item.message.id === editingMessageId)
        || (item.type === 'assistant' && (item.id === activeAssistantItemId
          || item.segments.some((segment) => segment.toolRuns?.some(isActiveToolRun))))) indices.push(index);
    });
    return indices;
  }, [activeAssistantItemId, editingMessageId, items]);
  // OpenUI owns its form and tab state. Retain only blocks the reader has
  // interacted with, so scanning history never pins every OpenUI response.
  const interactiveRows = useMemo(() => new Set<string>(), [threadId]);
  const retainOpenUi = useCallback(({ target }: SyntheticEvent) => {
    if (!(target instanceof Element)) return;
    const id = target.closest('.chat-openui')?.closest<HTMLElement>('[data-message-id]')?.dataset.messageId;
    if (id) interactiveRows.add(id);
  }, [interactiveRows]);
  const [jump, setJump] = useState<{ id: string; onReached(): void }>();
  const rangeExtractor = useCallback((range: Parameters<typeof defaultRangeExtractor>[0]) => {
    const indices = new Set([...defaultRangeExtractor(range), ...pinned]);
    for (const id of [historyId, readingId, targetId, jump?.id, ...interactiveRows, ...(searchRows ?? [])]) {
      const index = id ? indexById.get(id) : undefined;
      if (index !== undefined) indices.add(index);
    }
    return [...indices].sort((a, b) => a - b);
  }, [historyId, indexById, interactiveRows, jump?.id, pinned, readingId, searchRows, targetId]);

  const gap = messenger ? 12 : 14;
  const enabled = !showEmptyStarter && items.length > initialRowCount;
  const initialRect = useMemo(() => ({ width: window.innerWidth, height: window.innerHeight }), []);
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement, string>({
    enabled,
    count: items.length,
    getScrollElement: () => scrollRef.current,
    getItemKey,
    estimateSize: (index) => items[index].type === 'assistant' ? 300 : 80,
    // Hidden side conversations can report zero before they are shown.
    measureElement: (node, entry, list) => measureElement(node, entry, list)
      || list.options.estimateSize(list.indexFromElement(node)),
    overscan: 6,
    gap,
    rangeExtractor,
    // Anchor prepends by key but disable TanStack's implicit end-follow on
    // resize. Only usePinnedChatScroll knows when a reader stopped following.
    anchorTo: 'end',
    scrollEndThreshold: -1,
    initialRect,
    initialOffset: (list) => scrollRef.current?.scrollTop ?? Math.max(0, list.getTotalSize() - initialRect.height),
  });
  const visible = virtualizer.getVirtualItems();
  const virtual = visible.length > 0;
  // Normal flow keeps variable-height siblings from overlapping even before
  // ResizeObserver runs. Only skipped ranges need space, including gaps to pinned rows.
  let rows: Row[];
  if (virtual) {
    rows = visible.map(({ index, start }, i) => {
      const previous = visible[i - 1];
      const skipped = previous ? start - previous.end - gap : start;
      return { item: items[index], index, style: skipped ? { marginBlockStart: skipped } : undefined };
    });
  } else if (enabled) {
    // A hidden pane may not have a measurable viewport yet. Keep pending targets mounted.
    const count = items.length;
    rows = rangeExtractor({ count, startIndex: count - initialRowCount, endIndex: count - 1, overscan: 0 })
      .map((index) => ({ item: items[index], index }));
  } else {
    rows = items.map((item, index) => ({ item, index }));
  }

  // A prepend can shift the destination while the browser is still scrolling.
  // Resolve the key again and discard the replaced command's deferred callback.
  const jumpIndex = jump && indexById.get(jump.id);
  useLayoutEffect(() => {
    if (!jump) return;
    if (!virtual || jumpIndex === undefined) {
      setJump(undefined);
      return;
    }
    let cancelled = false;
    virtualizer.scrollToIndex(jumpIndex, {
      align: 'start',
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      onSettled: (reached) => {
        if (cancelled) return;
        setJump(undefined);
        if (reached) jump.onReached();
      },
    });
    return () => {
      cancelled = true;
      virtualizer.cancelScroll();
    };
  }, [jump, jumpIndex, virtual, virtualizer]);

  const navigation = useMemo(() => ({
    position(id: string) {
      const index = indexById.get(id);
      return index === undefined ? undefined : virtualizer.measurementsCache[index];
    },
    scrollTo(id: string, onReached: () => void) {
      setJump({ id, onReached });
    },
  }), [indexById, virtualizer]);
  return {
    rows, gap, measure: virtual ? virtualizer.measureElement : undefined,
    navigation: virtual ? navigation : undefined, retainOpenUi,
    cancelScroll() {
      virtualizer.cancelScroll();
      if (jump) setJump(undefined);
    },
  };
}
