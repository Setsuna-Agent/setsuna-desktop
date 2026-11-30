import type { DesignAnnotationLeader, DesignAnnotationSize } from '../../contracts/design-annotations.js';
import type { Point } from '../design-geometry.js';

export type AnnotationLeaderPath = Readonly<{ start: Point; end: Point; bend?: Point; control?: Point }>;

export function designAnnotationLeaderPath(size: DesignAnnotationSize, end: Point, leader?: DesignAnnotationLeader): AnnotationLeaderPath {
  const center = { x: size.width / 2, y: size.height / 2 };
  if (leader?.route !== 'elbow' && leader?.route !== 'curve') return { start: center, end };

  const dx = end.x - center.x;
  const dy = end.y - center.y;
  const edge = 1 / Math.max(1, Math.abs(dx) / center.x, Math.abs(dy) / center.y);
  const start = { x: center.x + dx * edge, y: center.y + dy * edge };
  const middle = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  const length = Math.hypot(dx, dy);
  const lift = Math.min(28, Math.max(10, Math.hypot(end.x - start.x, end.y - start.y) * 0.28));
  const bend = leader.bend ?? (length
    ? { x: middle.x - dy / length * lift, y: middle.y + dx / length * lift }
    : { x: middle.x, y: middle.y - lift });
  if (leader.route === 'elbow') return { start, end, bend };

  // Put the drag handle on the curve at t = 0.5 and solve for its Bézier control point.
  const control = { x: 2 * bend.x - middle.x, y: 2 * bend.y - middle.y };
  return { start, end, bend, control };
}

export function designAnnotationTailPath({ width, height }: DesignAnnotationSize, tip: Point, scale: number): string | undefined {
  const outsideX = Math.max(-tip.x, tip.x - width, 0);
  const outsideY = Math.max(-tip.y, tip.y - height, 0);
  if (!outsideX && !outsideY) return;

  const horizontal = outsideY >= outsideX;
  const side = horizontal ? tip.y < 0 ? 'top' : 'bottom' : tip.x < 0 ? 'left' : 'right';
  const radius = Math.min(8 * scale, width / 4, height / 4);
  const span = horizontal ? width : height;
  const half = Math.min(span / 2 - radius, Math.max(12 * scale, Math.min(36 * scale, span * 0.12)));
  const projection = (horizontal ? tip.x : tip.y) * 0.92 + span * 0.04;
  const center = Math.max(radius + half, Math.min(span - radius - half, projection));
  const axis = side === 'top' || side === 'left' ? 0 : horizontal ? height : width;
  const basePoint = (offset: number) => horizontal ? `${offset} ${axis}` : `${axis} ${offset}`;
  const step = side === 'top' || side === 'right' ? half : -half;
  const tail = `L${basePoint(center - step)} L${tip.x} ${tip.y} L${basePoint(center + step)}`;

  // Insert the tail while tracing the card so the fill and outline have no join across its base.
  return [
    `M${radius} 0`, side === 'top' ? tail : '', `H${width - radius} Q${width} 0 ${width} ${radius}`,
    side === 'right' ? tail : '', `V${height - radius} Q${width} ${height} ${width - radius} ${height}`,
    side === 'bottom' ? tail : '', `H${radius} Q0 ${height} 0 ${height - radius}`,
    side === 'left' ? tail : '', `V${radius} Q0 0 ${radius} 0 Z`,
  ].join(' ');
}
