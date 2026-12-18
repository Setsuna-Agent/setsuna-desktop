import { splitDesignColor } from '../../contracts/design-color.js';
import type { DesignFrame, DesignNode, DesignText } from '../../contracts/document.js';
import { isDesignSvgGroup } from '../../contracts/design-references.js';
import { designFills, visibleDesignStrokes } from '../design-paint.js';
import { opaqueInteriorColor, simplePaint } from './design-text-contrast.js';
import { containsBounds, intersectBounds, transformedLocalBounds, unionBounds, type Bounds } from '../design-geometry.js';
import type { layoutDesignText } from '../design-text.js';
import { boundsAreClipped } from './design-clipping-groups.js';
import { layoutTolerance } from './design-overflow-measurements.js';
import { designPrototypeBoardFor } from '../prototype/design-prototype.js';
import { paintedBounds } from '../export/design-export-scene.js';
import type { DesignReportView } from './design-layout-report.js';

type Entry = { id: string; order: number; bounds: Bounds };
type Branch<T> = { bounds: Bounds } & ({ entries: T[] } | { children: Branch<T>[] });

function partition<T extends { bounds: Bounds }>(entries: T[]): Branch<T> {
  const bounds = unionBounds(entries.map((entry) => entry.bounds))!;
  if (entries.length <= 12) return { bounds, entries };
  const horizontal = bounds.width >= bounds.height;
  const center = ({ bounds: box }: T) => horizontal ? box.x + box.width / 2 : box.y + box.height / 2;
  entries.sort((a, b) => center(a) - center(b));
  const mid = Math.floor(entries.length / 2);
  return { bounds, children: [partition(entries.slice(0, mid)), partition(entries.slice(mid))] };
}

function* intersecting<T extends { bounds: Bounds }>(branch: Branch<T>, bounds: Bounds, tolerance = 0): Generator<T> {
  if (!intersectBounds(bounds, branch.bounds)) return;
  if ('children' in branch) {
    for (const child of branch.children) yield* intersecting(child, bounds, tolerance);
  } else {
    for (const entry of branch.entries) {
      const hit = intersectBounds(bounds, entry.bounds);
      if (hit && hit.width > tolerance && hit.height > tolerance) yield entry;
    }
  }
}

// A top-level frame paints independently. Loose artwork still uses the canvas stacking order.
export function designAuditBoardRoot({ projected, scene }: DesignReportView, id: string) {
  const root = designPrototypeBoardFor(id, scene);
  const node = root && projected.nodes[root];
  return node && node.kind === 'frame' && !node.group ? root : undefined;
}

/** Include siblings outside the audited selection: their paint still contributes to its backdrop. */
export function designAuditSiblings(view: DesignReportView) {
  const { projected, scene } = view;
  const groups = new Map<string | null, { order: Map<string, number>; tree?: Branch<Entry> }>();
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
  function siblings(id: string, bounds: Bounds, side: 'behind' | 'above' = 'behind') {
    const parentId = scene[id].parentId;
    if (!parentId && designAuditBoardRoot(view, id)) return [];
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
    if (group.tree) for (const entry of intersecting(group.tree, bounds)) {
      if (side === 'behind' ? entry.order < position : entry.order > position) hits.push(entry);
    }
    return hits.sort((a, b) => a.order - b.order);
  }
  function overlapBounds(id: string) {
    const node = projected.nodes[id];
    return node.kind === 'frame' && node.clip === false ? branchBounds(id) : scene[id].visibleBounds;
  }
  return { siblings, overlapBounds };
}

// A frame can have a full-bleed image plus foreground copy. Treat only the unobstructed part as a backdrop.
function imageBackdrop({ projected: { nodes }, scene }: DesignReportView, frame: DesignFrame, bounds: Bounds, ink: Bounds) {
  const base = frame.childIds[0];
  if (!base || base === frame.maskId || nodes[base].kind !== 'image' || nodes[base].interaction || nodes[base].opacity === 0
    || !scene[base].visible || scene[base].angle || !scene[base].visibleBounds || !containsBounds(scene[base].visibleBounds, bounds)) return false;
  function competes(id: string): boolean {
    const node = nodes[id], box = scene[id];
    if (!box.visible || node.opacity === 0) return false;
    const intersects = box.visibleBounds && intersectBounds(ink, box.visibleBounds);
    if (intersects && (node.interaction || node.kind === 'text' || node.kind === 'image')) return true;
    return node.kind === 'frame' && (!!intersects || node.clip === false)
      && node.childIds.some(child => child !== node.maskId && competes(child));
  }
  return !frame.childIds.some(id => id !== base && id !== frame.maskId && competes(id));
}

type TextLayout = (id: string, node: DesignText) => ReturnType<typeof layoutDesignText>;
type Area = { kind: 'text' | 'control' | 'paint'; bounds: Bounds };

function hasFill(node: DesignText | DesignFrame) {
  // A complex fill (undefined) may paint. Only discard known empty or transparent fills.
  const fill = simplePaint(node);
  return fill !== null && fill?.alpha !== 0;
}

// Refine only ambiguous sibling intersections. Empty frame space carries no ink,
// but an interaction always owns its full visible target, including padding.
function contentOverlap(view: DesignReportView, inScope: ReadonlySet<string>, textLayout: TextLayout) {
  const { projected: { nodes }, scene } = view;
  const lines = new Map<string, Bounds[]>();
  function textBounds(id: string, node: DesignText, visible: Bounds) {
    const cached = lines.get(id);
    if (cached) return cached;
    const filled = hasFill(node);
    const stroked = visibleDesignStrokes(node).length > 0;
    const result: Bounds[] = [];
    for (const { text, x, y, width, style, color } of textLayout(id, node).pieces) {
      if (!text.trim() || width <= 0) continue;
      if (!stroked && !(color ? splitDesignColor(color).opacity : filled)) continue;
      // The line advance includes leading on both sides of the font body.
      const top = y + style.fontSize * (style.lineHeight - 1) / 2;
      const ink = transformedLocalBounds({ x, y: top, width, height: style.fontSize }, scene[id]);
      const bounds = intersectBounds(ink, visible);
      if (bounds) result.push(bounds);
    }
    lines.set(id, result);
    return result;
  }
  function areas(id: string, overlap: Bounds, into: Area[]) {
    if (!inScope.has(id)) return;
    const node = nodes[id], visible = scene[id].visibleBounds;
    const bounds = visible && intersectBounds(visible, overlap);
    if (bounds) {
      if (node.interaction) into.push({ kind: 'control', bounds });
      if (node.kind === 'text') {
        for (const line of textBounds(id, node, visible)) {
          const ink = intersectBounds(line, overlap);
          if (ink) into.push({ kind: 'text', bounds: ink });
        }
      } else if (node.kind !== 'frame' || node.shadow || visibleDesignStrokes(node).length || hasFill(node)) {
        into.push({ kind: 'paint', bounds });
      }
    }
    if (node.kind === 'frame' && (bounds || node.clip === false)) {
      for (const child of node.childIds) areas(child, overlap, into);
    }
  }
  return (id: string, other: string, overlap: Bounds) => {
    const a: Area[] = [], b: Area[] = [];
    areas(id, overlap, a);
    if (!a.length) return 'spacing';
    areas(other, overlap, b);
    if (!b.length) return 'spacing';
    const index = partition(b);
    let touches = false;
    for (const item of a) {
      for (const peer of intersecting(index, item.bounds, layoutTolerance)) {
        if (item.kind === peer.kind && item.kind !== 'paint') return 'high';
        touches = true;
      }
    }
    return touches ? 'possible' : 'spacing';
  };
}

function isArtworkLayer(node: DesignNode) {
  return node.kind === 'vector' || node.kind === 'rectangle' || node.kind === 'ellipse' || node.kind === 'image';
}

export function classifyDesignOverlap(view: DesignReportView, inScope: ReadonlySet<string>, textLayout: TextLayout) {
  const { projected: { nodes }, scene } = view;
  const artworkGroups = new Map<string, boolean>();
  const checkContent = contentOverlap(view, inScope, textLayout);
  function classify(id: string, other: string, bounds: Bounds) {
    const upper = nodes[id], lower = nodes[other];
    const box = scene[id], ink = box.paintBounds;
    if (upper.interaction && lower.interaction) return 'high';
    if (lower.kind === 'text' && opaqueInteriorColor(upper, box, bounds)) return 'occluded';
    if (upper.interaction || lower.interaction) return 'possible';

    const parentId = box.parentId;
    // Only sibling artwork can opt into intentional layering. Text, controls and external peers stay checked.
    if (parentId && isArtworkLayer(upper) && isArtworkLayer(lower)) {
      const parent = nodes[parentId];
      if (!artworkGroups.has(parentId)) artworkGroups.set(parentId, parent.kind === 'frame' && (!!parent.role || isDesignSvgGroup(nodes, parent)));
      if (artworkGroups.get(parentId)) return 'illustration';
    }

    // Test the uncropped foreground. A partial intersection must not disappear because an ancestor clips it.
    if (scene[other].angle || !containsBounds(bounds, ink)) return 'possible';
    const surface = lower.kind === 'rectangle' || lower.kind === 'ellipse' || (lower.kind === 'frame' && !lower.childIds.length);
    const artwork = upper.kind === 'vector' || (upper.kind === 'frame' && !!upper.svgSource);
    if ((surface || lower.kind === 'image') && (upper.kind === 'text' || artwork)) return 'background';
    if (lower.kind === 'image' && upper.kind === 'rectangle' && (upper.opacity ?? 1) * (simplePaint(upper)?.alpha ?? 1) < 1) return 'overlay';

    // A foreground group can span a full edge of the background, but two coincident frames are ambiguous.
    if (ink.width >= bounds.width && ink.height >= bounds.height) return 'possible';
    if (upper.kind === 'frame' || upper.kind === 'text' || artwork) {
      if (lower.kind === 'image' || (surface && designFills(lower).length)) return 'background';
      if (lower.kind === 'frame' && imageBackdrop(view, lower, bounds, ink)) return 'background';
    }
    if (ink.width >= bounds.width || ink.height >= bounds.height) return 'possible';
    const vector = lower.kind === 'vector' || (lower.kind === 'frame' && !!lower.svgSource);
    if (vector && upper.kind === 'text') return 'background';
    if (!artwork && upper.kind !== 'rectangle' && upper.kind !== 'ellipse') return 'possible';
    const outline = (surface || vector) && !designFills(lower).length && visibleDesignStrokes(lower).length > 0;
    if (lower.kind === 'image' || outline || (surface && designFills(lower).length)) return 'decoration';
    return 'possible';
  }
  return (id: string, other: string, overlap: Bounds) => {
    const bounds = scene[other].visibleBounds, own = scene[id].visibleBounds;
    // Overflow expands the search region, never the frame's paint or hit target.
    if (!bounds || !own || boundsAreClipped(overlap, intersectBounds(bounds, own))) {
      return checkContent(id, other, overlap);
    }
    const relation = classify(id, other, bounds);
    if (relation !== 'possible') return relation;
    const a = nodes[id].kind, b = nodes[other].kind;
    if (a !== 'text' && a !== 'frame' && b !== 'text' && b !== 'frame') return 'possible';
    return checkContent(id, other, overlap);
  };
}
