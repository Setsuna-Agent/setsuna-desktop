import type { DesignAnnotation } from '../design-annotations.js';
import { parseDesignId } from '../design-resource-id.js';
import type { DesignDocument, DesignNode } from '../document.js';

export type DesignPage = Readonly<{
  id: string;
  name: string;
  rootIds: readonly string[];
  annotationIds?: readonly string[];
}>;

export function parseDesignPages(input: unknown, roots: readonly string[], annotations?: readonly DesignAnnotation[]): DesignPage[] | undefined {
  if (input === undefined) return;
  const invalid = () => new Error('Invalid design page membership.');
  if (!Array.isArray(input) || !input.length) throw invalid();
  const ids = new Set<string>();
  const remainingRoots = new Set(roots);
  const remainingAnnotations = new Set(annotations?.map(({ id }) => id));
  function takeMembers(value: unknown, remaining: Set<string>) {
    if (!Array.isArray(value)) throw invalid();
    const members = value.map(parseDesignId);
    if (members.some((id) => !remaining.delete(id))) throw invalid();
    return members;
  }
  const pages = input.map((item) => {
    const page = item as Partial<DesignPage> | null;
    const id = parseDesignId(page?.id);
    if (ids.has(id) || typeof page?.name !== 'string' || !page.name.trim()) throw invalid();
    ids.add(id);
    return { id, name: page.name, rootIds: takeMembers(page.rootIds, remainingRoots),
      annotationIds: page.annotationIds === undefined ? undefined : takeMembers(page.annotationIds, remainingAnnotations) };
  });
  if (remainingRoots.size || remainingAnnotations.size) throw invalid();
  return pages;
}

// The stored draft owns all assets and one undo history. Only the current page participates in canvas operations.
export function designPageDocument(document: DesignDocument, page: DesignPage): DesignDocument {
  const nodes: Record<string, DesignNode> = Object.create(null);
  function visit(id: string) {
    const node = document.nodes[id];
    nodes[id] = node;
    if (node.kind === 'frame') node.childIds.forEach(visit);
  }
  page.rootIds.forEach(visit);
  const annotationIds = new Set(page.annotationIds);
  return { ...document, pages: undefined, rootIds: page.rootIds, nodes,
    lastEditedLayerId: document.lastEditedLayerId && nodes[document.lastEditedLayerId] ? document.lastEditedLayerId : undefined,
    prototypeStartId: document.prototypeStartId && nodes[document.prototypeStartId] ? document.prototypeStartId : undefined,
    alternatives: document.alternatives?.filter(({ boardIds }) => boardIds.every((id) => nodes[id])),
    annotations: document.annotations?.filter(({ id }) => annotationIds.has(id)) };
}

export function updateDesignPages(document: DesignDocument, pageId: string | undefined, rootIds: readonly string[],
  annotations: readonly DesignAnnotation[] | undefined): DesignDocument['pages'] {
  const { pages } = document;
  if (pageId !== undefined && !pages?.some((page) => page.id === pageId)) throw new Error('Unknown design page.');
  if (!pages || (document.rootIds === rootIds && document.annotations === annotations)) return pages;
  const active = pageId ?? pages[0].id;
  // A root keeps its page when reordered. New roots, including layers moved out of a frame, belong to the editing page.
  const owners = new Map<string, string>();
  const notes = new Map<string, string>();
  const groups = new Map<string, { rootIds: string[]; annotationIds: string[] }>();
  for (const page of pages) {
    groups.set(page.id, { rootIds: [], annotationIds: [] });
    for (const id of page.rootIds) owners.set(id, page.id);
    for (const id of page.annotationIds ?? []) notes.set(id, page.id);
  }
  for (const id of rootIds) groups.get(owners.get(id) ?? active)!.rootIds.push(id);
  for (const { id } of annotations ?? []) groups.get(notes.get(id) ?? active)!.annotationIds.push(id);
  return pages.map(({ id, name }) => {
    const { rootIds, annotationIds } = groups.get(id)!;
    return { id, name, rootIds, annotationIds: annotationIds.length ? annotationIds : undefined };
  });
}
