export const dockResizeEdges = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'] as const;
export type DockResizeEdge = typeof dockResizeEdges[number];

type Point = { x: number; y: number };
type Size = { width: number; height: number };
export type DockRect = Point & Size;
// Fractions of the available travel keep the panel and bubble on the same edge at any size.
export type DockPlacement = Point & Partial<Size>;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function resizeSpan(start: number, size: number, limit: number, minimum: number, delta: number, leading: boolean) {
  const end = start + size;
  if (leading) {
    const nextStart = clamp(start + delta, 0, Math.max(0, end - minimum));
    return { start: nextStart, size: end - nextStart };
  }
  return { start, size: clamp(size + delta, Math.min(minimum, limit - start), limit - start) };
}

export function dockPlacementForDrag(
  initial: DockRect, bounds: Size, delta: Point, previous: DockPlacement, edge: DockResizeEdge | undefined, snap: boolean,
): DockPlacement {
  let { x, y, width, height } = initial;
  const west = edge?.includes('w') ?? false;
  const north = edge?.includes('n') ?? false;
  const resizeX = west || edge?.includes('e');
  const resizeY = north || edge?.includes('s');
  if (resizeX) {
    const horizontal = resizeSpan(x, width, bounds.width, 304, delta.x, west);
    x = horizontal.start;
    width = horizontal.size;
  }
  if (resizeY) {
    const vertical = resizeSpan(y, height, bounds.height, 96, delta.y, north);
    y = vertical.start;
    height = vertical.size;
  }
  const travelX = Math.max(0, bounds.width - width);
  const travelY = Math.max(0, bounds.height - height);
  x = clamp(edge ? x : x + delta.x, 0, travelX);
  y = clamp(edge ? y : y + delta.y, 0, travelY);

  let anchorX = travelX ? x / travelX : previous.x;
  let anchorY = travelY ? y / travelY : previous.y;
  // Moving chooses an edge. Resizing must leave the opposite edge where the user grabbed it.
  if (snap && !edge) {
    const nearestX = Math.min(x, travelX - x);
    const nearestY = Math.min(y, travelY - y);
    if (nearestX <= nearestY) anchorX = anchorX < 0.5 ? 0 : 1;
    else anchorY = anchorY < 0.5 ? 0 : 1;
  }
  return {
    x: anchorX,
    y: anchorY,
    width: resizeX ? width : previous.width,
    height: resizeY ? height : previous.height,
  };
}
