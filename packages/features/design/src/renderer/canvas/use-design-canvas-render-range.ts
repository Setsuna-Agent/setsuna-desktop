import { useState } from 'react';
import { containsBounds, type Bounds } from '../design-geometry.js';

const maxMovementBuffer = 256;
export const designCanvasCullingPadding = 96;

export function useDesignCanvasRenderRange(required: Bounds, scale: number): Bounds {
  // Avoid rebuilding the React scene several times while panning across one cached
  // tile. Limit overdraw to a quarter of the shorter side on small canvases.
  const padding = Math.min(maxMovementBuffer / scale, Math.min(required.width, required.height) / 4);
  const next = { x: required.x - padding, y: required.y - padding,
    width: required.width + padding * 2, height: required.height + padding * 2 };
  const [rendered, setRendered] = useState<Bounds>(next);
  // Keep the mounted tree across small moves and zooms, including the existing culling margin.
  // Shrink it again after zooming in so a previously fitted draft cannot keep every layer mounted.
  if (containsBounds(rendered, required) && rendered.width <= next.width * 1.5 && rendered.height <= next.height * 1.5) return rendered;
  setRendered(next);
  return next;
}
