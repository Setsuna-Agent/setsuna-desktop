import { defaultDesignHighlightSize, defaultDesignNoteSize, designAnnotationDefaults, designAnnotationLeaderMode, type DesignAnnotation, type DesignAnnotationAnchor,
  type DesignAnnotationLeaderMode, type DesignAnnotationSize } from '../../contracts/design-annotations.js';
import { isDesignPrototypeBoard, type DesignDocument } from '../../contracts/document.js';
import type { LayerPlacement } from '../design-canvas-edits.js';
import { boundsBetween, toLocal, toLocalVector, toWorld, toWorldVector, unionBounds, type Bounds, type Point } from '../design-geometry.js';
import type { DesignScene } from '../design-layout.js';
import { designAnnotationLeaderPath } from './design-annotation-leader.js';

export type DesignAnnotationBoxTool = 'note' | 'callout' | 'highlight';
export type DesignAnnotationTool = DesignAnnotationBoxTool | 'number';
export type DesignAnnotationDrawing = Readonly<{ tool: DesignAnnotationTool; start?: Point; end: Point }>;

export function isDesignAnnotationTool(tool: string): tool is DesignAnnotationTool {
  return tool === 'note' || tool === 'callout' || tool === 'number' || tool === 'highlight';
}

export function designAnnotationBounds(tool: DesignAnnotationBoxTool, point: Point, start?: Point): Bounds {
  if (!start) return { ...point, ...(tool === 'highlight' ? defaultDesignHighlightSize : defaultDesignNoteSize) };
  const bounds = boundsBetween(start, point);
  return { ...bounds, width: Math.max(1, bounds.width), height: Math.max(1, bounds.height) };
}

export function designAnnotationSize(annotation: Exclude<DesignAnnotation, { kind: 'number' }>): DesignAnnotationSize {
  return annotation.size ?? defaultDesignNoteSize;
}

export function designAnnotationTargetOffset(size: DesignAnnotationSize, mode: DesignAnnotationLeaderMode = 'tail'): Point {
  if (mode === 'line') return { x: -48, y: size.height / 2 };
  const length = Math.min(84, Math.max(24, Math.round(size.height * 0.8)));
  return { x: Math.round(size.width * 0.32), y: size.height + length };
}

export function defaultDesignAnnotationTarget(anchor: DesignAnnotationAnchor, size: DesignAnnotationSize, scene: DesignScene,
  mode: DesignAnnotationLeaderMode = 'tail'): DesignAnnotationAnchor {
  // Notes stay upright on the canvas, while their saved endpoints use the board's coordinates.
  const offset = toLocalVector(anchor.frameId ? scene[anchor.frameId] : undefined, designAnnotationTargetOffset(size, mode));
  return { ...anchor, x: anchor.x + offset.x, y: anchor.y + offset.y };
}

export function designAnnotationVisualBounds(annotation: DesignAnnotation, point: Point, target?: Point): Bounds {
  if (annotation.kind === 'number') {
    const diameter = annotation.diameter ?? designAnnotationDefaults.diameter;
    return { x: point.x - diameter / 2, y: point.y - diameter / 2, width: diameter, height: diameter };
  }
  const box = { ...point, ...designAnnotationSize(annotation) };
  if (!target || annotation.kind !== 'note') return box;
  const endpoint = { x: target.x - point.x, y: target.y - point.y };
  const path = designAnnotationLeaderMode(annotation.leader) === 'line' ? designAnnotationLeaderPath(box, endpoint, annotation.leader) : undefined;
  const bend = path?.control ?? path?.bend;
  const turn = bend ? { x: point.x + bend.x, y: point.y + bend.y } : target;
  return unionBounds([box, boundsBetween(target, turn)])!;
}

export function designAnnotationAnchor(document: DesignDocument, scene: DesignScene, point: Point): DesignAnnotationAnchor {
  for (let index = document.rootIds.length - 1; index >= 0; index -= 1) {
    const frameId = document.rootIds[index];
    const frame = scene[frameId];
    if (!frame?.visible || !isDesignPrototypeBoard(document.nodes[frameId])) continue;
    const local = toLocal(frame, point);
    if (local.x >= 0 && local.y >= 0 && local.x <= frame.width && local.y <= frame.height) return { ...local, frameId };
  }
  return point;
}

export function designAnnotationPoint(anchor: DesignAnnotationAnchor, scene: DesignScene,
  placements?: Readonly<Record<string, LayerPlacement>>): Point | undefined {
  if (!anchor.frameId) return anchor;
  const box = scene[anchor.frameId];
  if (!box?.visible) return;
  let point = toWorld(box, anchor);
  // Canvas drags render as temporary placements before the saved scene catches up.
  for (let id: string | null = anchor.frameId; id && placements; id = scene[id]?.parentId ?? null) {
    const layer = scene[id];
    const placement = placements[id];
    if (!layer || !placement) continue;
    const delta = toWorldVector(layer.parentId ? scene[layer.parentId] : undefined,
      { x: placement.x - layer.x, y: placement.y - layer.y });
    point = { x: point.x + delta.x, y: point.y + delta.y };
  }
  return point;
}
