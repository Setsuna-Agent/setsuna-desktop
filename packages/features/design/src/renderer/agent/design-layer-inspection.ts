import { designDiagnosticScope, matchingDesignLayers, hasDesignLayerFilter } from './design-layer-query.js';
import { designLayerGeometry } from './layout/design-layer-geometry.js';
import { designResumeContext } from './design-resume.js';
import type { DesignCommandContext } from './design-command.js';
import { designDependencies } from '../../contracts/inspection/design-dependencies.js';
import { designSourcePage } from '../../contracts/design-task.js';
import { designSvgSummary } from '../../contracts/design-references.js';
import { designLayerCapabilities } from '../../contracts/inspection/layer-capabilities.js';
import { reportBounds } from './design-report-geometry.js';

const maxPageLayerChars = 35_000;
const maxLayerChars = 32_000;

export function designLayerEntry(view: DesignCommandContext, id: string) {
  const { parentId, paintBounds, locked } = view.scene[id];
  const node = view.projected.nodes[id];
  const authored = view.document.nodes[id];
  const viewport = authored && 'svgSource' in authored && authored.svgSource?.viewport;
  const { width, height } = view.scene[id];
  const svgPlacement = viewport ? {
    viewport: reportBounds({ x: viewport.x * width, y: viewport.y * height, width: viewport.width * width, height: viewport.height * height }),
    content: reportBounds({ x: -viewport.x * width, y: -viewport.y * height, width, height }),
  } : undefined;
  const entry = { id, parentId, name: node.name?.slice(0, 120), kind: node.kind, bounds: reportBounds(paintBounds),
    projected: !authored || undefined, locked: locked || undefined, svgPlacement, svgSource: designSvgSummary(authored) };
  if (node.kind !== 'text') return entry;
  // A long paragraph must not crowd all the other matches out of the index.
  if (node.text.length <= 160) return { ...entry, text: node.text };
  const text = node.text.slice(0, 160).replace(/[\uD800-\uDBFF]$/u, '');
  return { ...entry, text, textLength: node.text.length };
}

export async function inspectDesignLayers(view: DesignCommandContext & { resolvedProperties?: boolean; signal?: AbortSignal; baseline?: DesignCommandContext['document'] }, ids: readonly string[], revision: string, args: Record<string, unknown>, documentScope: boolean, selection: readonly string[], reportBudget?: number) {
  const { mode, offset, maxDepth, limit } = args;
  const filtered = hasDesignLayerFilter(args);
  if (args.geometry !== undefined && typeof args.geometry !== 'boolean') throw new Error('geometry must be a boolean.');
  if (args.scope !== undefined && args.scope !== 'selection' && args.scope !== 'document') throw new Error('Choose selection or document scope.');
  if (args.revision !== undefined && args.revision !== revision) throw new Error('Design revision changed. Restart inspection.');
  if (offset !== undefined && (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0)) throw new Error('Invalid layer offset.');
  if (limit !== undefined && (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 256)) throw new Error('Choose a page limit between 1 and 256.');
  const start = typeof offset === 'number' ? offset : 0;
  if (args.changesOnly !== undefined || args.baseRevision !== undefined) {
    if (mode !== 'audit' || args.changesOnly !== true || typeof args.baseRevision !== 'string' || maxDepth !== undefined) {
      throw new Error('Use changesOnly:true with mode:"audit" and baseRevision.');
    }
    if (view.baseline?.documentId !== view.document.documentId) throw new Error('BASE_REVISION_UNAVAILABLE: Inspect the active draft before editing.');
    if (ids.some((id) => !Object.hasOwn(view.scene, id) && !Object.hasOwn(view.baseline!.nodes, id))) throw new Error('Unknown layer in both revisions.');
    const { compareDesignAudits } = await import('./design-audit-delta.js');
    const inspection = await compareDesignAudits(view, view.baseline, ids, revision, args, start, limit, reportBudget);
    return { inspection, focusIds: inspection.affectedBoards.filter((id) => Object.hasOwn(view.scene, id)) };
  }
  if (mode === 'layout' || mode === 'audit') {
    if (maxDepth !== undefined) throw new Error('Use layers or index mode to limit depth.');
    const { branches, region } = designDiagnosticScope(view, ids, args);
    const reportView = { ...view, region, preset: args.preset };
    if (mode === 'audit') {
      const { auditDesignBoard, designAuditPage } = await import('./design-board-audit.js');
      const report = await auditDesignBoard(reportView, branches, revision, args.checks, args.includeExpectedOverlaps === true);
      return { inspection: designAuditPage(report, start, reportBudget, limit), focusIds: branches };
    }
    const { designLayoutReport, maxLayoutPageLayers } = await import('./design-layout-report.js');
    const pageSize = Math.min(limit ?? maxLayoutPageLayers, maxLayoutPageLayers);
    const inspection = await designLayoutReport(reportView, branches, revision, start, args.includeExpectedOverlaps === true, args.checks, pageSize, reportBudget);
    return { inspection, focusIds: branches };
  }
  if (args.preset !== undefined || args.checks !== undefined || args.includeExpectedOverlaps !== undefined) throw new Error('Use layout mode to request layout checks.');
  if (mode === 'capabilities') {
    return { inspection: { revision, ...designLayerCapabilities(args.layerKind) }, focusIds: [] };
  }
  if (mode === 'references') {
    if (!Array.isArray(args.ids) || !args.ids.length || args.ids.length > 256 || args.ids.some((id) => typeof id !== 'string' || !id)
      || filtered || maxDepth !== undefined) throw new Error('Supply 1 to 256 layer IDs, style IDs or asset paths without filters.');
    const all = designDependencies(view.document, new Set(args.ids));
    const references = [];
    let length = 0;
    for (let i = start; i < all.length && references.length < (limit ?? 64); i++) {
      length += JSON.stringify(all[i]).length;
      if (references.length && length > maxPageLayerChars) break;
      references.push(all[i]);
    }
    const next = start + references.length;
    const inspection = { revision, total: all.length, references, nextOffset: next < all.length ? next : undefined };
    return { inspection, focusIds: references.map(({ id }) => id).filter((id) => Object.hasOwn(view.scene, id)) };
  }
  if (mode === 'svg') {
    if (filtered || maxDepth !== undefined || ids.length !== 1) throw new Error('Read SVG source with a single layer ID and no filters.');
    const id = ids[0];
    const node = view.document.nodes[id];
    const source = node && 'svgSource' in node && node.svgSource;
    if (!source) throw new Error('No saved SVG source for this layer. Inspect its editable geometry instead.');
    const { markup } = source;
    const page = designSourcePage(markup, start, maxLayerChars, maxPageLayerChars);
    const inspection = { revision, id, ...designSvgSummary(node), markup: page.content, nextOffset: page.nextOffset };
    return { inspection, focusIds: ids };
  }
  if (mode !== undefined && mode !== 'layers' && mode !== 'index') throw new Error('Unknown inspection mode.');
  const metadataOnly = mode === 'index' && Array.isArray(args.ids) && !args.ids.length && args.scope === undefined;
  const context = start === 0 && !filtered && (documentScope || metadataOnly) ? designResumeContext(view.document, view.scene) : {};
  const compact = mode === 'index';
  const maxLayers = compact ? 256 : 64;
  const pageSize = Math.min(limit ?? maxLayers, maxLayers);
  const layers = [];
  let index = 0;
  let chars = 0;
  let hasMore = false;
  for (const id of matchingDesignLayers(view, ids, args)) {
    const node = view.projected.nodes[id];
    if (index < start) { index += 1; continue; }
    if (layers.length === pageSize) { hasMore = true; break; }
    const fields = compact ? designLayerEntry(view, id) : designLayerProperties(view, id);
    const properties = args.geometry === true ? { ...fields, geometry: designLayerGeometry(view, id) } : fields;
    const fullSize = JSON.stringify(properties).length;
    const entry = !compact && fullSize > maxLayerChars
      ? { ...properties, node: { kind: node.kind, name: node.name?.slice(0, 120), abbreviated: true } }
      : properties;
    const size = entry === properties ? fullSize : JSON.stringify(entry).length;
    if (layers.length && chars + 1 + size > maxPageLayerChars) { hasMore = true; break; }
    layers.push(entry);
    chars += size + (layers.length > 1 ? 1 : 0);
    index += 1;
  }
  const focusIds = filtered || start > 0 ? layers.map(({ id }) => id) : ids;
  const inspection = { revision, ...context, scope: documentScope ? 'document' : 'selection', selection: selection.slice(0, 64), selectionCount: selection.length, layers, ...(hasMore ? { nextOffset: index } : {}) };
  return { inspection, focusIds };
}

function designLayerProperties(view: DesignCommandContext & { resolvedProperties?: boolean }, id: string) {
  const { parentId, locked, visible, paintBounds, visibleBounds } = view.scene[id];
  const authored = view.document.nodes[id];
  const node = view.resolvedProperties ? view.projected.nodes[id] : authored ?? view.projected.nodes[id];
  return { id, parentId, locked, visible, bounds: reportBounds(paintBounds), visibleBounds: visibleBounds && reportBounds(visibleBounds),
    projected: !authored, svgSource: designSvgSummary(authored),
    node: 'svgSource' in node && node.svgSource ? { ...node, svgSource: undefined } : node };
}
