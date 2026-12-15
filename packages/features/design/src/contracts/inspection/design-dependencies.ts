import { designNodeAssetPaths } from '../design-image-references.js';
import { designResourceParts } from '../design-resource-id.js';
import { isDesignPrototypeBoard, type DesignDocument } from '../document.js';
import type { DesignVariableTarget } from '../design-variables.js';

type ReferenceKind = 'prototype' | 'instance' | 'variant' | 'mask' | 'alias' | 'binding' | 'asset';
type Reference = { id: string; targetId: string; kind: ReferenceKind; field: string };

// Keep references on their authored owners. Projected copies would multiply the same binding.
export function designDependencies(document: DesignDocument, targets: ReadonlySet<string>, layersOnly = false) {
  const references: Reference[] = [];
  function add(id: string, targetId: string | undefined, kind: ReferenceKind, field: string) {
    if (targetId && targets.has(targetId)) references.push({ id, targetId, kind, field });
  }
  function bindings(id: string, target: DesignVariableTarget | undefined, prefix = '') {
    for (const [field, key] of Object.entries(target?.variableIds ?? {})) add(id, key, 'binding', prefix + field);
  }
  for (const [id, node] of Object.entries(document.nodes)) {
    if (node.interaction && 'targetId' in node.interaction) add(id, node.interaction.targetId, 'prototype', 'interaction.targetId');
    if (node.kind === 'frame') {
      add(id, node.instanceOf, 'instance', 'instanceOf');
      add(id, node.componentSet, 'variant', 'componentSet');
      add(id, node.maskId, 'mask', 'maskId');
    }
    if (layersOnly) continue;
    bindings(id, node);
    if (node.kind === 'frame') bindings(id, node.layout, 'layout.');
    bindings(id, node.shadow, 'shadow.');
    add(id, node.shadow?.styleId, 'binding', 'shadow.color');
    if (node.kind === 'text') {
      add(id, node.textStyleId, 'binding', 'textStyleId');
      node.runs?.forEach((run, i) => add(id, run.styleId, 'binding', 'runs.' + i + '.color'));
    }
    for (const field of ['fills', 'strokes'] as const) {
      if (field === 'fills' && node.kind === 'image') continue;
      const paints = field === 'strokes' ? node.strokes : node.kind !== 'image' && node.fills;
      if (!paints) continue;
      paints.forEach((paint, i) => {
        const path = field + '.' + i + '.';
        bindings(id, paint, path);
        add(id, paint.styleId, 'binding', path + 'color');
        paint.gradient?.stops.forEach((stop, j) => add(id, stop.styleId, 'binding', path + 'gradient.stops.' + j + '.color'));
      });
    }
    for (const path of new Set(designNodeAssetPaths(node))) add(id, path, 'asset', node.kind === 'script' && node.scriptPath === path ? 'scriptPath' : 'assetPath');
  }
  if (!layersOnly) for (const [id, style] of Object.entries(document.styles ?? {})) {
    if (style.kind === 'text') bindings(id, style.typography, 'typography.');
    else {
      add(id, style.aliasId, 'alias', 'aliasId');
      for (const [mode, key] of Object.entries(style.modeAliasIds ?? {})) add(id, key, 'alias', 'modeAliasIds.' + mode);
    }
  }
  return references;
}

type ReferenceProblem = { kind: 'invalidPrototype' | 'invalidAlias'; id: string; targetId: string; reason: string };

export function designReferenceProblems(document: DesignDocument, layerIds?: ReadonlySet<string>) {
  const issues: ReferenceProblem[] = [];
  const roots = new Set(document.rootIds);
  for (const id of layerIds ?? Object.keys(document.nodes)) {
    const node = document.nodes[id];
    if (!node?.interaction || !('targetId' in node.interaction)) continue;
    const { targetId } = node.interaction;
    if (!roots.has(targetId) || !isDesignPrototypeBoard(document.nodes[targetId])) {
      issues.push({ kind: 'invalidPrototype', id, targetId, reason: 'interaction.targetId must identify a top-level prototype board.' });
    }
  }

  // Shared definitions have no spatial bounds. A region only needs its authored links.
  if (layerIds) return issues;
  // As in the variable picker, include aliases across all modes. Walk iteratively for long imported chains.
  const edges = new Map<string, string[]>();
  const styles = document.styles ?? {};
  for (const [id, style] of Object.entries(styles)) {
    if (style.kind === 'text') continue;
    for (const targetId of new Set([style.aliasId, ...Object.values(style.modeAliasIds ?? {})])) {
      if (!targetId) continue;
      const library = designResourceParts(targetId);
      if (library && Object.hasOwn(document.libraries ?? {}, library.documentId)) continue;
      if (!Object.hasOwn(styles, targetId) || styles[targetId].kind !== style.kind) {
        issues.push({ kind: 'invalidAlias', id, targetId, reason: 'Alias must reference an existing variable of the same kind.' });
        continue;
      }
      if (!edges.has(id)) edges.set(id, []);
      edges.get(id)!.push(targetId);
    }
  }
  const done = new Set<string>();
  const active = new Set<string>();
  for (const first of edges.keys()) {
    if (done.has(first)) continue;
    const stack = [first];
    while (stack.length) {
      const id = stack[stack.length - 1];
      active.add(id);
      const targetId = edges.get(id)?.pop();
      if (!targetId) {
        active.delete(id);
        done.add(id);
        stack.pop();
      } else if (active.has(targetId)) {
        issues.push({ kind: 'invalidAlias', id, targetId, reason: 'Circular variable alias.' });
      } else if (!done.has(targetId)) stack.push(targetId);
    }
  }
  return issues;
}

// Older files must remain readable and editable while users repair existing broken links.
export function validateNewDesignReferences(before: DesignDocument, after: DesignDocument) {
  const problems = designReferenceProblems(after);
  if (!problems.length) return;
  const existing = new Set(designReferenceProblems(before).map((issue) => JSON.stringify(issue)));
  const added = problems.find((issue) => !existing.has(JSON.stringify(issue)));
  if (added) throw new Error(added.id + ' → ' + added.targetId + ': ' + added.reason);
}
