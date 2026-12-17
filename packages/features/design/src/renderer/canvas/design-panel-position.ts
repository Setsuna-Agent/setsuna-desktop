import { useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import type { Popover } from '@setsuna-desktop/renderer-ui';
import type { DesignToolbarPosition } from '../context/design-canvas-settings.js';

/** Viewport pixels between a floating design panel and its owner's outer edge. */
export const designPanelGap = 6;

export const designToolPlacements = { side: 'rightTop', top: 'bottomLeft', bottom: 'topLeft' } as const;
export type DesignToolPopoverPlacement = (typeof designToolPlacements)[DesignToolbarPosition];
export type DesignPopoverAnchor = Pick<ComponentProps<typeof Popover>, 'placement' | 'sideOffset' | 'getAnchorRect'>;
type ToolbarPlacement = DesignToolPopoverPlacement | 'top' | 'topRight' | 'bottomRight';

export function useDesignToolbarPopover(placement: ToolbarPlacement, open: boolean) {
  const ref = useRef<HTMLElement>(null);
  const [sideOffset, setSideOffset] = useState(designPanelGap);

  useLayoutEffect(() => {
    if (!open) return;
    const trigger = ref.current;
    const toolbar = trigger?.closest('[data-design-toolbar]');
    if (!trigger || !toolbar) return;
    // Keep the real trigger mounted for clicks and focus. The portal counts from the button in viewport pixels.
    const measure = () => {
      const button = trigger.getBoundingClientRect();
      const bar = toolbar.getBoundingClientRect();
      const inset = placement === 'rightTop' ? bar.right - button.right
        : placement.startsWith('top') ? button.top - bar.top : bar.bottom - button.bottom;
      setSideOffset(designPanelGap + inset);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(toolbar);
    observer.observe(trigger);
    observer.observe(trigger.ownerDocument.body); // The body resizes when the app's UI density changes.
    return () => observer.disconnect();
  }, [open, placement]);

  return { ref, placement, open, sideOffset };
}

export function useDesignToolbarMenu(placement: ToolbarPlacement) {
  const [open, onOpenChange] = useState(false);
  const { ref, sideOffset } = useDesignToolbarPopover(placement, open);
  return { ref, placement, open, onOpenChange, align: { offset: [0, sideOffset] } };
}
