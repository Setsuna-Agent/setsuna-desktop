import { designFrameMask } from '../../contracts/design-references.js';
import { intersectBounds, type Bounds } from '../design-geometry.js';
import type { DesignReportView } from './design-layout-report.js';
import { designOverflowMeasurements, layoutTolerance, type DesignOverflowMeasurement } from './design-overflow-measurements.js';

export function boundsAreClipped(paint: Bounds, visible: Bounds | null) {
  return !visible || visible.width + layoutTolerance < paint.width || visible.height + layoutTolerance < paint.height;
}

// Attribute each layer to the nearest boundary that cuts its own paint bounds. Comparing
// against inherited visibleBounds here would misattribute an outer clip to every inner frame.
export function groupDesignClipping(view: DesignReportView, clipped: Iterable<string>, sampleLimit: number) {
  const { projected, scene } = view;
  const groups = new Map<string, { id: string; clipperId?: string; maskId?: string; affectedCount: number; examples: string[]; overflow: DesignOverflowMeasurement[] }>();
  const boundaries = new Map<string, Bounds | null | undefined>();
  function clipBoundary(id: string) {
    if (boundaries.has(id)) return boundaries.get(id);
    const node = projected.nodes[id];
    if (node.kind !== 'frame') return;
    let boundary: Bounds | null | undefined = node.clip === false ? undefined : scene[id].paintBounds;
    const mask = designFrameMask(projected, node);
    if (mask) {
      const bounds = scene[mask.id].paintBounds;
      boundary = boundary ? intersectBounds(boundary, bounds) : bounds;
    }
    boundaries.set(id, boundary);
    return boundary;
  }
  for (const id of clipped) {
    const paint = scene[id].paintBounds;
    let clipperId: string | undefined;
    // Filters limit the affected layers, but the clipping frame can be outside the query.
    for (let parent = scene[id].parentId; parent; parent = scene[parent].parentId) {
      const boundary = clipBoundary(parent);
      if (boundary !== undefined && boundsAreClipped(paint, boundary && intersectBounds(paint, boundary))) {
        clipperId = parent;
        break;
      }
    }
    const container = clipperId && projected.nodes[clipperId];
    const mask = container && container.kind === 'frame' && designFrameMask(projected, container);
    const maskId = mask && boundsAreClipped(paint, intersectBounds(paint, scene[mask.id].paintBounds)) ? mask.id : undefined;
    const key = JSON.stringify(clipperId ? [clipperId, maskId] : [id]);
    let group = groups.get(key);
    if (!group) {
      group = { id, clipperId, maskId, affectedCount: 0, examples: [], overflow: [] };
      groups.set(key, group);
    }
    group.affectedCount++;
    if (group.examples.length < sampleLimit) group.examples.push(id);
    // One ruler per edge covers the whole group, including layers outside the four examples.
    for (const measure of clipperId ? designOverflowMeasurements(view, id, clipperId, true) : []) {
      const index = group.overflow.findIndex(({ edge }) => edge === measure.edge);
      if (index < 0) group.overflow.push(measure);
      else if (group.overflow[index].distance < measure.distance) group.overflow[index] = measure;
    }
    // A clipped card and its contents should focus the card. Sibling overflows focus their container.
    let ancestor = id;
    while (ancestor !== group.id && ancestor !== clipperId && scene[ancestor].parentId) ancestor = scene[ancestor].parentId!;
    if (ancestor !== group.id && clipperId) group.id = clipperId;
  }
  return [...groups.values()];
}
