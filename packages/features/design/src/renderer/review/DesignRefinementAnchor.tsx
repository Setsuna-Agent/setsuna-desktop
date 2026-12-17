import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { intersectBounds, type Bounds } from '../design-geometry.js';
import type { CanvasViewport } from '../use-design-canvas-gestures.js';
import './design-refinement.css';

export type RefinementAnchor = {
  bounds?: Bounds | null;
  viewport: CanvasViewport;
  size: Pick<Bounds, 'width' | 'height'>;
  workArea: RefObject<HTMLDivElement>;
};

type Measurements = { area: Bounds; width: number; height: number };

function position({ bounds, viewport, size }: RefinementAnchor, { area, width, height }: Measurements) {
  if (!bounds) return;
  const { scale } = viewport;
  // A layer can still be visible beside a toolbar. Only the controls must fit inside the work area.
  const target = intersectBounds({ x: 0, y: 0, ...size }, {
    x: viewport.x + bounds.x * scale, y: viewport.y + bounds.y * scale,
    width: bounds.width * scale, height: bounds.height * scale,
  });
  if (!target) return;

  const gap = 14;
  const x = target.x - area.x;
  const y = target.y - area.y;
  const left = Math.max(0, Math.min(x + (target.width - width) / 2, area.width - width));
  const below = Math.max(0, y + target.height + gap);
  if (below + height <= area.height) return { left, top: below, origin: 'top' };
  const above = Math.min(area.height - height, y - height - 34); // Clear the rotation handle.
  if (above >= 0) return { left, top: above, origin: 'bottom' };

  const top = Math.max(0, Math.min(y + (target.height - height) / 2, area.height - height));
  const right = Math.max(0, x + target.width + gap);
  if (right + width <= area.width) return { left: right, top, origin: 'left' };
  if (x >= width + gap) return { left: Math.min(area.width - width, x - width - gap), top, origin: 'right' };
  // A fitted board can fill the work area. Stay inside its bottom edge, clear of the resize handle.
  const inside = y + target.height - height - gap;
  if (inside >= y + gap) return { left, top: Math.max(0, Math.min(inside, area.height - height)), origin: 'bottom' };
  return y > area.height - y - target.height
    ? { left, top: 0, origin: 'bottom' }
    : { left, top: Math.max(0, area.height - height), origin: 'top' };
}

export function DesignRefinementAnchor({ open, children, ...anchor }: RefinementAnchor & {
  open: boolean;
  children: ReactNode;
}) {
  const { workArea } = anchor;
  const space = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [measurements, setMeasurements] = useState<Measurements>();

  useLayoutEffect(() => {
    const canvas = workArea.current;
    const slot = space.current;
    const content = panel.current;
    if (!canvas || !slot || !content) return;
    // The slot excludes the board toolbar. Pan and zoom only project the target, without reading layout.
    const measure = () => setMeasurements({
      area: { x: canvas.offsetLeft, y: canvas.offsetTop, width: slot.clientWidth, height: slot.clientHeight },
      width: content.offsetWidth, height: content.offsetHeight,
    });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(slot);
    observer.observe(content);
    return () => observer.disconnect();
  }, [workArea, open]);

  const placement = measurements && position(anchor, measurements);
  return <div className="design-refine-space" ref={space}>
    <div ref={panel} className="design-refine-anchor" style={placement
      ? { left: placement.left, top: placement.top, transformOrigin: placement.origin }
      : { visibility: 'hidden' }}>
      {children}
    </div>
  </div>;
}
