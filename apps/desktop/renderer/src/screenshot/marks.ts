import { between, type Point, type Rect } from './geometry.js';

export type Shape = 'rectangle' | 'ellipse' | 'line';
export type Tool = 'select' | Shape | 'arrow' | 'pen' | 'text' | 'mosaic';
export type Options = {
  color: string; width: number; filled: boolean; fontSize: number; blockSize: number; radius: number; shadow: boolean;
};
export type Mark =
  | { kind: 'pen'; color: string; width: number; points: Point[] }
  | { kind: 'text'; color: string; size: number; at: Point; text: string }
  | { kind: 'mosaic'; size: number; start: Point; end: Point }
  | { kind: Shape | 'arrow'; color: string; width: number; filled: boolean; start: Point; end: Point };
export type DrawnMark = Exclude<Mark, { kind: 'text' }>;

export function startMark(tool: Exclude<Tool, 'select' | 'text'>, point: Point, options: Options, scale: number): DrawnMark {
  const { color, filled } = options;
  const width = options.width * scale;
  if (tool === 'pen') return { kind: tool, points: [point], color, width };
  if (tool === 'mosaic') return { kind: tool, size: Math.max(1, Math.round(options.blockSize * scale)), start: point, end: point };
  return { kind: tool, color, filled, width, start: point, end: point };
}

export function updateMark(mark: DrawnMark, point: Point) {
  if (mark.kind === 'pen') {
    const last = mark.points[mark.points.length - 1];
    if (point.x !== last.x || point.y !== last.y) mark.points.push(point);
  } else {
    mark.end = point;
  }
}

export function hasDrawableExtent(mark: DrawnMark): boolean {
  if (mark.kind === 'pen') return true; // A click with the pen draws a dot.
  const hasWidth = mark.start.x !== mark.end.x;
  const hasHeight = mark.start.y !== mark.end.y;
  if (mark.kind === 'mosaic' || ((mark.kind === 'rectangle' || mark.kind === 'ellipse') && mark.filled)) {
    return hasWidth && hasHeight;
  }
  return hasWidth || hasHeight;
}

export function translateMark(mark: Mark, dx: number, dy: number): Mark {
  if (!dx && !dy) return mark;
  const shift = (point: Point) => ({ x: point.x + dx, y: point.y + dy });
  if (mark.kind === 'pen') return { ...mark, points: mark.points.map(shift) };
  if (mark.kind === 'text') return { ...mark, at: shift(mark.at) };
  return { ...mark, start: shift(mark.start), end: shift(mark.end) };
}

export const fontFamily = 'system-ui, sans-serif';
export const textLineHeight = 1.25;

function pointBounds(points: Point[]): Rect {
  let left = points[0].x, right = left, top = points[0].y, bottom = top;
  for (const { x, y } of points) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

// Painting and picking use the same source-pixel paths, including arrowheads and individual pen strokes.
export function markGeometry(ctx: CanvasRenderingContext2D, mark: Mark) {
  const path = new Path2D();
  let bounds: Rect;
  let filled = false;
  if (mark.kind === 'text') {
    ctx.font = mark.size + 'px ' + fontFamily;
    const lines = mark.text.split('\n');
    const height = mark.size * textLineHeight;
    let width = 0;
    lines.forEach((line, i) => {
      const advance = ctx.measureText(line).width;
      if (advance) path.rect(mark.at.x, mark.at.y + i * height, advance, height);
      width = Math.max(width, advance);
    });
    return { path, filled: true, bounds: { ...mark.at, width, height: lines.length * height } };
  }
  if (mark.kind === 'pen') {
    const [first] = mark.points;
    bounds = pointBounds(mark.points);
    if (mark.points.length === 1) {
      path.arc(first.x, first.y, mark.width / 2, 0, Math.PI * 2);
      filled = true;
    } else {
      path.moveTo(first.x, first.y);
      for (const point of mark.points) path.lineTo(point.x, point.y);
    }
  } else {
    const { start, end } = mark;
    bounds = between(start, end);
    if (mark.kind === 'mosaic' || mark.kind === 'rectangle') {
      path.rect(bounds.x, bounds.y, bounds.width, bounds.height);
      filled = mark.kind === 'mosaic' || mark.filled;
    } else if (mark.kind === 'ellipse') {
      const rx = bounds.width / 2, ry = bounds.height / 2;
      path.ellipse(bounds.x + rx, bounds.y + ry, rx, ry, 0, 0, Math.PI * 2);
      filled = mark.filled;
    } else {
      path.moveTo(start.x, start.y);
      path.lineTo(end.x, end.y);
      if (mark.kind === 'arrow') {
        const angle = Math.atan2(end.y - start.y, end.x - start.x);
        const length = Math.min(Math.hypot(bounds.width, bounds.height) * 0.5, mark.width * 4 + 6);
        const wings = [-0.55, 0.55].map(offset => ({
          x: end.x - length * Math.cos(angle + offset), y: end.y - length * Math.sin(angle + offset),
        }));
        for (const wing of wings) { path.moveTo(end.x, end.y); path.lineTo(wing.x, wing.y); }
        bounds = pointBounds([start, end, ...wings]);
      }
    }
  }
  if ('width' in mark && (!filled || mark.kind === 'pen')) {
    const pad = mark.width / 2;
    bounds = { x: bounds.x - pad, y: bounds.y - pad, width: bounds.width + 2 * pad, height: bounds.height + 2 * pad };
  }
  return { path, bounds, filled };
}
