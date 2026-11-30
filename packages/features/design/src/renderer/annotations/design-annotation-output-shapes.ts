import { designAnnotationDefaults, designAnnotationLeaderMode, type DesignAnnotation } from '../../contracts/design-annotations.js';
import { designColorWithAlpha } from '../../contracts/design-color.js';
import type { DesignFill, DesignRectangle, DesignStroke, DesignVector } from '../../contracts/document.js';
import type { DesignPathAnchor } from '../../contracts/vector-geometry.js';
import { unionBounds, type Bounds, type Point } from '../design-geometry.js';
import { designShapeOutline } from '../vectors/design-shape-outline.js';
import { designPathAnchorsAtSize, designPathData, fitDesignPath } from '../vectors/design-vector.js';
import { designAnnotationColor, designAnnotationOutlinePaper, designNoteInk, designNoteLeaderColor, designNoteTextColor } from './design-annotation-appearance.js';
import { designAnnotationLeaderPath, designAnnotationTailPath } from './design-annotation-leader.js';

export type DesignAnnotationScheme = 'light' | 'dark';
type Note = Extract<DesignAnnotation, { kind: 'note' }>;

function lineDash(width: number, style?: 'solid' | 'dashed' | 'dotted') {
  return style === 'dashed' ? [width * 4, width * 3] : style === 'dotted' ? [0, width * 3] : undefined;
}

export function designAnnotationOutputHighlight(annotation: Extract<DesignAnnotation, { kind: 'highlight' }>, point: Point,
  scheme: DesignAnnotationScheme): DesignRectangle | DesignVector {
  const color = annotation.color ?? designAnnotationColor('highlight', scheme);
  const defaults = designAnnotationDefaults.highlight;
  const width = annotation.stroke?.width ?? defaults.width;
  const fills = annotation.style === 'outline' ? [] : [{ color, opacity: annotation.fillOpacity ?? defaults.fillOpacity }];
  const rect: DesignRectangle = { ...point, ...annotation.size, kind: 'rectangle', cornerRadius: 4, fills,
    strokes: [{ color, width, alignment: 'inside' }] };
  const dash = lineDash(width, annotation.stroke?.style);
  if (!dash) return rect;
  const inset = Math.min(width / 2, annotation.size.width / 4, annotation.size.height / 4);
  const w = rect.width - inset * 2;
  const h = rect.height - inset * 2;
  const [outline] = designShapeOutline({ ...rect, cornerRadius: Math.max(0, rect.cornerRadius - inset) }, w, h);
  return { ...rect, kind: 'vector', geometry: { kind: 'svg', viewBox: { x: -inset, y: -inset, width: rect.width, height: rect.height },
    paths: [{ ...outline, dash, lineCap: 'round' }] }, strokes: [{ color, width, join: 'round' }] };
}

export function designAnnotationOutputNote(note: Note, bounds: Bounds, target: Point | undefined, scheme: DesignAnnotationScheme) {
  const stroke = designNoteLeaderColor(scheme, note.color);
  const outline = note.style === 'outline';
  const fill = outline ? designAnnotationOutlinePaper[scheme] : note.color ?? designAnnotationColor('note', scheme);
  const fills = [{ color: fill }];
  const strokes: DesignStroke[] = [{ color: outline ? stroke : designColorWithAlpha(designNoteInk(scheme, fill), 0.12),
    width: outline ? 2 : 1, alignment: 'inside', join: 'round' }];
  const endpoint = target && { x: target.x - bounds.x, y: target.y - bounds.y };
  const line = designAnnotationLeaderMode(note.leader) === 'line';
  const tail = endpoint && !line ? designAnnotationTailPath(bounds, endpoint, 1) : undefined;
  const tailBounds = tail && target ? unionBounds([bounds, { ...target, width: 0, height: 0 }]) : undefined;
  const body: DesignRectangle | DesignVector = tail && tailBounds ? {
    ...tailBounds, kind: 'vector', fills, strokes,
    geometry: { kind: 'svg', viewBox: { ...tailBounds, x: tailBounds.x - bounds.x, y: tailBounds.y - bounds.y }, paths: [{ data: tail }] },
  } : { ...bounds, kind: 'rectangle', cornerRadius: 12, fills, strokes };
  return { body, ink: designNoteTextColor(note, scheme),
    leader: line && endpoint ? noteLeader(note, bounds, endpoint, stroke) : [] };
}

function noteLeader(note: Note, origin: Bounds, endpoint: Point, fallback: string) {
  const leader = note.leader;
  const defaults = designAnnotationDefaults.leader;
  const path = designAnnotationLeaderPath(origin, endpoint, leader);
  const world = ({ x, y }: Point) => ({ x: x + origin.x, y: y + origin.y });
  const control = path.control;
  const toward = (point: Point, control: Point) => world({ x: point.x + (control.x - point.x) * 2 / 3, y: point.y + (control.y - point.y) * 2 / 3 });
  const anchors: DesignPathAnchor[] = [{ ...world(path.start), outgoing: control && toward(path.start, control) }];
  if (path.bend && !control) anchors.push(world(path.bend));
  anchors.push({ ...world(path.end), incoming: control && toward(path.end, control) });
  const color = leader?.color ?? fallback;
  const width = leader?.width ?? defaults.width;
  const layers: (DesignVector | (Bounds & { kind: 'ellipse'; fills: readonly DesignFill[] }))[] = [
    annotationPath(anchors, false, [], [{ color, width, join: 'round' }], lineDash(width, leader?.style)),
  ];
  const end = leader?.end ?? defaults.end;
  if (end === 'none') return layers;
  const size = Math.max(8, width * 3) / 8;
  const tip = world(path.end);
  if (end === 'dot') {
    const radius = 2.2 * size;
    layers.push({ kind: 'ellipse', x: tip.x - radius, y: tip.y - radius, width: radius * 2, height: radius * 2, fills: [{ color }] });
    return layers;
  }
  const previous = control ?? path.bend ?? path.start;
  const dx = path.end.x - previous.x;
  const dy = path.end.y - previous.y;
  const length = Math.hypot(dx, dy);
  if (!length) return layers;
  const marker = (x: number, y: number) => ({ x: tip.x + ((x - 7) * dx - (y - 4) * dy) * size / length,
    y: tip.y + ((x - 7) * dy + (y - 4) * dx) * size / length });
  const triangle = end === 'triangle';
  layers.push(annotationPath([marker(triangle ? 1 : 2, triangle ? 1 : 1.5), marker(7, 4), marker(triangle ? 1 : 2, triangle ? 7 : 6.5)],
    triangle, triangle ? [{ color }] : [], triangle ? [] : [{ color, width: defaults.width * size, join: 'round' }]));
  return layers;
}

function annotationPath(anchors: readonly DesignPathAnchor[], closed: boolean, fills: readonly DesignFill[], strokes: readonly DesignStroke[],
  dash?: readonly number[]): DesignVector {
  const { bounds, geometry: path } = fitDesignPath(anchors, closed, 'exact');
  const geometry: DesignVector['geometry'] = dash || !closed
    ? { kind: 'svg', viewBox: { x: 0, y: 0, width: bounds.width, height: bounds.height },
      paths: [{ data: designPathData(designPathAnchorsAtSize(path, bounds), closed), dash, lineCap: 'round' }] }
    : path;
  return { ...bounds, kind: 'vector', geometry, fills, strokes };
}
