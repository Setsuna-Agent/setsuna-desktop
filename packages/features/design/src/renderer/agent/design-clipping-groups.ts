import { designFrameMask } from '../../contracts/design-references.js';
import { intersectBounds, type Bounds } from '../design-geometry.js';
import type { DesignReportView } from './design-layout-report.js';
import { designOverflowMeasurements, layoutTolerance, type DesignOverflowMeasurement } from './design-overflow-measurements.js';

export function boundsAreClipped(paint: Bounds, visible: Bounds | null) {
  return !visible || visible.width + layoutTolerance < paint.width || visible.height + layoutTolerance < paint.height;
}

// Attribute each layer to the nearest boundary that cuts its own paint bounds. Comparing
// against inherited visibleBounds here would misattribute an outer clip to every inner frame.
export function groupDesignClipping(view: DesignReportView, roots: ReadonlySet<string>, clipped: Iterable<string>) {
  const { projected, scene } = view;
  const groups = new Map<string, { id: string; clipperId?: string; affectedCount: number; examples: string[]; overflow: DesignOverflowMeasurement[] }>();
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
    let current = id;
    let boundaryId: string | undefined;
    let clipperId: string | undefined;
    let inScope = true;
    for (let child = id; scene[child].parentId; ) {
      if (roots.has(child)) inScope = false;
      child = scene[child].parentId!;
      if (inScope) current = child;
      const boundary = clipBoundary(child);
      if (boundary !== undefined && boundsAreClipped(paint, boundary && intersectBounds(paint, boundary))) {
        boundaryId = child;
        if (inScope) clipperId = child;
        break;
      }
    }
    // An inherited clip still has measurable edges. Keep the selectable location inside the audit scope.
    const key = clipperId === undefined ? 'inherited:' + current : 'local:' + clipperId;
    let group = groups.get(key);
    if (!group) {
      group = { id, clipperId, affectedCount: 0, examples: [], overflow: [] };
      groups.set(key, group);
    }
    group.affectedCount++;
    if (group.examples.length < 4) group.examples.push(id);
    // One ruler per edge covers the whole group, including layers outside the four examples.
    for (const measure of boundaryId ? designOverflowMeasurements(view, id, boundaryId, true) : []) {
      const index = group.overflow.findIndex(({ edge }) => edge === measure.edge);
      if (index < 0) group.overflow.push(measure);
      else if (group.overflow[index].distance < measure.distance) group.overflow[index] = measure;
    }
    // A clipped card and its contents should focus the card. Sibling overflows focus their container.
    let ancestor = id;
    while (ancestor !== group.id && ancestor !== current && scene[ancestor].parentId) ancestor = scene[ancestor].parentId!;
    if (ancestor !== group.id) group.id = current;
  }
  return [...groups.values()];
}
