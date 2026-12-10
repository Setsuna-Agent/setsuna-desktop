import { useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { trackPointerDrag } from '@setsuna-desktop/renderer-ui/pointer-drag';
import type { Point } from '../design-geometry.js';
import { toCanvasScreen } from '../use-design-canvas-gestures.js';

type Press = Readonly<{ controller: AbortController; revision: string; scale: number }>;

export function useDesignAnnotationDrag(
  surface: RefObject<HTMLDivElement>, revision: string, scale: number, enabled: boolean, onDrop: (delta: Point) => void,
) {
  const press = useRef<Press>();
  const finish = useRef(onDrop);
  const [delta, setDelta] = useState<Point>();

  useLayoutEffect(() => {
    finish.current = onDrop;
    const active = press.current;
    if (active && (!enabled || active.revision !== revision || active.scale !== scale)) reset();
  });
  useLayoutEffect(() => () => press.current?.controller.abort(), []);

  function reset() {
    press.current?.controller.abort();
    press.current = undefined;
    setDelta(undefined);
  }

  function onPointerDown(event: PointerEvent<HTMLButtonElement>) {
    const element = surface.current;
    if (!enabled || event.button !== 0 || press.current || !element) return;
    const controller = new AbortController();
    press.current = { controller, revision, scale };
    const start = toCanvasScreen(element, { x: event.clientX, y: event.clientY });
    const movement = (input: MouseEvent): Point | undefined => {
      const position = toCanvasScreen(element, { x: input.clientX, y: input.clientY });
      const x = position.x - start.x;
      const y = position.y - start.y;
      return Math.hypot(x, y) >= 3 ? { x: x / scale, y: y / scale } : undefined;
    };
    trackPointerDrag(event.currentTarget, event.nativeEvent, controller, {
      move: (input) => setDelta(movement(input)),
      finish(input) {
        const result = movement(input);
        reset();
        if (result) finish.current(result);
      },
      cancel: reset,
    });
  }

  return { delta, onPointerDown };
}
