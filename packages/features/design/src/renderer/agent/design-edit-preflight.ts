import { applyDesignEdits } from '../../contracts/apply-design-edits.js';
import { isDesignPrototypeBoard, type DesignEdit, type DesignNode, type DesignText } from '../../contracts/document.js';
import { designQuickChecks } from '../../contracts/inspection/layout-checks.js';
import { designDependencies } from '../../contracts/inspection/design-dependencies.js';
import { sameDesignValue } from '../../contracts/inspection/document-diff.js';
import { projectDesignComponents } from '../components/design-components.js';
import { selectedBranches } from '../design-canvas-edits.js';
import type { Bounds } from '../design-geometry.js';
import { designLayerOrder } from '../design-layer-drop.js';
import { resolveDesignScene } from '../design-layout.js';
import { designTextLineCounts, measureDesignText } from '../design-text.js';
import { auditDesignBoard, designAuditPage } from './design-board-audit.js';
import { boundsAreClipped } from './design-clipping-groups.js';
import type { DesignCommandContext } from './design-command.js';
import { designLayerEntry } from './design-layer-inspection.js';
import { reportBounds, reportSize } from './design-report-geometry.js';

type TrialLayer = ReturnType<typeof designLayerEntry> & { width: number; height: number; temporary?: boolean; visibleBounds?: Bounds | null };

function sameBounds(a: Bounds | null, b: Bounds | null) {
  return a === b || (a !== null && b !== null && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);
}

// Instance children are projected from a local or shared master and do not appear in the edit list.
export function checkInstanceWebLayers(view: DesignCommandContext, edits: readonly DesignEdit[], batchDocument?: DesignCommandContext['document']) {
  const changesSource = edits.some((edit) => {
    if (edit.kind !== 'insert' && edit.kind !== 'update') return false;
    if (edit.node.kind !== 'frame' || !edit.node.instanceOf) return false;
    const before = view.document.nodes[edit.nodeId];
    return before?.kind !== 'frame' || before.instanceOf !== edit.node.instanceOf;
  });
  if (!changesSource) return;
  const projected = projectDesignComponents(batchDocument ?? applyDesignEdits(view.document, edits), view.resources);
  for (const [id, node] of Object.entries(projected.nodes)) {
    if (node.kind !== 'web' || !node.url) continue;
    const before = view.projected.nodes[id];
    if (before?.kind !== 'web' || before.url !== node.url) throw new Error('Network access is required to add a web preview through a component.');
  }
}

// Child membership is attributed to the inserted, moved or removed child, as in design_diff.
function sameLayerProperties(before: DesignNode | undefined, after: DesignNode | undefined) {
  if (before?.kind === 'frame' && after?.kind === 'frame' && before.childIds !== after.childIds) {
    return sameDesignValue({ ...before, childIds: after.childIds }, after);
  }
  return sameDesignValue(before, after);
}

// Compare the final authored state once per target. Repeated edits can cancel each other.
function changedEditTargets(before: DesignCommandContext, after: DesignCommandContext, edits: readonly DesignEdit[]) {
  const targets = new Set<string>();
  const ordered = new Set<string>();
  for (const edit of edits) {
    if (!('nodeId' in edit)) continue;
    targets.add(edit.nodeId);
    if (edit.kind === 'reorder' || edit.kind === 'reparent') ordered.add(edit.nodeId);
  }
  for (const id of targets) {
    const parent = before.scene[id]?.parentId;
    if (parent !== after.scene[id]?.parentId || !sameLayerProperties(before.document.nodes[id], after.document.nodes[id])) continue;
    if (parent !== undefined && ordered.has(id)) {
      // Only compare surviving siblings so unrelated inserts and removals don't count as moves.
      const index = (view: DesignCommandContext, other: DesignCommandContext) => designLayerOrder(view.document, parent).ids
        .filter((child) => other.scene[child]?.parentId === parent).indexOf(id);
      if (index(before, after) !== index(after, before)) continue;
    }
    targets.delete(id);
  }
  return targets;
}

function sameLayout(before: DesignCommandContext, after: DesignCommandContext, id: string) {
  const prior = before.scene[id], box = after.scene[id];
  return prior && prior.parentId === box.parentId && prior.width === box.width && prior.height === box.height
    && sameBounds(prior.paintBounds, box.paintBounds) && sameBounds(prior.visibleBounds, box.visibleBounds)
    && sameLayerProperties(before.projected.nodes[id], after.projected.nodes[id]);
}

// A local edit can change many projections. Keep the global impact separate from the branch diagnostics.
function layoutImpact(before: DesignCommandContext, after: DesignCommandContext, direct: Set<string>) {
  const boards = new Set<string>();
  const instances = new Set<string>();
  const variants = new Set<string>();
  const changed = new Set<string>();
  let wrapChangedCount = 0;
  // Repeated instances share resolved text nodes unless the copy or the style was overridden.
  const wraps = new Map<DesignText, { width: number; count: number }>();
  function wrapCount(node: DesignText, width: number) {
    const cached = wraps.get(node);
    if (cached?.width === width) return cached.count;
    const count = designTextLineCounts(node, width).wraps;
    wraps.set(node, { width, count });
    return count;
  }
  function includeAncestors(view: DesignCommandContext, id: string) {
    for (let key: string | null = id; key; key = view.scene[key].parentId) {
      const node = view.projected.nodes[key];
      if (node.kind !== 'frame') continue;
      if (node.instanceOf) instances.add(key);
      if (node.component && node.componentSet) variants.add(key);
      if (!view.scene[key].parentId && isDesignPrototypeBoard(node)) boards.add(key);
    }
  }
  for (const id of Object.keys(after.scene)) {
    const box = after.scene[id];
    const prior = before.scene[id];
    const node = after.projected.nodes[id];
    const old = before.projected.nodes[id];
    if (!direct.has(id) && sameLayout(before, after, id)) continue;
    changed.add(id);
    includeAncestors(after, id);
    if (prior && prior.parentId !== box.parentId) includeAncestors(before, id);
    if (node.kind === 'text' && (prior?.width !== box.width || !sameLayerProperties(old, node))) {
      const previous = old?.kind === 'text' ? wrapCount(old, prior.width) : 0;
      if (previous !== wrapCount(node, box.width)) wrapChangedCount++;
    }
  }
  for (const id of Object.keys(before.scene)) if (!after.scene[id]) includeAncestors(before, id);
  const impact = { changedCount: direct.size, boardCount: boards.size, instanceCount: instances.size, variantCount: variants.size,
    wrapChanged: wrapChangedCount > 0, wrapChangedCount };
  return { impact, changed, boards };
}

function trialBranches(view: DesignCommandContext, roots: ReadonlySet<string> | undefined, ids: Set<string>) {
  const branches = new Set<string>();
  for (const id of ids) {
    if (!view.scene[id]) continue;
    let key = id;
    while (view.scene[key].parentId && !roots?.has(key)) {
      const node = view.projected.nodes[key];
      if (node.kind === 'frame' && (node.component || node.instanceOf)) break;
      key = view.scene[key].parentId!;
    }
    branches.add(key);
  }
  return selectedBranches([...branches], view.scene);
}

export function designDeletionImpact(view: DesignCommandContext, roots: readonly string[]) {
  const removed = new Set(roots);
  let affectedInstanceCount = 0;
  for (const id of removed) {
    const node = view.document.nodes[id];
    if (node.kind !== 'frame') continue;
    if (node.instanceOf) affectedInstanceCount++;
    for (const child of node.childIds) removed.add(child);
  }
  const external = designDependencies(view.document, removed, true).filter(({ id }) => !removed.has(id));
  const blocking = external.filter(({ kind }) => kind === 'prototype' || kind === 'instance');
  return { estimatedRemovedCount: removed.size, descendantCount: removed.size - roots.length, affectedInstanceCount,
    externalReferenceCount: external.length, blockingReferenceCount: blocking.length,
    externalReferences: (blocking.length ? blocking : external).slice(0, 32) };
}

export function designCandidate(view: DesignCommandContext, document: DesignCommandContext['document']) {
  const projected = projectDesignComponents(document, view.resources);
  const scene = resolveDesignScene(view.layoutEngine, projected, measureDesignText);
  // Trials and historical reads may reuse a completed script only with the same inputs and solved size.
  const scriptResults = view.scriptResults?.size ? new Map([...view.scriptResults].filter(([id]) => {
    const prior = view.projected.nodes[id];
    const next = projected.nodes[id];
    return prior?.kind === 'script' && next?.kind === 'script' && prior.scriptPath === next.scriptPath
      && sameDesignValue(prior.scriptInputs, next.scriptInputs) && view.scene[id].width === scene[id].width && view.scene[id].height === scene[id].height;
  })) : undefined;
  return { ...view, document, projected, scene, scriptResults };
}

type LayoutPlan = { edits: readonly DesignEdit[]; ids: readonly string[] };

export async function inspectPlannedLayout(view: DesignCommandContext, roots: ReadonlySet<string> | undefined, revision: string,
  plan: LayoutPlan, candidate: DesignCommandContext, options: {
    scope: unknown; validation: unknown; signal: AbortSignal; compact: boolean;
    step?: { before: DesignCommandContext; plan: LayoutPlan };
  }) {
  const { scope: requested, validation = 'layout', signal, compact, step } = options;
  const { scene, projected } = candidate;
  const targets = new Set(plan.ids.filter((id) => Object.hasOwn(scene, id)));
  const direct = changedEditTargets(view, candidate, plan.edits);
  const { impact, changed, boards } = layoutImpact(view, candidate, direct);
  async function inspect(ids: readonly string[]) {
    const preset = validation === 'full' || validation === 'stress' ? 'full' : undefined;
    const audit = await auditDesignBoard({ ...candidate, signal, preset }, ids, revision, validation === 'layout' ? designQuickChecks : undefined);
    const { checked, issues, summary, issueCount, checkedRules, skippedRules } = designAuditPage(audit, 0, compact ? 8_000 : 85_000, compact ? 5 : Infinity);
    return { checked, issues, summary, issueCount, checkedRules, skippedRules };
  }
  // Only narrow quick checks on a continuation. Compare the solved scenes so reflow and
  // instance projections are checked even outside the command targets. Impact stays cumulative.
  const incremental = compact && !requested && validation === 'layout' && step && step.plan.edits.every(edit => 'nodeId' in edit);
  if (incremental) {
    const affected = new Set<string>();
    const edits = changedEditTargets(step.before, candidate, step.plan.edits);
    for (const id of Object.keys(scene)) if (edits.has(id) || !sameLayout(step.before, candidate, id)) affected.add(id);
    const layerCount = affected.size;
    for (const id of step.plan.ids) if (Object.hasOwn(scene, id)) affected.add(id);
    const scope = selectedBranches([...affected], scene);
    return { scope: 'step', auditScope: 'step', impact, layerCount, ...await inspect(scope) };
  }
  const branches = new Set([...direct, ...targets]);
  for (const edit of plan.edits) {
    if (edit.kind !== 'remove' && edit.kind !== 'reparent') continue;
    const parent = view.scene[edit.nodeId]?.parentId;
    if (parent && !roots?.has(edit.nodeId)) branches.add(parent);
  }
  // Shared style edits can affect the whole document without naming a layer. An empty match affects none.
  const sharedEdit = plan.edits.some((edit) => !('nodeId' in edit));
  const documentScope = requested === 'document' || (sharedEdit && !roots);
  if (sharedEdit && roots) for (const id of roots) branches.add(id);
  const scope = documentScope ? projected.rootIds : trialBranches(candidate, roots, branches);
  // A stress test must see siblings of the edited text and all affected instances, even
  // when the task selection is a single label. Keep the returned layer list local.
  const stress = validation === 'stress' && !documentScope;
  const auditAll = validation === 'audit' || validation === 'full';
  const auditRoots = stress ? selectedBranches([...new Set([...scope, ...boards])].filter((id) => !!scene[id]), scene)
    : auditAll ? projected.rootIds : scope;
  const report = await inspect(auditRoots);
  const layers: TrialLayer[] = [];
  let layerCount = 0;
  let length = 0;
  function add(id: string) {
    const box = scene[id];
    const before = view.scene[id];
    if (!changed.has(id)) return;
    layerCount++;
    if (compact || layers.length >= 256 || length >= 65_000) return;
    const layer = { ...designLayerEntry(candidate, id), ...reportSize(box), temporary: !before || undefined,
      visibleBounds: boundsAreClipped(box.paintBounds, box.visibleBounds) ? box.visibleBounds && reportBounds(box.visibleBounds) : undefined };
    length += JSON.stringify(layer).length + 1;
    if (length <= 65_000) layers.push(layer);
  }
  // Return command targets first, followed by inserted children and other layers moved by reflow.
  for (const id of targets) add(id);
  const stack = [...scope].reverse();
  while (stack.length) {
    const id = stack.pop()!;
    if (!targets.has(id)) add(id);
    const node = projected.nodes[id];
    if (node.kind === 'frame') for (let i = node.childIds.length - 1; i >= 0; i--) stack.push(node.childIds[i]);
  }
  return { scope: documentScope ? 'document' : 'branch', auditScope: stress ? 'affectedBoards' : auditAll || documentScope ? 'document' : 'branch',
    ...report, impact, layerCount, layers: compact ? undefined : layers };
}
