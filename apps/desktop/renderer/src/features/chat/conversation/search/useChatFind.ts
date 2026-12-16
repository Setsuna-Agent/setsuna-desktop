import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { useContentFind, type ContentFindProjection } from '../../../../shared/find/useContentFind.js';
import { composedParent } from '../../../../shared/find/revealContentFindRange.js';
import { pageScaleInverse } from '../../../../shared/lib/zoomedPortalPosition.js';
import { chatMessageAnchorTop, chatViewportTopInset, findChatMessageAnchorTarget } from '../chatHistoryScrollAnchor.js';

export function useChatFind({ contentRef, scrollRef, onScrollToOffset, initialQuery, targetKey, messageId, projectMatches }: {
  projectMatches?: ContentFindProjection;
  initialQuery?: string;
  targetKey?: string;
  messageId?: string;
  contentRef: RefObject<HTMLDivElement | null>;
  scrollRef: RefObject<HTMLDivElement | null>;
  onScrollToOffset(top: number, behavior: ScrollBehavior): void;
}) {
  const positioned = useRef(false);
  const onRevealRange = useCallback((range: Range) => {
    const viewport = scrollRef.current;
    if (!viewport) return;
    positioned.current = true;
    const rect = range.getBoundingClientRect();
    const top = viewport.scrollTop + (rect.top - viewport.getBoundingClientRect().top) * pageScaleInverse();
    onScrollToOffset(Math.max(0, top - viewport.clientHeight / 2), 'auto');
    let element = range.startContainer.parentElement;
    while (element && element !== viewport) {
      const bounds = element.getBoundingClientRect();
      if (element.scrollWidth > element.clientWidth && (rect.left < bounds.left || rect.right > bounds.right)) {
        element.scrollLeft += (rect.left - bounds.left) * pageScaleInverse() - element.clientWidth / 2;
      }
      element = composedParent(element);
    }
  }, [onScrollToOffset, scrollRef]);
  const initialMatch = useCallback((element: HTMLElement) => {
    let current: HTMLElement | null = element;
    while (current && current !== contentRef.current) {
      // Several assistant messages can share a row. Prefer the segment when available.
      if (current.dataset.segmentId) return current.dataset.segmentId === messageId;
      if (current.dataset.messageId) return current.dataset.messageId === targetKey;
      current = composedParent(current);
    }
    return false;
  }, [contentRef, messageId, targetKey]);
  const find = useContentFind({ contentRef, onRevealRange, initialQuery, projectMatches, initialMatch: messageId ? initialMatch : undefined });

  // Markdown syntax can match the stored message without appearing in rendered text.
  // In that case reveal the message itself, without selecting a duplicate elsewhere.
  useLayoutEffect(() => {
    const viewport = scrollRef.current;
    if (!targetKey || !viewport || positioned.current) return;
    const offset = Math.max(8, chatViewportTopInset(viewport));
    const row = findChatMessageAnchorTarget(viewport, { id: targetKey, offset });
    if (!row) return;
    positioned.current = true;
    onScrollToOffset(Math.max(0, chatMessageAnchorTop(viewport, row, offset)), 'auto');
  }, [onScrollToOffset, scrollRef, targetKey]);

  // Opening find explicitly leaves streaming follow, even before a query matches.
  useEffect(() => {
    const viewport = scrollRef.current;
    if (viewport) onScrollToOffset(viewport.scrollTop, 'auto');
  }, [onScrollToOffset, scrollRef]);

  return find;
}
