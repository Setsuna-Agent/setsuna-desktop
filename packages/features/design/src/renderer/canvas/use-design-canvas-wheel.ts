import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { Point } from '../design-geometry.js';
import { toCanvasScreen } from '../use-design-canvas-gestures.js';

export function useDesignCanvasWheel(surface: RefObject<HTMLElement>, navigate: (event: WheelEvent, pointer: Point) => void) {
  const handler = useRef(navigate);
  useLayoutEffect(() => { handler.current = navigate; }, [navigate]);
  useLayoutEffect(() => {
    const element = surface.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      if (event.target instanceof HTMLTextAreaElement) return;
      event.preventDefault();
      if (!event.buttons) handler.current(event, toCanvasScreen(element, { x: event.clientX, y: event.clientY }));
    };
    // Both Konva and the annotation overlay bubble here. Native listeners can cancel browser zoom.
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [surface]);
}
