import type { DesignMcpRead, DesignMcpReadResult } from '../../contracts/design-mcp.js';
import type { DesignAnnotation } from '../../contracts/design-annotations.js';
import { isDesignPrototypeBoard, type DesignDocument } from '../../contracts/document.js';
import type { DesignCommandContext } from '../agent/design-command.js';
import { inspectDesignLayers } from '../agent/design-layer-inspection.js';
import { hasDesignLayerFilter } from '../agent/design-layer-query.js';
import type { PrepareDesignFonts } from '../agent/design-text-measurement.js';
import { designPreviewRegion } from '../export/design-export-scene.js';
import { designResumeContext } from '../agent/design-resume.js';
import type { Bounds } from '../design-geometry.js';

export type DesignMcpCanvasView = DesignCommandContext & Readonly<{
  name: string;
  pageId?: string;
  revision: string;
  selection: readonly string[];
  prepareFonts?: PrepareDesignFonts;
  preview(ids: readonly string[], signal: AbortSignal, networkAccess: false, rect?: Bounds, scale?: number, grid?: boolean, candidate?: DesignCommandContext): Promise<{ image: string; bounds: Bounds }>;
}>;

const maxPageChars = 35_000;
const maxAnnotationsPerPage = 64;

function* annotationEntries(items: readonly DesignAnnotation[]) {
  for (const item of items) {
    if (item.kind !== 'note' || (item.text.length <= maxPageChars && JSON.stringify(item).length <= maxPageChars)) {
      yield item;
      continue;
    }
    // Even fully escaped text fits the page with its metadata. Keep surrogate pairs together.
    for (let start = 0; start < item.text.length;) {
      let end = Math.min(start + 5_000, item.text.length);
      const last = item.text.charCodeAt(end - 1);
      if (end < item.text.length && last >= 0xd800 && last <= 0xdbff) end--;
      yield { ...item, text: item.text.slice(start, end), textOffset: start, textLength: item.text.length };
      start = end;
    }
  }
}

function annotationPage({ document, scene }: DesignMcpCanvasView, layerIds: readonly string[] | undefined,
  offset = 0, limit = maxAnnotationsPerPage) {
  const scope = new Set(layerIds);
  function matches(frameId?: string) {
    for (let id = frameId; id; id = scene[id]?.parentId ?? undefined) {
      if (scope.has(id)) return true;
    }
    return false;
  }
  const all = document.annotations ?? [];
  const items = layerIds ? all.filter((item) => matches(item.anchor.frameId) || (item.kind === 'note' && matches(item.target?.frameId))) : all;
  const pageSize = Math.min(limit, maxAnnotationsPerPage);
  const annotations: DesignAnnotation[] = [];
  let chars = 0;
  let cursor = 0;
  for (const annotation of annotationEntries(items)) {
    if (cursor < offset) { cursor++; continue; }
    const size = JSON.stringify(annotation).length + 1;
    if (annotations.length === pageSize || (annotations.length && chars + size > maxPageChars)) {
      return { annotations, nextOffset: cursor };
    }
    annotations.push(annotation);
    chars += size;
    cursor++;
  }
  return { annotations };
}

export async function readDesignMcpCanvas(
  view: DesignMcpCanvasView, read: DesignMcpRead, focus: (ids: readonly string[]) => void, signal: AbortSignal, baseDocument?: DesignDocument,
): Promise<DesignMcpReadResult> {
  const { revision, selection, document: { documentId } } = view;
  signal.throwIfAborted();
  if (read.kind !== 'active') {
    if (read.documentId !== undefined && read.documentId !== documentId) throw new Error('The active design changed. Call get_active_design again.');
    if (read.revision !== undefined && read.revision !== revision) throw new Error('The design revision changed. Call get_active_design again.');
  }
  const simulate = (read.kind === 'inspect' || read.kind === 'preview') && read.simulate;
  if (simulate) {
    if (read.kind === 'inspect' && (read.baseRevision !== undefined || read.changesOnly !== undefined
      || !['index', 'layers', 'audit', 'layout'].includes(read.mode ?? 'layers'))) throw new Error('Simulate with index, layers, layout, audit or preview on one revision.');
    // Only geometry overrides from the strict read schema enter the planner. No editor or save callbacks.
    const { planTaskEdit } = await import('../agent/design-edit-plan.js');
    const operations = simulate.map(({ id, coordinateSpace, ...fields }) => ({ action: 'update', ids: [id], coordinateSpace, fields }));
    const result = await planTaskEdit(view, undefined, undefined, [], { action: 'batch', fields: { operations }, dryRun: true }, signal);
    if (!result.batchDocument) throw new Error('Choose unlocked, authored layers for simulation. Check operation ' + result.operationIndex + '.');
    const { designCandidate } = await import('../agent/design-edit-preflight.js');
    view = { ...view, ...designCandidate(view, result.batchDocument) };
  }
  const { document, scene } = view;
  const identity = { documentId, revision, canEditSharedResources: false, simulated: simulate ? true : undefined };
  const visible = (id: string) => scene[id]?.visible && scene[id].visibleBounds;
  function suggestedTargets() {
    const selected = selection.filter(visible);
    if (selected.length) return selected;
    const first = document.rootIds.find((id) => isDesignPrototypeBoard(document.nodes[id]) && visible(id)) ?? document.rootIds.find(visible);
    return first ? [first] : [];
  }
  signal.throwIfAborted();

  if (read.kind === 'active') {
    focus(suggestedTargets());
    return { content: JSON.stringify({ name: view.name, ...identity, ...designResumeContext(document, scene),
      selection: selection.slice(0, 64), selectionCount: selection.length }) };
  }
  if (read.kind === 'measure') {
    const { measureDesignTextBatch } = await import('../agent/design-text-measurement.js');
    const items = await measureDesignTextBatch(read.items, signal, view);
    return { content: JSON.stringify({ documentId, revision, items }) };
  }
  if (read.kind === 'diff') {
    if (read.offset && !read.revision) throw new Error('Pass revision with the diff cursor.');
    if (baseDocument?.documentId !== documentId) throw new Error('BASE_REVISION_UNAVAILABLE: Capture a baseline with get_active_design before editing.');
    const { designDocumentDiff } = await import('../../contracts/inspection/document-diff.js');
    signal.throwIfAborted();
    return { content: JSON.stringify({ documentId, ...designDocumentDiff(baseDocument, document, read.baseRevision, revision, read.offset) }) };
  }
  const batch = read.layerIds;
  if (read.layerId && batch) throw new Error('Choose layerId or layerIds.');
  const layerIds = batch ? [...new Set(batch)] : read.layerId ? [read.layerId] : undefined;
  if ((read.kind !== 'inspect' || (read.mode !== 'references' && !read.changesOnly)) && layerIds?.some((id) => !Object.hasOwn(scene, id))) throw new Error('A requested layer is missing from the active design.');

  if (read.kind === 'preview') {
    if (read.rect && !layerIds) throw new Error('Pass the board layerId with the preview rectangle.');
    const target = layerIds ?? suggestedTargets();
    const { rect, grid, coordinateSpace } = designPreviewRegion(view.projected, scene, target, read.rect, read.layout);
    if (!target.some(visible)) throw new Error('Choose a visible layer or artboard to preview.');
    if (!simulate) focus(target);
    const { image, ...preview } = await view.preview(target, signal, false, rect, read.scale, grid, simulate ? view : undefined);
    return { image, content: JSON.stringify({ documentId, revision, simulated: identity.simulated, layerIds: target, ...preview, coordinateSpace }) };
  }
  // Never infer a raw source request from the selection or a draft with a single root.
  if (read.mode === 'svg' && !layerIds) throw new Error('Pass the imported SVG root layerId to read its saved source.');
  if (read.mode === 'annotations') {
    if (hasDesignLayerFilter(read) || read.maxDepth !== undefined || read.checks || read.preset || read.includeExpectedOverlaps !== undefined) {
      throw new Error('Annotation inspection supports layer roots, offset and limit.');
    }
    const page = annotationPage(view, layerIds, read.offset, read.limit);
    focus(layerIds ?? suggestedTargets());
    return { content: JSON.stringify({ ...identity, scope: layerIds ? 'layers' : 'document', layerIds, ...page }) };
  }
  const { inspection, focusIds } = await inspectDesignLayers(
    { ...view, signal, resolvedProperties: true, baseline: baseDocument }, layerIds ?? document.rootIds, revision, { ...read, ids: layerIds, scope: layerIds ? undefined : 'document' }, !layerIds, selection, maxPageChars,
  );
  signal.throwIfAborted();
  if (!simulate && read.mode !== 'capabilities') focus(layerIds || hasDesignLayerFilter(read) ? focusIds : suggestedTargets());
  return { content: JSON.stringify({ ...identity, ...inspection, ...(layerIds ? { scope: 'layers', layerIds } : {}) }) };
}
