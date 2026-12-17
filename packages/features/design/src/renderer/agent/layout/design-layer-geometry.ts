import type { DesignNode } from '../../../contracts/document.js';
import { toLocal, toWorld, type Point } from '../../design-geometry.js';
import { designLayerBoxInFrame, designPadding, designSizeMode, participatesInDesignFlow } from '../../design-layout.js';
import { designPrototypeBoardFor } from '../../prototype/design-prototype.js';
import { boundsAreClipped } from '../design-clipping-groups.js';
import type { DesignCommandContext } from '../design-command.js';
import { layoutTolerance } from '../design-overflow-measurements.js';
import { reportCoordinate, reportPoint, reportSize } from '../design-report-geometry.js';

type SceneView = Pick<DesignCommandContext, 'scene' | 'projected'>;

function boardOf({ scene, projected }: SceneView, parentId: string | null) {
  const root = designPrototypeBoardFor(parentId, scene);
  if (root && projected.nodes[root].kind === 'frame') return root;
}

// Position is the layout origin before the layer's own rotation, not the corner of its ink bounds.
export function designPlacement(view: SceneView, parentId: string | null, fields: Record<string, unknown>,
  space: unknown, current?: Point) {
  if (space === undefined || space === 'parent') return fields;
  if (space !== 'board' && space !== 'canvas') throw new Error('Choose parent, board or canvas as coordinateSpace.');
  if (fields.x === undefined && fields.y === undefined) return fields;
  const parent = parentId ? view.scene[parentId] : undefined;
  const boardId = space === 'board' ? boardOf(view, parentId) : undefined;
  if (space === 'board' && !boardId) throw new Error('Board coordinates require a layer inside a top-level frame. Use canvas for roots.');
  const reference = boardId ? view.scene[boardId] : undefined;
  const position = toLocal(reference, toWorld(parent, current ?? { x: 0, y: 0 }));
  const x = fields.x === undefined ? position.x : fields.x;
  const y = fields.y === undefined ? position.y : fields.y;
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
    throw new Error('Expected finite numeric x and y coordinates.');
  }
  const local = toLocal(parent, toWorld(reference, { x, y }));
  if (!current) return { ...fields, x: local.x, y: local.y };
  // A rotated parent can turn one canvas delta into two local changes. Leave stationary
  // axes authored as-is so resolved variable values never overwrite their bindings.
  const patch = { ...fields };
  for (const axis of ['x', 'y'] as const) {
    if (Math.abs(local[axis] - current[axis]) < 1e-8) delete patch[axis];
    else patch[axis] = local[axis];
  }
  return patch;
}

function contentExtent(view: SceneView, id: string, node: DesignNode) {
  if (node.kind !== 'frame' || !node.childIds.length) return;
  const box = view.scene[id];
  const padding = node.layout && designPadding(node.layout);
  let left = 0, top = 0, right = 0, bottom = 0;
  let outside = 0;
  for (const childId of node.childIds) {
    const child = view.projected.nodes[childId];
    if (child.hidden || childId === node.maskId) continue;
    const b = designLayerBoxInFrame(child, view.scene[childId], box).paintBounds;
    const flow = padding && participatesInDesignFlow(child, childId, node);
    left = Math.min(left, b.x);
    top = Math.min(top, b.y);
    right = Math.max(right, b.x + b.width + (flow ? padding[1] : 0));
    bottom = Math.max(bottom, b.y + b.height + (flow ? padding[2] : 0));
    if (b.x < -layoutTolerance || b.y < -layoutTolerance || b.x + b.width > box.width + layoutTolerance
      || b.y + b.height > box.height + layoutTolerance) outside++;
  }
  // These extents describe the current solution. Resizing a wrapping layout can change them.
  return { requiredWidth: reportCoordinate(right), requiredHeight: reportCoordinate(bottom), outside,
    leftOverflow: left < -layoutTolerance ? reportCoordinate(-left) : undefined,
    topOverflow: top < -layoutTolerance ? reportCoordinate(-top) : undefined };
}

export function designLayerGeometry(view: SceneView, id: string) {
  const box = view.scene[id];
  const node = view.projected.nodes[id];
  const parentNode = box.parentId ? view.projected.nodes[box.parentId] : undefined;
  const parent = parentNode?.kind === 'frame' ? parentNode : undefined;
  const flow = parent?.layout && participatesInDesignFlow(node, id, parent) ? parent : undefined;
  const boardId = boardOf(view, box.parentId);
  const canvas = toWorld(box.parentId ? view.scene[box.parentId] : undefined, box);
  const frame = node.kind === 'frame' ? node : undefined;
  return { parent: reportPoint(box), canvas: reportPoint(canvas), boardId,
    board: boardId ? reportPoint(toLocal(view.scene[boardId], canvas)) : undefined,
    ...reportSize(box), minWidth: node.minWidth, maxWidth: node.maxWidth, position: flow ? 'flow' : 'free',
    widthMode: designSizeMode(node, flow, 'width'), heightMode: node.kind === 'text' ? 'text' : designSizeMode(node, flow, 'height'),
    layout: frame?.layout, clip: frame && frame.clip !== false, clipped: box.visible && boundsAreClipped(box.paintBounds, box.visibleBounds) || undefined,
    content: contentExtent(view, id, node) };
}

export function designEditFeedback(view: SceneView, targets: readonly string[], requested?: readonly string[]) {
  const ids = new Set(requested ?? targets.slice(0, 8));
  if (!requested) for (const id of targets.slice(0, 8)) {
    const parentId = view.scene[id]?.parentId;
    if (parentId) ids.add(parentId);
  }
  return Array.from(ids, id => Object.hasOwn(view.scene, id)
    ? { id, name: view.projected.nodes[id].name?.slice(0, 120), parentId: view.scene[id].parentId, ...designLayerGeometry(view, id) } : { id, missing: true });
}
