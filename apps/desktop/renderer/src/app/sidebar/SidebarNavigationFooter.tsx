import { SegmentedControlTrack, useNativeDragPreview } from '@setsuna-desktop/renderer-ui';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { IconButton } from '../../shared/ui/primitives.js';
import { useSidebarOrder } from './SidebarOrderProvider.js';
import { useSidebarReorder } from './useSidebarReorder.js';

export function SidebarNavigationFooter({ items, menu }: {
  items: readonly { id: string; fixed?: boolean; current?: boolean; button: ReactNode }[];
  menu: ReactNode;
}) {
  const { t } = useI18n();
  const fixedItems = items.filter((item) => item.fixed);
  const movableItems = items.filter((item) => !item.fixed);
  const order = useSidebarOrder('navigation-shortcuts', movableItems);
  const reorder = useSidebarReorder(order.items.map((item) => item.id), order.move, 'horizontal');
  // The drag preview moves shortcuts before their new order is committed.
  const selectedIndex = reorder.dragging ? -1 : [...fixedItems, ...order.items].findIndex((item) => item.current);
  const dragPreview = useNativeDragPreview();
  const railRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const itemsRef = reorder.rootRef;
  const edgeDirection = useRef(0);
  const viewportId = useId();
  const [edges, setEdges] = useState({ overflow: false, left: false, right: false });
  // The expanded sidebar fits five shortcuts. Ignore its temporary width while opening.
  const canOverflow = items.length > 5;

  const measure = useCallback(() => {
    const rail = railRef.current;
    const viewport = viewportRef.current;
    const items = itemsRef.current;
    if (!rail || !viewport || !items) return;
    // Measure against the whole rail so adding arrows cannot keep them visible once the icons fit.
    const overflow = canOverflow && items.offsetWidth > rail.clientWidth;
    const max = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
    const rtl = getComputedStyle(viewport).direction === 'rtl';
    const position = rtl ? max + viewport.scrollLeft : viewport.scrollLeft;
    const next = { overflow, left: position > 0.5, right: position < max - 0.5 };
    setEdges((previous) => previous.overflow === next.overflow && previous.left === next.left && previous.right === next.right
      ? previous
      : next);
  }, [canOverflow, itemsRef]);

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
    const next = first.nextElementSibling;
    const step = next instanceof HTMLElement ? Math.abs(next.offsetLeft - first.offsetLeft) : first.offsetWidth;
    viewport.scrollBy({
      left: direction * step,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  };

  return <nav className="app-navigation__shortcuts" aria-label={t('sidebar.switchApps')}>
    <div className="app-navigation__pinned-rail" ref={railRef}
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
        <SegmentedControlTrack ref={itemsRef} className="app-navigation__pinned-items sidebar-reorder-list"
          count={items.length} selectedIndex={selectedIndex}>
          {fixedItems.map(({ id, button }) => (
            <div key={id} className="app-navigation__pinned-item">
              {button}
            </div>
          ))}
          {order.items.map(({ id, button }) => (
            <div key={id} className="app-navigation__pinned-item" {...reorder.rowProps(id)}
              draggable={order.items.length > 1} onDragStart={(event) => {
                reorder.start(event, id);
                dragPreview.start(event);
              }} onDragEnd={() => { dragPreview.end(); reorder.end(); }}>
              {button}
            </div>
          ))}
        </SegmentedControlTrack>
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
