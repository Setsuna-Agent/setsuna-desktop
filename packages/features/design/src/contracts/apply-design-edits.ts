import { FeatureOperationFailure } from '@setsuna-desktop/feature-core/operation';
import { applyDesignAnnotationEdit, removeOrphanedDesignAnnotations } from './design-annotations.js';
import { updateDesignPages } from './document/pages.js';
import { isDesignSvgGroup } from './design-references.js';
import { indexDesignParents, isDesignPrototypeBoard, isDesignSvgRoot, retainDesignAlternatives, validateDesignComponents, type DesignDocument, type DesignEdit, type DesignNode, type DesignStyle } from './document.js';
import { designStylesForModes, resolveDesignNodeStyles } from './design-styles.js';
import { validateNewDesignReferences } from './inspection/design-dependencies.js';
import { sameDesignValue } from './inspection/document-diff.js';
import { rebaseDesignTextRuns } from './design-text-runs.js';
import { defaultVariableCollectionId, designVariableCollectionKey, validateDesignVariableCollections, withoutDesignModes } from './design-variable-collections.js';
import { bindDesignVariable, clearChanged, clearDesignChangedBindings, resolveDesignVariableTarget, withDesignVariableValue } from './design-variables.js';

// Keep the operation boundaries when replaying a trial. A later operation can edit
// layers and resources created by an earlier one, including imported SVG children.
export function applyDesignOperations(document: DesignDocument, edits: readonly DesignEdit[], sizes: readonly number[],
  pageId?: string, before?: (document: DesignDocument, edits: readonly DesignEdit[], index: number) => void): DesignDocument {
  let current = document;
  let offset = 0;
  for (const [index, size] of sizes.entries()) {
    const changes = edits.slice(offset, offset + size);
    before?.(current, changes, index);
    if (changes.length) current = applyDesignEdits(current, changes, pageId);
    offset += size;
  }
  if (offset !== edits.length) throw new Error('Invalid design operation sizes.');
  return current;
}

export function applyDesignEdits(document: DesignDocument, edits: readonly DesignEdit[], pageId?: string): DesignDocument {
  const nodes: Record<string, DesignNode> = Object.assign(Object.create(null), document.nodes);
  const parents = new Map(indexDesignParents(document));
  const replaced = new Set<string>();
  let rootIds = document.rootIds;
  let styles = document.styles;
  let variableCollections = document.variableCollections;
  let libraries = document.libraries;
  let prototypeStartId = document.prototypeStartId;
  let alternatives = document.alternatives;
  const isBoard = (id: string) => parents.get(id) === null && isDesignPrototypeBoard(nodes[id]);
  let annotations = document.annotations;
  const hasFrame = (id: string) => nodes[id]?.kind === 'frame';

  function siblings(parentId: string | null): readonly string[] {
    if (parentId === null) return rootIds;
    const parent = nodes[parentId];
    if (parent?.kind !== 'frame' || parent.instanceOf) throw invalidEdit('Choose an editable parent frame.');
    return parent.childIds;
  }

  function setOrder(parentId: string | null, order: readonly string[]) {
    if (parentId === null) {
      rootIds = order;
      return;
    }
    const parent = nodes[parentId];
    if (parent?.kind !== 'frame') throw invalidEdit('Choose a parent frame.');
    nodes[parentId] = { ...parent, childIds: order };
  }

  function removeSubtree(id: string) {
    const pending = [id];
    while (pending.length) {
      const childId = pending.pop() as string;
      const child = nodes[childId];
      if (child.kind === 'frame') child.childIds.forEach((descendantId) => pending.push(descendantId));
      delete nodes[childId];
      parents.delete(childId);
    }
  }

  for (const edit of edits) {
    if ('annotationId' in edit) {
      annotations = applyDesignAnnotationEdit(annotations ?? [], edit, hasFrame);
      continue;
    }
    if (edit.kind === 'addAlternatives') {
      const { boardIds } = edit;
      const groups = alternatives ?? [];
      // Only the source of a variation can already be grouped. Keep the user's adoption and group order intact.
      const source = edit.extend && groups.find((group) => group.boardIds.includes(boardIds[0]));
      const members = new Set(groups.flatMap((group) => group.boardIds));
      const additions = source ? boardIds.slice(1) : boardIds;
      if (boardIds.length < 2 || new Set(boardIds).size !== boardIds.length || !isBoard(boardIds[0])
        || additions.some((id) => !isBoard(id) || members.has(id))) throw invalidEdit('Choose distinct top-level boards outside existing alternatives.');
      const combined = source ? [...source.boardIds, ...additions] : boardIds;
      if (combined.length > 64) throw invalidEdit('Choose at most 64 artboards.');
      alternatives = source ? groups.map((group) => group === source ? { ...source, boardIds: combined } : group)
        : [...groups, { boardIds }];
      continue;
    }
    if (edit.kind === 'setBoardAdoption') {
      const groups = alternatives ?? [];
      const group = groups.find(({ boardIds }) => boardIds.includes(edit.boardId));
      if (!group || !isBoard(edit.boardId) || (!edit.adopted && group.adoptedId !== edit.boardId)) throw invalidEdit('Invalid alternative board.');
      // The last decision supplies the default for a new turn without an explicit target.
      alternatives = [...groups.filter((item) => item !== group), { boardIds: group.boardIds, adoptedId: edit.adopted ? edit.boardId : undefined }];
      continue;
    }
    if (edit.kind === 'setPrototypeStart') {
      const { boardId } = edit;
      if (boardId !== null && (parents.get(boardId) !== null || !isDesignPrototypeBoard(nodes[boardId]))) {
        throw invalidEdit('Choose a top-level artboard as the prototype start.');
      }
      prototypeStartId = boardId ?? undefined;
      continue;
    }
    if (edit.kind === 'linkLibrary') {
      if (edit.documentId === document.documentId) throw invalidEdit('A draft cannot link to itself.');
      libraries = { ...libraries, [edit.documentId]: edit.path };
      continue;
    }
    if (edit.kind === 'unlinkLibrary') {
      if (libraries && Object.hasOwn(libraries, edit.documentId)) {
        const remaining = { ...libraries };
        delete remaining[edit.documentId];
        libraries = Object.keys(remaining).length ? remaining : undefined;
      }
      continue;
    }
    if (edit.kind === 'setStyle') {
      const { styleId, style } = edit;
      const before = styles && Object.hasOwn(styles, styleId) ? styles[styleId] : undefined;
      const updated = Object.assign(Object.create(null) as Record<string, DesignStyle>, styles);
      if (before && before.kind !== style?.kind && styles) {
        const defaults = designStylesForModes(styles, document.documentId);
        // Resolve the last value in each board before unlinking the deleted resource.
        function detach(id: string, scopedStyles: DesignDocument['styles']) {
          const node = resolveDesignNodeStyles(nodes[id], scopedStyles, styleId);
          nodes[id] = node;
          if (node.kind === 'frame') node.childIds.forEach((child) => detach(child, scopedStyles));
        }
        for (const id of rootIds) {
          const root = nodes[id];
          const scoped = root.kind === 'frame' && root.variableModeIds
            ? designStylesForModes(styles, document.documentId, root.variableModeIds) : defaults;
          detach(id, scoped);
        }
        for (const [id, entry] of Object.entries(styles)) {
          if (entry.kind !== 'text') continue;
          const typography = resolveDesignVariableTarget(entry.typography, defaults, styleId);
          if (typography !== entry.typography) updated[id] = { ...entry, typography };
        }
      }
      if (style) updated[styleId] = before?.kind === 'text' && style.kind === 'text'
        ? { ...style, typography: clearChanged(before.typography, style.typography) } : style;
      else delete updated[styleId];
      styles = updated;
      continue;
    }
    if (edit.kind === 'setVariableCollection') {
      const { collectionId, collection } = edit;
      const before = variableCollections && Object.hasOwn(variableCollections, collectionId) ? variableCollections[collectionId] : undefined;
      const owns = (style: DesignStyle) => style.kind !== 'text' && (style.collectionId ?? defaultVariableCollectionId) === collectionId;
      if (!collection && Object.values(styles ?? {}).some(owns)) throw invalidEdit('Remove the variables in this collection first.');
      if (collection) variableCollections = { ...variableCollections, [collectionId]: collection };
      else if (before) {
        const updated = { ...variableCollections };
        delete updated[collectionId];
        variableCollections = updated;
      }
      const removed = new Set(Object.keys(before?.modes ?? {}).filter((id) => !Object.hasOwn(collection?.modes ?? {}, id)));
      if (removed.size) {
        styles = styles && Object.fromEntries(Object.entries(styles).map(([id, style]) => {
          if (style.kind === 'text' || !owns(style) || !style.modeValues) return [id, style];
          let variable = style;
          for (const mode of removed) if (Object.hasOwn(variable.modeValues ?? {}, mode)) {
            variable = withDesignVariableValue(variable, mode, undefined);
          }
          return [id, variable];
        }));
        const key = designVariableCollectionKey(document.documentId, collectionId);
        for (const [id, node] of Object.entries(nodes)) {
          if (node.kind === 'frame') nodes[id] = withoutDesignModes(node, key, removed);
        }
      }
      continue;
    }
    const { nodeId } = edit;
    const node = nodes[nodeId];
    if (edit.kind === 'insert') {
      if (node) throw invalidEdit('That layer ID is already in use.');
      if (edit.node.kind === 'frame' && edit.node.childIds.length) throw invalidEdit('Insert an empty frame.');
      setOrder(edit.parentId, [...siblings(edit.parentId), nodeId]);
      nodes[nodeId] = edit.node;
      parents.set(nodeId, edit.parentId);
      continue;
    }
    if (!node) throw invalidEdit('That layer is no longer in the document.');
    const parentId = parents.get(nodeId) ?? null;
    switch (edit.kind) {
      case 'move':
        nodes[nodeId] = bindDesignVariable(bindDesignVariable(node, 'x', undefined, edit.x), 'y', undefined, edit.y);
        break;
      case 'updateText':
        if (node.kind !== 'text') throw invalidEdit('Choose a text layer to edit.');
        nodes[nodeId] = bindDesignVariable({ ...node, text: edit.text, runs: rebaseDesignTextRuns(node.text, edit.text, node.runs) }, 'text', undefined);
        break;
      case 'update': {
        if (edit.node.kind !== node.kind) throw invalidEdit('A layer cannot change type.');
        const next = node.kind === 'frame' && edit.node.kind === 'frame'
          ? { ...edit.node, childIds: node.childIds }
          : edit.node;
        nodes[nodeId] = clearDesignChangedBindings(node, next);
        break;
      }
      case 'replaceSvg': {
        // Only an SVG import may switch between one vector and a group. Never remove
        // arbitrary frame contents, instance children or locked paths as a side effect.
        if (node.locked || !isDesignSvgRoot(node) || (node.kind === 'frame' && !isDesignSvgGroup(nodes, node))) {
          throw invalidEdit('Choose an editable SVG vector or SVG group.');
        }
        if (node.svgSource?.modified && !edit.allowModified) {
          throw invalidEdit('SVG_MODIFIED: The editable artwork changed since import. Inspect the current layers before replacing with allowModified:true.');
        }
        if (node.kind === 'frame') {
          for (const childId of node.childIds) {
            const child = nodes[childId];
            if (child.kind !== 'vector' || child.geometry.kind !== 'svg' || child.locked) throw invalidEdit('An SVG group can only replace unlocked SVG paths.');
            removeSubtree(childId);
          }
        }
        nodes[nodeId] = edit.node;
        replaced.add(nodeId);
        break;
      }
      case 'reorder':
      case 'reparent': {
        const destination = edit.kind === 'reparent' ? edit.parentId : parentId;
        if (destination === parentId && edit.beforeId === nodeId) break;
        for (let id = destination; id !== null; id = parents.get(id) ?? null) {
          if (id === nodeId) throw invalidEdit('A layer cannot be moved inside itself or a descendant.');
        }
        const order = siblings(destination).filter((id) => id !== nodeId);
        const index = edit.beforeId === null ? order.length : order.indexOf(edit.beforeId);
        if (index === -1) throw invalidEdit('Choose a layer in the destination frame.');
        order.splice(index, 0, nodeId);
        if (destination !== parentId) setOrder(parentId, siblings(parentId).filter((id) => id !== nodeId));
        setOrder(destination, order);
        parents.set(nodeId, destination);
        break;
      }
      case 'remove':
        setOrder(parentId, siblings(parentId).filter((id) => id !== nodeId));
        removeSubtree(nodeId);
        break;
    }
  }
  for (const [id, current] of Object.entries(nodes)) {
    const node = replaced.has(id) ? current : trackSvgEdits(document.nodes, nodes, id);
    if (node !== current) nodes[id] = node;
    if (node.kind !== 'frame') continue;
    const maskId = node.maskId && node.childIds.includes(node.maskId) ? node.maskId : undefined;
    const base = node.componentSet ? nodes[node.componentSet] : undefined;
    const componentSet = node.component && base?.kind === 'frame' && base.component && !base.componentSet ? node.componentSet : undefined;
    if (maskId !== node.maskId || componentSet !== node.componentSet) nodes[id] = { ...node, maskId, componentSet };
  }
  if (prototypeStartId && !isBoard(prototypeStartId)) prototypeStartId = undefined;
  annotations = removeOrphanedDesignAnnotations(annotations, hasFrame);
  try {
    const next = { ...document, rootIds, nodes, styles, libraries, variableCollections, prototypeStartId, annotations,
      alternatives: retainDesignAlternatives(alternatives, isBoard), pages: updateDesignPages(document, pageId, rootIds, annotations) };
    indexDesignParents(next);
    validateDesignComponents(next);
    validateNewDesignReferences(document, next);
    if (styles !== document.styles || variableCollections !== document.variableCollections) validateDesignVariableCollections(styles, variableCollections);
    return next;
  } catch (error) {
    throw invalidEdit(error instanceof Error ? error.message : 'Invalid design layer hierarchy.');
  }
}

// The source describes the imported paths, independent of root placement and naming.
// Imported groups own a flat list of paths. Unchanged children share their original object.
function trackSvgEdits(before: DesignDocument['nodes'], after: DesignDocument['nodes'], id: string): DesignNode {
  const previous = before[id];
  const node = after[id];
  if (!previous || !('svgSource' in previous) || !previous.svgSource || (node.kind !== 'frame' && node.kind !== 'vector')) return node;
  const source = previous.svgSource;
  if (!source.modified) {
    const changed = node.kind === 'frame' && previous.kind === 'frame'
      ? !sameDesignValue(previous.childIds, node.childIds) || node.childIds.some((child) => !sameDesignValue(after[child], before[child]))
      : node.kind === 'vector' && previous.kind === 'vector' && node !== previous && (node.opacity !== previous.opacity ||
        !sameDesignValue(node.geometry, previous.geometry) || !sameDesignValue(node.fills, previous.fills) || !sameDesignValue(node.strokes, previous.strokes));
    if (changed) return { ...node, svgSource: { ...source, modified: true } };
  }
  return node.svgSource === source ? node : { ...node, svgSource: source };
}

function invalidEdit(message: string): FeatureOperationFailure {
  return new FeatureOperationFailure({ code: 'INVALID_INPUT', message, retryable: false });
}
