import { memo, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from 'react';
import { useI18n } from '../../../../shared/i18n/I18nProvider.js';
import type { ChatMessageNavigationItem } from './chatMessageNavigation.js';
import { useChatMessageRail, useChatRailWindow, type ChatVirtualNavigation } from './useChatMessageRail.js';

/** Message ticks and previews share the viewport's coordinates; no floating portal is needed. */
export const ChatMessageRail = memo(function ChatMessageRail({ items, navigation, scrollRef, contentRef, onScrollToOffset, onScrollToBottom }: {
  items: ChatMessageNavigationItem[];
  navigation?: ChatVirtualNavigation;
  scrollRef: RefObject<HTMLDivElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
  onScrollToOffset: (top: number, behavior?: ScrollBehavior) => void;
  onScrollToBottom: () => void;
}) {
  const { t } = useI18n();
  const { layout, messageOffset } = useChatMessageRail({ items, position: navigation?.position, scrollRef, contentRef });
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const focusRef = useRef<HTMLButtonElement>(null);
  const previewId = useId();
  const hoveredIndex = hoveredId ? items.findIndex((item) => item.id === hoveredId) : -1;
  const focusedIndex = focusedId ? items.findIndex((item) => item.id === focusedId) : -1;
  const activeIndex = Math.min(layout.activeIndex, items.length - 1);
  const tabIndex = focusedIndex < 0 ? activeIndex : focusedIndex;
  const visible = layout.visible && items.length >= 2;
  const rail = useChatRailWindow(visible ? items.length : 0, layout.height, tabIndex, hoveredIndex >= 0);

  useEffect(() => {
    if (visible) return;
    setHoveredId(null);
    setFocusedId(null);
  }, [visible]);
  // Home and End can target a mark that didn't exist before this render.
  useLayoutEffect(() => {
    if (focusedIndex >= 0) focusRef.current?.focus({ preventScroll: true });
  }, [focusedIndex]);

  if (!visible) return null;
  const inset = (layout.height - rail.height) / 2;
  const previewIndex = hoveredIndex < 0 ? focusedIndex : hoveredIndex;
  const previewCenter = (previewIndex + 0.5) * rail.step - rail.top;
  const preview = previewCenter >= 0 && previewCenter <= rail.height ? items[previewIndex] : undefined;
  const previewTop = Math.max(8, Math.min(layout.height - 88, inset + previewCenter - 40));
  // Snap filled strokes to device pixels at fractional window zoom.
  const tickHeight = Math.max(1, Math.round(2 * layout.pixelScale)) / layout.pixelScale;
  const roleLabel = (item: ChatMessageNavigationItem) => t(item.role === 'user' ? 'chat.navigation.user' : 'chat.navigation.assistant');

  const jump = (index: number) => {
    if (index === items.length - 1) return onScrollToBottom();
    const { id } = items[index];
    const viewport = scrollRef.current;
    if (!viewport) return;
    const top = messageOffset(id);
    if (top !== null && (!navigation || Math.abs(top - viewport.scrollTop) <= viewport.clientHeight)) {
      return onScrollToOffset(top);
    }
    if (!navigation) return;
    // Even pinned rows can be separated by unmeasured history. Leave follow
    // before an index jump and align against the actual bubble when it settles.
    onScrollToOffset(viewport.scrollTop, 'auto');
    navigation.scrollTo(id, () => {
      const measured = messageOffset(id);
      if (measured !== null) onScrollToOffset(measured, 'auto');
    });
  };

  const moveFocus = (event: KeyboardEvent<HTMLElement>, index: number) => {
    if (event.key === 'Escape') {
      setHoveredId(null);
      setFocusedId(null);
      return;
    }
    let next: number;
    if (event.key === 'ArrowDown') next = Math.min(items.length - 1, index + 1);
    else if (event.key === 'ArrowUp') next = Math.max(0, index - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else return;
    event.preventDefault();
    setHoveredId(null);
    setFocusedId(items[next].id);
  };

  return (
    <div className="chat-message-rail" style={{ top: layout.top, height: layout.height }}>
      <nav
        ref={rail.scrollerRef}
        aria-label={t('chat.navigation.label')}
        className="chat-message-rail__ticks"
        style={{
          height: rail.height,
          '--chat-rail-fade-top': `${rail.fadeTop}px`,
          '--chat-rail-fade-bottom': `${rail.fadeBottom}px`,
        } as CSSProperties}
        onScroll={(event) => rail.setOffset(event.currentTarget.scrollTop)}
        onPointerLeave={() => setHoveredId(null)}
      >
        <div className="chat-message-rail__track" style={{ height: rail.total }}>
          {rail.indices.map((index) => {
            const item = items[index];
            const active = index === activeIndex;
            const distance = preview ? Math.abs(index - previewIndex) : Infinity;
            const length = distance === 0 ? 24 : active ? 18 : distance === 1 ? 16 : distance === 2 ? 12 : 9;
            const coverage = Math.max(0, Math.min(1, index + 1 - layout.readingStart, layout.readingEnd - index));
            const highlight = active ? 1 : coverage * 0.55;
            const top = index * rail.step;
            const pixelTop = layout.pixelTop + (inset + top - rail.top) * layout.pixelScale;
            const strokeTop = Math.round(pixelTop + (rail.step - tickHeight) * layout.pixelScale / 2);
            return (
              <button
                key={item.id}
                ref={index === tabIndex ? focusRef : undefined}
                className="chat-message-rail__tick"
                style={{ top, height: rail.step }}
                type="button"
                aria-label={t('chat.navigation.jump', { index: index + 1, role: roleLabel(item), text: item.label || roleLabel(item) })}
                aria-current={active ? 'location' : undefined}
                aria-describedby={distance === 0 ? previewId : undefined}
                tabIndex={index === tabIndex ? 0 : -1}
                onPointerEnter={() => setHoveredId(item.id)}
                onPointerDown={(event) => {
                  // Only keyboard navigation should retain a preview after the pointer leaves.
                  event.preventDefault();
                  setFocusedId(null);
                }}
                onFocus={() => setFocusedId(item.id)}
                onBlur={() => setFocusedId(null)}
                onKeyDown={(event) => moveFocus(event, index)}
                onClick={() => jump(index)}
              >
                <span style={{
                  '--chat-rail-highlight': `${highlight * 100}%`,
                  top: (strokeTop - pixelTop) / layout.pixelScale,
                  height: tickHeight,
                  transform: `scaleX(${length / 24})`,
                  opacity: active ? 1 : distance === 0 ? 0.85 : 0.3 + 0.28 * coverage,
                } as CSSProperties} />
              </button>
            );
          })}
        </div>
      </nav>
      {preview ? (
        <div id={previewId} role="tooltip" className="chat-message-rail__preview" style={{ top: previewTop, width: Math.min(256, layout.width - 48) }}>
          <strong>{preview.label || roleLabel(preview)}</strong>
          <p>{preview.description || roleLabel(preview)}</p>
        </div>
      ) : null}
    </div>
  );
});
