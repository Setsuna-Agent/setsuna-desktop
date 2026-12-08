import { designFrameMask } from '../../contracts/design-references.js';
import { intersectBounds, roundDesignValue, toWorld, type Point } from '../design-geometry.js';
import { designLayerBoxInFrame } from '../design-layout.js';
import type { DesignReportView } from './design-layout-report.js';

export const layoutTolerance = 0.5;
export type DesignOverflowMeasurement = Readonly<{
  edge: 'left' | 'right' | 'top' | 'bottom'; distance: number; from: Point; to: Point;
}>;

export function designOverflowMeasurements(view: DesignReportView, id: string, frameId: string, clipped: boolean) {
  const frame = view.scene[frameId];
  const node = view.projected.nodes[frameId];
  const measurements: DesignOverflowMeasurement[] = [];
  if (node.kind !== 'frame') return measurements;
  const frameBounds = { x: 0, y: 0, width: frame.width, height: frame.height };
  const mask = clipped && designFrameMask(view.projected, node);
  const maskBounds = mask && designLayerBoxInFrame(mask.node, view.scene[mask.id], frame).paintBounds;
  const boundary = maskBounds ? (node.clip === false ? maskBounds : intersectBounds(frameBounds, maskBounds)) : frameBounds;
  if (!boundary) return measurements;
  const layer = designLayerBoxInFrame(view.projected.nodes[id], view.scene[id], frame).paintBounds;
  const right = boundary.x + boundary.width;
  const bottom = boundary.y + boundary.height;
  const x = Math.max(boundary.x, Math.min(right, layer.x + layer.width / 2));
  const y = Math.max(boundary.y, Math.min(bottom, layer.y + layer.height / 2));
  function add(edge: DesignOverflowMeasurement['edge'], distance: number, from: Point, to: Point) {
    if (distance > layoutTolerance) measurements.push({
      edge, distance: roundDesignValue(distance), from: toWorld(frame, from), to: toWorld(frame, to),
    });
  }
  add('left', boundary.x - layer.x, { x: boundary.x, y }, { x: layer.x, y });
  add('right', layer.x + layer.width - right, { x: right, y }, { x: layer.x + layer.width, y });
  add('top', boundary.y - layer.y, { x, y: boundary.y }, { x, y: layer.y });
  add('bottom', layer.y + layer.height - bottom, { x, y: bottom }, { x, y: layer.y + layer.height });
  return measurements;
}
