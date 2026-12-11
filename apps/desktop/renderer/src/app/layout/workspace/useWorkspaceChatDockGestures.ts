import { trackPointerDrag } from '@setsuna-desktop/renderer-ui/pointer-drag';
import { useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { pageScaleInverse } from '../../../shared/lib/zoomedPortalPosition.js';
import { dockPlacementForDrag, type DockPlacement, type DockResizeEdge } from './workspaceChatDockGeometry.js';

function placeDock(area: HTMLElement, placement: DockPlacement) {
  area.style.setProperty('--dock-x', `${placement.x * 100}%`);
  area.style.setProperty('--dock-y', `${placement.y * 100}%`);
  for (const dimension of ['width', 'height'] as const) {
    const size = placement[dimension];
    if (size === undefined) area.style.removeProperty(`--dock-${dimension}`);
    else area.style.setProperty(`--dock-${dimension}`, `${size}px`);
  }
}

export function useWorkspaceChatDockGestures(mode: 'open' | 'closed' | undefined) {
  const areaRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const placement = useRef<DockPlacement>({ x: 1, y: 1 });
  const tracking = useRef<AbortController | null>(null);
  const draggedLauncher = useRef(false);

  useLayoutEffect(() => {
    const area = areaRef.current;
    return () => {
      tracking.current?.abort();
      if (area) placeDock(area, placement.current);
    };
  }, [mode]);

  function start(event: ReactPointerEvent<HTMLElement>, edge?: DockResizeEdge) {
    const area = areaRef.current;
    const handle = event.currentTarget;
    const surface = mode === 'closed' ? handle : panelRef.current;
    if (!area || !surface || !mode || !event.isPrimary || event.button !== 0 || tracking.current) return;
    event.preventDefault();
    draggedLauncher.current = false;
    const controller = new AbortController();
    tracking.current = controller;
    area.dataset.gesture = edge ? 'resize' : 'move';
    const scale = pageScaleInverse();
    const bounds = area.getBoundingClientRect();
    const rect = surface.getBoundingClientRect();
    const initial = {
      x: (rect.left - bounds.left) * scale, y: (rect.top - bounds.top) * scale,
      width: rect.width * scale, height: rect.height * scale,
    };
    const available = { width: bounds.width * scale, height: bounds.height * scale };
    const origin = { x: event.clientX, y: event.clientY };
    let moved = false;
    const update = (pointer: PointerEvent, commit: boolean) => {
      const delta = { x: (pointer.clientX - origin.x) * scale, y: (pointer.clientY - origin.y) * scale };
      if (!moved && Math.hypot(delta.x, delta.y) < 4) return;
      moved = true;
      draggedLauncher.current = mode === 'closed';
      const next = dockPlacementForDrag(initial, available, delta, placement.current, edge, commit);
      if (commit) placement.current = next;
      // The editor and transcript stay mounted without rendering them for every pointer sample.
      placeDock(area, next);
    };
    controller.signal.addEventListener('abort', () => {
      tracking.current = null;
      delete area.dataset.gesture;
    }, { once: true });
    trackPointerDrag(handle, event.nativeEvent, controller, {
      move: pointer => update(pointer, false),
      finish: pointer => update(pointer, true),
      cancel: () => placeDock(area, placement.current),
    });
  }

  return { areaRef, panelRef, start, isDragClick: (detail: number) => detail > 0 && draggedLauncher.current };
}
