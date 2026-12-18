import type { DesignConversation } from '@setsuna-desktop/feature-design/contracts';
import { Button } from '@setsuna-desktop/renderer-ui';
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual';
import { ChevronRight, History, MessageCircle } from 'lucide-react';
import { useCallback, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { useI18n } from '../../shared/i18n/I18nProvider.js';

const virtualThreshold = 40;
const rowGap = 3;
const sectionGap = 8;

export function DesignChatHistory({ history, selected, fullscreen, busy, disabled, onOpen, archiveButton }: {
  history: readonly DesignConversation[];
  selected: string | null | undefined;
  fullscreen: boolean;
  busy: boolean;
  disabled: boolean;
  onOpen(id: string): void;
  archiveButton: ReactNode;
}) {
  const { t } = useI18n();
  const viewport = useRef<HTMLDivElement>(null);
  const { rows, legacyStart } = useMemo(() => {
    const current: DesignConversation[] = [];
    const legacy: DesignConversation[] = [];
    for (const chat of history) (chat.legacy ? legacy : current).push(chat);
    return { rows: current.concat(legacy), legacyStart: current.length };
  }, [history]);
  const activeIndex = useMemo(() => rows.findIndex(({ id }) => id === selected), [rows, selected]);
  const getItemKey = useCallback((index: number) => rows[index].id, [rows]);
  // Keep the focused button mounted so scrolling back to it cannot trigger autoFocus again.
  const rangeExtractor = useCallback((range: Range) => {
    const indices = defaultRangeExtractor(range);
    if (activeIndex >= 0 && activeIndex < indices[0]) indices.unshift(activeIndex);
    else if (activeIndex > indices[indices.length - 1]) indices.push(activeIndex);
    return indices;
  }, [activeIndex]);
  const virtual = rows.length > virtualThreshold;
  // Both modes use single-line buttons. Include the extra gap before the legacy group.
  const rowHeight = fullscreen ? 34 : 38;
  const groupEnd = legacyStart < rows.length ? legacyStart - 1 : -1;
  const list = useVirtualizer<HTMLDivElement, HTMLLIElement, string>({
    enabled: virtual, count: rows.length, getScrollElement: () => viewport.current,
    getItemKey, rangeExtractor, overscan: 5, gap: rowGap,
    estimateSize: (index) => rowHeight + (index === groupEnd ? sectionGap - rowGap : 0),
  });
  const items = virtual ? list.getVirtualItems() : rows.map((_, index) => ({ index, start: 0 }));
  const measured = virtual && items.length > 0;
  useLayoutEffect(() => {
    if (measured && activeIndex >= 0) list.scrollToIndex(activeIndex, { align: 'auto' });
  }, [activeIndex, list, measured, selected]);

  const runningIndicator = <span className="design-chat-sidebar__running" title={t('sidebar.chatRunning')} aria-hidden="true">
    <span className="sd-spinner" />
  </span>;
  const current: ReactNode[] = [];
  const legacyRows: ReactNode[] = [];
  for (const { index, start } of items) {
    const { id, title, legacy } = rows[index];
    const active = id === selected;
    const running = active && busy;
    const Icon = legacy ? History : MessageCircle;
    const group = legacy ? legacyRows : current;
    group.push(<li className="design-chat-sidebar__row" key={id} style={virtual ? { top: start } : undefined}
      aria-posinset={index + 1 - (legacy ? legacyStart : 0)} aria-setsize={legacy ? rows.length - legacyStart : legacyStart}>
      <Button className="design-chat-sidebar__entry" variant="ghost" size="small" title={title}
        aria-current={active ? 'true' : undefined} aria-busy={running || undefined} icon={<Icon size={15} aria-hidden="true" />}
        autoFocus={!fullscreen && active} disabled={disabled && (fullscreen || !active)} onClick={() => onOpen(id)}>
        <span className="design-chat-sidebar__label">{title}</span>
        {!fullscreen && (running ? runningIndicator : <ChevronRight size={15} aria-hidden="true" />)}
      </Button>
      {fullscreen && active && (running ? runningIndicator : archiveButton)}
    </li>);
  }

  return <div ref={viewport} className="design-chat-sidebar__conversations design-panel-scroll">
    <div className={virtual ? 'design-chat-sidebar__window' : undefined} style={virtual ? { height: list.getTotalSize() } : undefined}>
      {current.length > 0 && <ul>{current}</ul>}
      {legacyRows.length > 0 && <ul aria-label={t('feature.design.chat.legacy')}>{legacyRows}</ul>}
    </div>
  </div>;
}
