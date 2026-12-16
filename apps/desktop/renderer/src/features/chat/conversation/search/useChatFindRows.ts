import { startTransition, useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { ContentFindMatch } from '../../../../shared/find/contentFindSources.js';
import type { ContentFindProjection } from '../../../../shared/find/useContentFind.js';
import { composedParent } from '../../../../shared/find/revealContentFindRange.js';
import { chatDisplayItemRenderKey, type ChatDisplayItem } from '../chatMessageDisplay.js';

const batchSize = 8;
const noRows: string[] = [];

/** Search the same rendered Markdown, code and expanded details as a short chat.
 * Only counts survive unmount. A jump remounts the row before resolving its Range. */
export function useChatFindRows(
  items: ChatDisplayItem[],
  contentRef: RefObject<HTMLDivElement | null>,
  open: boolean,
  messageId?: string,
) {
  const counts = useRef(new WeakMap<ChatDisplayItem, { query: string; count: number }>());
  const [batch, setBatch] = useState(noRows);
  const [requested, setRequested] = useState<string>();
  const frame = useRef<number>();
  const cancel = useCallback(() => {
    if (frame.current !== undefined) window.cancelAnimationFrame(frame.current);
    frame.current = undefined;
  }, []);
  useLayoutEffect(() => {
    if (!open) {
      setBatch(noRows);
      setRequested(undefined);
      counts.current = new WeakMap();
    }
    return cancel;
  }, [cancel, open]);

  const projectMatches = useCallback<ContentFindProjection>((matches, query, selectFirst) => {
    cancel();
    const root = contentRef.current;
    if (!root || !query) {
      if (batch.length) setBatch(noRows);
      return matches;
    }

    const mounted = new Map<HTMLElement, ContentFindMatch[]>();
    for (const row of root.querySelectorAll<HTMLElement>('.chat-transcript-row')) mounted.set(row, []);
    const extra: ContentFindMatch[] = [];
    for (const match of matches) {
      let parent: HTMLElement | null = match.element;
      while (parent && parent !== root && !mounted.has(parent)) parent = composedParent(parent);
      const row = parent && mounted.get(parent);
      (row ?? extra).push(match);
    }
    const visible = new Map<ChatDisplayItem, ContentFindMatch[]>();
    for (const [row, ranges] of mounted) {
      const item = items[Number(row.dataset.index)];
      if (!item) continue;
      visible.set(item, ranges);
      counts.current.set(item, { query, count: ranges.length });
    }

    const next: string[] = [];
    const result: ContentFindMatch[] = [];
    for (const item of items) {
      const cached = counts.current.get(item);
      if (cached?.query !== query) {
        if (next.length < batchSize) next.push(chatDisplayItemRenderKey(item));
        // A mounted tail hit is not necessarily the first in document order.
        // Once selected, keep that occurrence even when earlier pages arrive.
        if (selectFirst && !result.length && next.length === batchSize) break;
        continue;
      }
      if (!cached.count || (selectFirst && next.length && !result.length)) continue;
      const id = chatDisplayItemRenderKey(item);
      const ranges = visible.get(item);
      for (let i = 0; i < cached.count; i++) {
        const key = `${id}:match:${i}`;
        // A hit can be visible only because its scan batch is mounted. Pin
        // every explicit selection before the next batch replaces that row.
        const match = ranges?.[i];
        result.push({
          key, element: match?.element ?? root,
          getRanges: match?.getRanges ?? (() => []),
          reveal: requested === id ? undefined : () => setRequested(id),
        });
      }
    }
    if (next.length || batch.length) {
      frame.current = window.requestAnimationFrame(() => startTransition(() => setBatch(next.length ? next : noRows)));
    }
    return selectFirst && next.length && !result.length ? [] : result.concat(extra);
  }, [batch, cancel, contentRef, items, requested]);

  const targetKey = useMemo(() => {
    if (!open || !messageId) return undefined;
    const target = items.find((item) => 'messageIds' in item
      ? item.messageIds.includes(messageId) : item.message.id === messageId);
    return target && chatDisplayItemRenderKey(target);
  }, [items, messageId, open]);
  const pins = useMemo(() => open ? [...batch, requested, targetKey] : undefined, [batch, open, requested, targetKey]);
  return { projectMatches, targetKey, scanning: batch.length > 0, pins };
}
