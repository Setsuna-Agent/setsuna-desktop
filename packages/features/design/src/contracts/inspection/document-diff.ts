import type { DesignDocument } from '../document.js';
import { designSvgSummary } from '../design-references.js';

type Change = { kind: 'added' | 'removed' | 'updated' | 'moved' | 'reordered'; id: string | null; name?: string; field?: string; before?: unknown; after?: unknown; beforeIndex?: number; afterIndex?: number };
type Fields = Readonly<Record<string, unknown>>;

// Design values are acyclic records, arrays and scalars. Object key order has no meaning.
export function sameDesignValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => sameDesignValue(value, b[index]));
  }
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && sameDesignValue((a as Fields)[key], (b as Fields)[key]));
}

function* fieldChanges(id: string | null, before: Fields, after: Fields, name?: string): Generator<Change> {
  if (before === after) return;
  for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (id !== null && (field === 'childIds' || field === 'svgSource')) continue;
    const from = Object.hasOwn(before, field) ? before[field] : undefined;
    const to = Object.hasOwn(after, field) ? after[field] : undefined;
    if (!sameDesignValue(from, to)) yield { kind: 'updated', id, name, field, before: from, after: to };
  }
}

function layerPositions(document: DesignDocument) {
  const positions = new Map<string, { parentId: string | null; index: number }>();
  function visit(ids: readonly string[], parentId: string | null) {
    ids.forEach((id, index) => {
      positions.set(id, { parentId, index });
      const node = document.nodes[id];
      if (node.kind === 'frame') visit(node.childIds, id);
    });
  }
  visit(document.rootIds, null);
  return positions;
}

function* changes(before: DesignDocument, after: DesignDocument): Generator<Change> {
  if (before === after) return;
  const previousPositions = layerPositions(before);
  const currentPositions = layerPositions(after);
  function* order(id: string | null, previous: readonly string[], current: readonly string[]): Generator<Change> {
    if (previous === current) return;
    // Insertion, removal and reparenting already have their own entries. Compare only surviving siblings.
    const retained = previous.filter((child) => currentPositions.get(child)?.parentId === id);
    const next = current.filter((child) => previousPositions.get(child)?.parentId === id);
    if (!sameDesignValue(retained, next)) yield { kind: 'reordered', id, field: id === null ? 'rootIds' : 'childIds', before: retained, after: next };
  }
  yield* order(null, before.rootIds, after.rootIds);
  for (const id of new Set([...previousPositions.keys(), ...currentPositions.keys()])) {
    const oldPosition = previousPositions.get(id);
    const position = currentPositions.get(id);
    if (!oldPosition) {
      const added = position!;
      const node = after.nodes[id];
      yield { kind: 'added', id, name: node.name, after: { kind: node.kind, parentId: added.parentId }, afterIndex: added.index };
      continue;
    }
    if (!position) {
      const node = before.nodes[id];
      yield { kind: 'removed', id, name: node.name, before: { kind: node.kind, parentId: oldPosition.parentId }, beforeIndex: oldPosition.index };
      continue;
    }
    const from = before.nodes[id];
    const to = after.nodes[id];
    if (oldPosition.parentId !== position.parentId) {
      yield { kind: 'moved', id, name: to.name, field: 'parentId', before: oldPosition.parentId, after: position.parentId,
        beforeIndex: oldPosition.index, afterIndex: position.index };
    }
    yield* fieldChanges(id, from, to, to.name);
    const previousSource = 'svgSource' in from ? from.svgSource : undefined;
    const currentSource = 'svgSource' in to ? to.svgSource : undefined;
    if (!sameDesignValue(previousSource, currentSource)) {
      yield { kind: 'updated', id, name: to.name, field: 'svgSource', before: designSvgSummary(from), after: designSvgSummary(to) };
    }
    if (from.kind === 'frame' && to.kind === 'frame') yield* order(id, from.childIds, to.childIds);
  }
  for (const field of ['styles', 'variableCollections', 'libraries'] as const) {
    for (const change of fieldChanges(null, before[field] ?? {}, after[field] ?? {})) yield { ...change, field: field + '.' + change.field };
  }
  const annotations = (doc: DesignDocument) => Object.fromEntries((doc.annotations ?? []).map((item) => [item.id, item]));
  if (before.annotations !== after.annotations) {
    for (const change of fieldChanges(null, annotations(before), annotations(after))) yield { ...change, field: 'annotations.' + change.field };
  }
  if (before.prototypeStartId !== after.prototypeStartId) yield { kind: 'updated', id: null, field: 'prototypeStartId', before: before.prototypeStartId, after: after.prototypeStartId };
  if (!sameDesignValue(before.alternatives, after.alternatives)) yield { kind: 'updated', id: null, field: 'alternatives', before: before.alternatives, after: after.alternatives };
}

/** Count each authored layer once, even when a move also changes several fields. */
export function designChangeCounts(before: DesignDocument, after: DesignDocument) {
  const updated = new Set<string>();
  let added = 0, removed = 0, other = 0;
  for (const change of changes(before, after)) {
    if (change.id === null) other++;
    else if (change.kind === 'added') added++;
    else if (change.kind === 'removed') removed++;
    else updated.add(change.id);
  }
  return { added, updated: updated.size, removed, other };
}

function boundedValue(value: unknown) {
  if (value === undefined) return undefined;
  const encoded = JSON.stringify(value);
  return encoded.length <= 2048 ? value : { abbreviated: true, length: encoded.length, preview: encoded.slice(0, 2000) };
}

export function designDocumentDiff(before: DesignDocument, after: DesignDocument, baseRevision: string, revision: string, offset = 0) {
  const entries = [];
  const summary = { added: 0, removed: 0, updated: 0, moved: 0, reordered: 0 };
  let count = 0;
  let chars = 0;
  let pageFull = false;
  for (const change of changes(before, after)) {
    summary[change.kind]++;
    if (count++ < offset || pageFull) continue;
    const entry = { ...change, name: change.name?.slice(0, 120), before: boundedValue(change.before), after: boundedValue(change.after) };
    const size = JSON.stringify(entry).length;
    if (chars + size > 32_000) { pageFull = true; continue; }
    entries.push(entry);
    chars += size;
    pageFull = entries.length === 64;
  }
  const next = offset + entries.length;
  return { baseRevision, revision, count, summary, entries, nextOffset: next < count ? next : undefined };
}
