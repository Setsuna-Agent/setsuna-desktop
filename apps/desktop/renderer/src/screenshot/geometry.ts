export type Point = { x: number; y: number };
export type Rect = Point & { width: number; height: number };
export const handles = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
export type Handle = typeof handles[number];

export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
export function between(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}
export function inside(point: Point, rect: Rect): boolean {
  return point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
}
export function constrain(point: Point, rect: Rect): Point {
  return { x: clamp(point.x, rect.x, rect.x + rect.width), y: clamp(point.y, rect.y, rect.y + rect.height) };
}
export function resize(rect: Rect, handle: Handle, point: Point): Rect {
  return between(
    { x: handle.includes('w') ? point.x : rect.x, y: handle.includes('n') ? point.y : rect.y },
    { x: handle.includes('e') ? point.x : rect.x + rect.width, y: handle.includes('s') ? point.y : rect.y + rect.height },
  );
}
