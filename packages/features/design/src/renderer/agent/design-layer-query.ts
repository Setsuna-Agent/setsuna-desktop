import { designTaskRecord } from '../../contracts/design-task.js';
import { selectedBranches } from '../design-canvas-edits.js';
import { intersectBounds, readDesignRect, type Bounds } from '../design-geometry.js';
import type { DesignCommandContext } from './design-command.js';

const filterKeys = ['name', 'namePrefix', 'parentId', 'projected', 'locked', 'rect', 'minY', 'maxY'];
export function hasDesignLayerFilter(args: Record<string, unknown>) {
  return filterKeys.some((key) => args[key] !== undefined);
}

function layerRegion(args: Record<string, unknown>) {
  const { minY, maxY } = args;
  if (args.rect === undefined && minY === undefined && maxY === undefined) return;
  if (minY !== undefined && (typeof minY !== 'number' || !Number.isFinite(minY))) throw new Error('Invalid minimum y.');
  if (maxY !== undefined && (typeof maxY !== 'number' || !Number.isFinite(maxY))) throw new Error('Invalid maximum y.');
  if (minY !== undefined && maxY !== undefined && minY >= maxY) throw new Error('Empty y interval.');
  const rect = args.rect === undefined ? undefined : readDesignRect(args.rect);
  return (bounds: Bounds) => (!rect || !!intersectBounds(rect, bounds))
    && (minY === undefined || bounds.y >= minY) && (maxY === undefined || bounds.y < maxY);
}

// A named frame selects its branch. A spatial query limits the actual layers checked, even
// when the area's first hit is a board or another ancestor covering the whole viewport.
export function designDiagnosticScope(view: DesignCommandContext, roots: readonly string[], args: Record<string, unknown>) {
  if (!hasDesignLayerFilter(args)) return { branches: selectedBranches(roots, view.scene) };
  const intersects = layerRegion(args);
  const matches = [...matchingDesignLayers(view, roots, args, intersects)];
  return { branches: selectedBranches(matches, view.scene), region: intersects && { ids: new Set(matches), intersects } };
}

export function readDesignEditFilter(value: unknown) {
  const filter = designTaskRecord(value);
  if (!hasDesignLayerFilter(filter) || Object.keys(filter).some((key) => !filterKeys.includes(key))) {
    throw new Error('where requires a supported layer predicate.');
  }
  return filter;
}

export function* matchingDesignLayers(view: DesignCommandContext, ids: readonly string[], args: Record<string, unknown>, intersects = layerRegion(args)) {
  const { name, namePrefix, parentId, projected, locked, maxDepth } = args;
  if (projected !== undefined && typeof projected !== 'boolean') throw new Error('projected must be a boolean.');
  if (locked !== undefined && typeof locked !== 'boolean') throw new Error('locked must be a boolean.');
  const names = name === undefined ? undefined : Array.isArray(name) ? name : [name];
  if (names && (!names.length || names.length > 256 || names.some((item) => typeof item !== 'string'))) {
    throw new Error('Expected a layer name or an array of 1 to 256 exact names.');
  }
  const exactNames = names && new Set<string>(names);
  if (namePrefix !== undefined && (typeof namePrefix !== 'string' || !namePrefix.length)) throw new Error('Expected a non-empty name prefix.');
  if (parentId !== undefined && parentId !== null && typeof parentId !== 'string') throw new Error('Expected a parent ID or null.');
  if (maxDepth !== undefined && (typeof maxDepth !== 'number' || !Number.isSafeInteger(maxDepth) || maxDepth < 0)) throw new Error('Invalid layer depth.');
  const roots = new Set(ids);
  const stack = [...roots].reverse().map((id) => ({ id, depth: 0 }));
  const visited = new Set<string>();
  while (stack.length) {
    const { id, depth } = stack.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = view.projected.nodes[id];
    if (node.kind === 'frame' && parentId !== null && (maxDepth === undefined || depth < maxDepth)) {
      for (let i = node.childIds.length - 1; i >= 0; i--) {
        const child = node.childIds[i];
        // An explicitly requested descendant keeps its full depth allowance without appearing twice.
        stack.push({ id: child, depth: roots.has(child) ? 0 : depth + 1 });
      }
    }
    if (exactNames && (node.name === undefined || !exactNames.has(node.name))) continue;
    if (namePrefix !== undefined && !node.name?.startsWith(namePrefix)) continue;
    const box = view.scene[id];
    const isProjected = !Object.hasOwn(view.document.nodes, id);
    if (projected !== undefined && projected !== isProjected) continue;
    if (locked !== undefined && locked !== box.locked) continue;
    if (parentId !== undefined && box.parentId !== parentId) continue;
    if (intersects && !intersects(box.paintBounds)) continue;
    yield id;
  }
}
