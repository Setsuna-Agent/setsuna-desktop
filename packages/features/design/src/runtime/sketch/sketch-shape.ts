import type { DesignQuad } from '../../contracts/document.js';
import { designPathData, maxDesignPathAnchors } from '../../contracts/vector-geometry.js';
import { sketchNumber, sketchObjects, sketchPoint, type SketchObject } from './sketch-values.js';

export function sketchCorners(layer: SketchObject): DesignQuad | undefined {
  const points = sketchObjects(layer.points);
  if (points.length !== 4) return;
  const [a, b, c, d] = points.map((point) => Math.max(0, sketchNumber(point.cornerRadius)));
  if (a || b || c || d) return [a, b, c, d];
}

export function sketchShape(layer: SketchObject) {
  if (layer._class === 'rectangle' && layer.edited !== true) {
    return { kind: 'rectangle' as const, cornerRadius: Math.max(0, sketchNumber(layer.fixedRadius)), cornerRadii: sketchCorners(layer) };
  }
  if (layer._class === 'oval' && layer.edited !== true) return { kind: 'ellipse' as const };
  const points = sketchObjects(layer.points);
  const anchors = points.flatMap((point) => {
    const position = sketchPoint(point.point);
    return position ? [{ ...position, incoming: point.hasCurveTo === true ? sketchPoint(point.curveTo) : undefined,
      outgoing: point.hasCurveFrom === true ? sketchPoint(point.curveFrom) : undefined }] : [];
  });
  const closed = layer.isClosed !== false;
  if (anchors.length >= 2) {
    if ((!closed || anchors.length >= 3) && anchors.length <= maxDesignPathAnchors) {
      return { kind: 'vector' as const, geometry: { kind: 'path' as const, anchors, closed } };
    }
    return { kind: 'vector' as const, geometry: { kind: 'svg' as const, viewBox: { x: 0, y: 0, width: 1, height: 1 },
      paths: [{ data: designPathData(anchors, closed) }] } };
  }
  return { kind: 'rectangle' as const, cornerRadius: 0 };
}
