import { useNativeDragPreview } from '@setsuna-desktop/renderer-ui';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { IconButton } from '../../shared/ui/primitives.js';
import { useSidebarOrder } from './SidebarOrderProvider.js';
import { useSidebarReorder } from './useSidebarReorder.js';

// One shortcut with its insets and both scroll arrows.
const MIN_SCROLL_RAIL_WIDTH = 69;

export function SidebarNavigationFooter({ items, menu, dragHandle, inTitlebar = false }: {
  items: readonly { id: string; button: ReactNode }[];
  menu: ReactNode;
  dragHandle?: ReactNode;
  inTitlebar?: boolean;
}) {
  const { t } = useI18n();
  const order = useSidebarOrder('navigation-shortcuts', items);
  const reorder = useSidebarReorder(order.items.map((item) => item.id), order.move, 'horizontal');
  const dragPreview = useNativeDragPreview();
  const railRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const itemsRef = reorder.rootRef;
  const edgeDirection = useRef(0);
  const viewportId = useId();
  const [edges, setEdges] = useState({ overflow: false, left: false, right: false, compact: false });

  const measure = useCallback(() => {
    const rail = railRef.current;
    const viewport = viewportRef.current;
    const items = itemsRef.current;
    if (!rail || !viewport || !items) return;
    // Measure against the whole rail so adding arrows cannot keep them visible once the icons fit.
    const overflow = items.offsetWidth > rail.clientWidth;
    const max = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
    const rtl = getComputedStyle(viewport).direction === 'rtl';
    const position = rtl ? max + viewport.scrollLeft : viewport.scrollLeft;
    const compact = inTitlebar && overflow && rail.clientWidth < MIN_SCROLL_RAIL_WIDTH;
    const next = { overflow: overflow && !compact, left: position > 0.5, right: position < max - 0.5, compact };
    setEdges((previous) => previous.overflow === next.overflow && previous.left === next.left && previous.right === next.right && previous.compact === compact
      ? previous
      : next);
  }, [inTitlebar, itemsRef]);

  useLayoutEffect(() => {
    const rail = railRef.current;
    const viewport = viewportRef.current;
    const items = itemsRef.current;
    if (!rail || !viewport || !items) return;
    const observer = new ResizeObserver(measure);
    observer.observe(rail);
    observer.observe(viewport);
    observer.observe(items);
    measure();
    return () => observer.disconnect();
  }, [itemsRef, measure]);

  useEffect(() => {
    if (!reorder.dragging) return;
    let frame = 0;
    const scrollDuringDrag = () => {
      const viewport = viewportRef.current;
      if (viewport && edgeDirection.current) viewport.scrollLeft += edgeDirection.current * 4;
      frame = requestAnimationFrame(scrollDuringDrag);
    };
    frame = requestAnimationFrame(scrollDuringDrag);
    return () => { cancelAnimationFrame(frame); edgeDirection.current = 0; };
  }, [reorder.dragging]);

  const scroll = (direction: -1 | 1) => {
    const viewport = viewportRef.current;
    const first = itemsRef.current?.firstElementChild;
    if (!viewport || !(first instanceof HTMLElement)) return;
    viewport.scrollBy({
      left: direction * first.offsetWidth,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  };

  return <nav className={`app-navigation__shortcuts${inTitlebar ? ' app-navigation__shortcuts--titlebar' : ''}`} aria-label={t('sidebar.switchApps')}>
    {dragHandle}
    <div className="app-navigation__pinned-rail" ref={railRef} data-compact={edges.compact || undefined}
      onDragOverCapture={(event) => {
        if (!reorder.dragging || !edges.overflow || !viewportRef.current) return;
        const { left, right } = viewportRef.current.getBoundingClientRect();
        edgeDirection.current = event.clientX < left + 8 ? -1 : event.clientX > right - 8 ? 1 : 0;
        if (edgeDirection.current) event.preventDefault();
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) edgeDirection.current = 0;
      }}>
      {edges.overflow ? (
        <IconButton label={t('sidebar.scrollShortcutsLeft')} aria-controls={viewportId} disabled={!edges.left}
          className="app-shell-icon-control app-navigation__scroll" onClick={() => scroll(-1)}>
          <ChevronLeft size={14} aria-hidden="true" />
        </IconButton>
      ) : null}
      <div className="app-navigation__pinned" id={viewportId} ref={viewportRef} onScroll={measure}>
        <div className="app-navigation__pinned-items sidebar-reorder-list" ref={itemsRef}>
          {order.items.map(({ id, button }) => (
            <div key={id} className="app-navigation__pinned-item" {...reorder.rowProps(id)}
              draggable={order.items.length > 1} onDragStart={(event) => {
                reorder.start(event, id);
                dragPreview.start(event);
              }} onDragEnd={() => { dragPreview.end(); reorder.end(); }}>
              {button}
            </div>
          ))}
        </div>
      </div>
      {edges.overflow ? (
        <IconButton label={t('sidebar.scrollShortcutsRight')} aria-controls={viewportId} disabled={!edges.right}
          className="app-shell-icon-control app-navigation__scroll" onClick={() => scroll(1)}>
          <ChevronRight size={14} aria-hidden="true" />
        </IconButton>
      ) : null}
    </div>
    {menu}
  </nav>;
}
