import { useLayoutEffect, useState } from 'react';
import type { Bounds } from '../design-geometry.js';

type Size = Pick<Bounds, 'width' | 'height'>;

export function useCanvasSize(surface: React.RefObject<HTMLDivElement>, enabled = true): Size {
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = surface.current;
    if (!enabled || !element) return;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element;
      setSize((current) => current.width === width && current.height === height ? current : { width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [enabled, surface]);
  return size;
}
