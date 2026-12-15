import type { Bounds, Point } from '../design-geometry.js';

// Round only solved geometry in tool replies. Layout, filters and authored values keep full precision.
export function reportCoordinate(value: number) {
  return Math.round(value * 10) / 10;
}

export function reportPoint({ x, y }: Point) {
  return { x: reportCoordinate(x), y: reportCoordinate(y) };
}

export function reportSize({ width, height }: Pick<Bounds, 'width' | 'height'>) {
  return { width: reportCoordinate(width), height: reportCoordinate(height) };
}

export function reportBounds(box: Bounds): Bounds {
  return { ...reportPoint(box), ...reportSize(box) };
}
