import { designTaskRecord } from '../../contracts/design-task.js';
import { intersectBounds, readDesignRect } from '../design-geometry.js';
import type { DesignCommandContext } from './design-command.js';

const filterKeys = ['name', 'namePrefix', 'parentId', 'rect', 'minY', 'maxY'];
export function hasDesignLayerFilter(args: Record<string, unknown>) {
  return filterKeys.some((key) => args[key] !== undefined);
}

export function readDesignEditFilter(value: unknown) {
  const filter = designTaskRecord(value);
  if (!hasDesignLayerFilter(filter) || Object.keys(filter).some((key) => !filterKeys.includes(key))) {
    throw new Error('where requires a supported layer predicate.');
  }
  return filter;
}

export function* matchingDesignLayers(view: DesignCommandContext, ids: readonly string[], args: Record<string, unknown>) {
  const { name, namePrefix, parentId, maxDepth, minY, maxY } = args;
  if (minY !== undefined && (typeof minY !== 'number' || !Number.isFinite(minY))) throw new Error('Invalid minimum y.');
  if (maxY !== undefined && (typeof maxY !== 'number' || !Number.isFinite(maxY))) throw new Error('Invalid maximum y.');
  if (minY !== undefined && maxY !== undefined && minY >= maxY) throw new Error('Empty y interval.');
  if (name !== undefined && typeof name !== 'string') throw new Error('Expected a layer name.');
  if (namePrefix !== undefined && (typeof namePrefix !== 'string' || !namePrefix.length)) throw new Error('Expected a non-empty name prefix.');
  if (parentId !== undefined && parentId !== null && typeof parentId !== 'string') throw new Error('Expected a parent ID or null.');
  const rect = args.rect === undefined ? undefined : readDesignRect(args.rect);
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
    if (name !== undefined && node.name !== name) continue;
    if (namePrefix !== undefined && !node.name?.startsWith(namePrefix)) continue;
    const box = view.scene[id];
    if (parentId !== undefined && box.parentId !== parentId) continue;
    if (rect && !intersectBounds(rect, box.paintBounds)) continue;
    if (minY !== undefined && box.paintBounds.y < minY) continue;
    if (maxY !== undefined && box.paintBounds.y >= maxY) continue;
    yield id;
  }
}
