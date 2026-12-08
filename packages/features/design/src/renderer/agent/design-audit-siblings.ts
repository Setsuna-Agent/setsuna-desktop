import { intersectBounds, unionBounds, type Bounds } from '../design-geometry.js';
import { paintedBounds } from '../export/design-export-scene.js';
import type { DesignReportView } from './design-layout-report.js';

type Entry = { id: string; order: number; bounds: Bounds };
type Branch = { bounds: Bounds } & ({ entries: Entry[] } | { children: Branch[] });

function partition(entries: Entry[]): Branch {
  const bounds = unionBounds(entries.map((entry) => entry.bounds))!;
  if (entries.length <= 12) return { bounds, entries };
  const horizontal = bounds.width >= bounds.height;
  const center = ({ bounds: box }: Entry) => horizontal ? box.x + box.width / 2 : box.y + box.height / 2;
  entries.sort((a, b) => center(a) - center(b));
  const mid = Math.floor(entries.length / 2);
  return { bounds, children: [partition(entries.slice(0, mid)), partition(entries.slice(mid))] };
}

/** Include siblings outside the audited selection: their paint still contributes to its backdrop. */
export function designAuditSiblings({ projected, scene }: DesignReportView) {
  const groups = new Map<string | null, { order: Map<string, number>; tree?: Branch }>();
  const overflowBounds = new Map<string, Bounds | null>();
  function branchBounds(id: string): Bounds | null {
    const box = scene[id];
    const node = projected.nodes[id];
    if (!box.visible || node.opacity === 0) return null;
    const ink = paintedBounds(node, box);
    const ownBounds = ink === box.paintBounds ? box.visibleBounds : ink;
    if (node.kind !== 'frame' || node.clip !== false) return ownBounds;
    // A child can paint underneath the text even when its unclipped parent sits outside it.
    if (overflowBounds.has(id)) return overflowBounds.get(id)!;
    const boxes = ownBounds ? [ownBounds] : [];
    for (const child of node.childIds) {
      const bounds = child !== node.maskId && branchBounds(child);
      if (bounds) boxes.push(bounds);
    }
    const bounds = unionBounds(boxes) ?? null;
    overflowBounds.set(id, bounds);
    return bounds;
  }
  return (id: string, bounds: Bounds, side: 'behind' | 'above' = 'behind') => {
    const parentId = scene[id].parentId;
    let group = groups.get(parentId);
    if (!group) {
      const frame = parentId && projected.nodes[parentId];
      const ids = frame && frame.kind === 'frame' ? frame.childIds : projected.rootIds;
      const order = new Map<string, number>();
      const entries: Entry[] = [];
      ids.forEach((sibling, index) => {
        order.set(sibling, index);
        if (frame && frame.kind === 'frame' && frame.maskId === sibling) return;
        const bounds = branchBounds(sibling);
        if (bounds) entries.push({ id: sibling, order: index, bounds });
      });
      group = { order, tree: entries.length ? partition(entries) : undefined };
      groups.set(parentId, group);
    }
    const position = group.order.get(id)!;
    const hits: Entry[] = [];
    function visit(branch: Branch) {
      if (!intersectBounds(bounds, branch.bounds)) return;
      if ('children' in branch) branch.children.forEach(visit);
      else for (const entry of branch.entries) {
        const onSide = side === 'behind' ? entry.order < position : entry.order > position;
        if (onSide && intersectBounds(bounds, entry.bounds)) hits.push(entry);
      }
    }
    if (group.tree) visit(group.tree);
    return hits.sort((a, b) => a.order - b.order);
  };
}
