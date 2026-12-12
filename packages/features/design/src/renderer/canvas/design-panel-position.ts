import { useLayoutEffect, useRef, useState } from 'react';
import type { DesignToolbarPosition } from '../context/design-canvas-settings.js';

/** Viewport pixels between a floating design panel and its owner's outer edge. */
export const designPanelGap = 6;

const placements = { side: 'rightTop', top: 'bottomLeft', bottom: 'topLeft' } as const;
export type DesignToolPopoverPlacement = (typeof placements)[DesignToolbarPosition];

export function designToolPopoverPosition(position: DesignToolbarPosition) {
  return { placement: placements[position], menuOffset: 8 } as const;
}

export function useDesignToolWindowOffset(placement: DesignToolPopoverPlacement, docked: boolean) {
  const triggerRef = useRef<HTMLElement>(null);
  const [sideOffset, setSideOffset] = useState(designPanelGap);

  useLayoutEffect(() => {
    if (!docked) return;
    const trigger = triggerRef.current;
    const toolbar = trigger?.closest('.design-tools');
    if (!trigger || !toolbar) return;
    // Keep the trigger mounted for repeat clicks and focus restoration. Include its inset to clear the toolbar edge.
    const measure = () => {
      const button = trigger.getBoundingClientRect();
      const bar = toolbar.getBoundingClientRect();
      const inset = {
        rightTop: bar.right - button.right,
        bottomLeft: bar.bottom - button.bottom,
        topLeft: button.top - bar.top,
      };
      setSideOffset(designPanelGap + inset[placement]);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(toolbar);
    observer.observe(trigger.ownerDocument.body); // The body resizes when the app's UI density changes.
    return () => observer.disconnect();
  }, [docked, placement]);

  return { triggerRef, sideOffset };
}
