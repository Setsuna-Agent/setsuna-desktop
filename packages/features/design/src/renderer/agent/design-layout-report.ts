import type { DesignNode, DesignText } from '../../contracts/document.js';
import { designChecks, designLayoutChecks } from '../../contracts/inspection/layout-checks.js';
import { designFrameMask } from '../../contracts/design-references.js';
import { intersectBounds, layerOutline, type Bounds } from '../design-geometry.js';
import { orderDesignBranches } from '../design-canvas-edits.js';
import { designSizeMode, type DesignLayerBox } from '../design-layout.js';
import { layoutDesignText } from '../design-text.js';
import type { DesignCommandContext } from './design-command.js';
import { classifyDesignOverlap, designAuditSiblings } from './design-audit-siblings.js';
import { checkDesignTextContrast, coveredOutsideSelection, textCoverage } from './design-text-contrast.js';
import { boundsAreClipped } from './design-clipping-groups.js';
import { layoutTolerance as tolerance } from './design-overflow-measurements.js';
import { reportBounds, reportSize } from './design-report-geometry.js';

export const maxLayoutPageLayers = 32;
export const auditExampleLimit = 4;
export type DesignReportView = Pick<DesignCommandContext, 'projected' | 'scene' | 'loadImage' | 'scriptResults' | 'shaderSources'> & {
  layoutEngine?: DesignCommandContext['layoutEngine'];
  compareGroups?: boolean;
  preset?: unknown; document?: DesignCommandContext['document']; signal?: AbortSignal;
  region?: { ids: ReadonlySet<string>; intersects: (bounds: Bounds) => boolean };
};

export function designLayerPath({ scene, projected }: DesignReportView, id: string) {
  const path = [];
  for (let current: string | null = id; current; current = scene[current].parentId) {
    const layer = projected.nodes[current];
    path.push((layer.name || layer.kind + ' (' + current + ')').slice(0, 120));
  }
  // Keep the same root and nearest ancestors regardless of the query, within the report budget.
  if (path.length > 8) path.splice(6, path.length - 7, '…');
  return path.reverse();
}

function occlusion(id: string, textId: string) {
  return { kind: 'occludedText' as const, id, hiddenTextIds: [textId], count: 1 };
}

function textOverflow(node: DesignText, box: DesignLayerBox, { pieces, height }: ReturnType<typeof layoutDesignText>) {
  if (height > box.height + tolerance || pieces.some(({ x, width }) => x < -tolerance || x + width > box.width + tolerance)) return 'glyphOverflow';
  // Konva may drop a glyph if even one character cannot fit the wrapping width.
  if (!node.runs?.length && pieces.map(piece => piece.text).join('').replace(/\s/gu, '') !== node.text.replace(/\s/gu, '')) return 'glyphOverflow';
}

export async function designLayoutReport(view: DesignReportView, roots: readonly string[], revision: string, offset: number,
  includeExpectedOverlaps: boolean, requestedChecks: unknown, limit = maxLayoutPageLayers, reportBudget?: number) {
  const checkedRules = designChecks(requestedChecks, view.preset);
  const checks = new Set<string>(checkedRules);
  const skippedRules = designLayoutChecks.filter((rule) => !checks.has(rule));
  const { projected, scene } = view;
  const rootIds = new Set(roots);
  const ids: string[] = [];
  const possibleOverlap = checks.has('possibleOverlap');
  const checkOverlaps = possibleOverlap || includeExpectedOverlaps;
  const sampleLimit = view.compareGroups ? Infinity : auditExampleLimit;
  let samplingView: DesignReportView | undefined;
  const { siblings: behind, overlapBounds } = designAuditSiblings(view);
  const inScope = new Set<string>();
  // An overlap may need a descendant's lines before its overflow check. Never reuse them across edits.
  const layouts = new Map<string, ReturnType<typeof layoutDesignText>>();
  function textLayout(id: string, node: DesignText) {
    const cached = layouts.get(id);
    if (cached) return cached;
    const layout = layoutDesignText(node, scene[id].width);
    if (checkOverlaps) layouts.set(id, layout);
    return layout;
  }
  const classify = classifyDesignOverlap(view, inScope, textLayout);
  function collect(id: string) {
    const node = projected.nodes[id];
    if (!scene[id].visible || node.opacity === 0) return;
    inScope.add(id);
    ids.push(id);
    if (!view.region && node.kind === 'frame') {
      const mask = designFrameMask(projected, node)?.id;
      for (const child of node.childIds) if (child !== mask) collect(child);
    }
  }
  // Spatial matches already include every matching descendant in index order.
  const targets = view.region?.ids ?? (roots.length > 1 ? orderDesignBranches(projected, roots) : roots);
  for (const id of targets) {
    let visible = true;
    for (let current: string | null = id; current; current = scene[current].parentId) {
      const parentId: string | null = scene[current].parentId;
      const parent: DesignNode | undefined = parentId ? projected.nodes[parentId] : undefined;
      if (projected.nodes[current].opacity === 0 || (parent && parent.kind === 'frame' && parent.maskId === current)) { visible = false; break; }
    }
    if (visible) collect(id);
  }
  const page = ids.slice(offset, offset + limit);
  const findings = [];
  const unverifiedContrast = [];
  let checked = 0;
  let chars = 0;
  for (const id of page) {
    view.signal?.throwIfAborted();
    const previousFindings = findings.length;
    const previousUnverified = unverifiedContrast.length;
    const node = projected.nodes[id];
    const box = scene[id];
    if (checks.has('outOfBounds') && box.parentId) {
      const parent = scene[box.parentId];
      const bounds = layerOutline(box, node);
      const outside = bounds.x < -tolerance || bounds.y < -tolerance || bounds.x + bounds.width > parent.width + tolerance
        || bounds.y + bounds.height > parent.height + tolerance;
      const clipped = boundsAreClipped(box.paintBounds, box.visibleBounds);
      if (outside || clipped) {
        const frame = projected.nodes[box.parentId];
        const visibility: 'clipped' | 'unverifiedClipping' | 'outsideParent' = clipped ? 'clipped' : frame.kind === 'frame' && frame.clip !== false ? 'unverifiedClipping' : 'outsideParent';
        findings.push({ kind: 'outOfBounds' as const, visibility, id, name: node.name?.slice(0, 120) || node.kind, path: designLayerPath(view, id),
          parentId: box.parentId, bounds: reportBounds(bounds), parentSize: reportSize(parent) });
      }
    }
    if (checks.has('fillInHug') && box.parentId && !node.absolute) {
      const parent = projected.nodes[box.parentId];
      if (parent.kind === 'frame' && parent.layout) {
        const axes = (['width', 'height'] as const).filter((axis) => {
          const mode = axis === 'width' ? node.widthMode : 'heightMode' in node ? node.heightMode : undefined;
          const parentMode = axis === 'width' ? parent.widthMode : parent.heightMode;
          return mode === 'fill' && parentMode === 'hug' && designSizeMode(node, parent, axis) === 'fixed';
        });
        if (axes.length) findings.push({ kind: 'fillInHug' as const, id, parentId: box.parentId, axes, ...reportSize(box) });
      }
    }
    // A selected cover can also hide text in an unselected sibling branch.
    if (checks.has('occludedText') && rootIds.has(id) && box.visibleBounds
      && (node.kind === 'frame' || node.kind === 'rectangle')) {
      for (const textId of coveredOutsideSelection(view, behind, id, inScope)) findings.push(occlusion(id, textId));
    }
    const area = checkOverlaps && overlapBounds(id);
    if (area) {
      const urgent: string[] = [];
      const peers: string[] = [];
      const expected: { id: string; relation: string }[] = [];
      let count = 0;
      let expectedCount = 0;
      for (const { id: other } of behind(id, area)) {
        if (!inScope.has(other)) continue;
        const bounds = overlapBounds(other);
        const overlap = bounds && intersectBounds(bounds, area);
        if (overlap && overlap.width > tolerance && overlap.height > tolerance) {
          const relation = classify(id, other, overlap);
          if (relation === 'occluded') continue;
          if (relation === 'high' || relation === 'possible') {
            if (!possibleOverlap) continue;
            count++;
            const sample = relation === 'high' ? urgent : peers;
            if (sample.length < sampleLimit) sample.push(other);
          } else if (includeExpectedOverlaps && ++expectedCount <= sampleLimit) expected.push({ id: other, relation });
        }
      }
      if (count) findings.push({ kind: 'possibleOverlap' as const, id, count,
        priority: urgent.length ? 'high' as const : undefined, peers: [...urgent, ...peers].slice(0, sampleLimit) });
      if (includeExpectedOverlaps && expectedCount) findings.push({ kind: 'expectedOverlap' as const, id,
        peers: expected.map(peer => peer.id), relations: expected.map(peer => peer.relation), count: expectedCount });
    }
    if (node.kind === 'text' && node.text.trim()) {
      if (checks.has('textOverflow')) {
        if (boundsAreClipped(box.paintBounds, box.visibleBounds)) findings.push({ kind: 'textOverflow' as const, id, reason: 'clipped' as const });
        const reason = textOverflow(node, box, textLayout(id, node));
        if (reason) findings.push({ kind: 'textOverflow' as const, id, reason });
      }
      const coverage = box.visibleBounds && (checks.has('lowContrast') || checks.has('occludedText'))
        ? textCoverage(view, id, box.visibleBounds, behind) : undefined;
      if (coverage?.coveredBy) {
        if (checks.has('occludedText')) findings.push(occlusion(coverage.coveredBy, id));
      } else if (coverage && checks.has('lowContrast') && box.visibleBounds) {
        let contrast = checkDesignTextContrast(view, id, node, box.visibleBounds, behind, coverage.overlaps);
        if (contrast === undefined) {
          const { contrastSamplingView, sampleDesignTextContrast } = await import('./design-sampled-contrast.js');
          samplingView ??= contrastSamplingView(view);
          contrast = await sampleDesignTextContrast(samplingView, id, node, box.visibleBounds);
        }
        if (contrast === undefined) unverifiedContrast.push(id);
        else if (contrast) findings.push({ kind: 'lowContrast' as const, id, ...contrast });
      }
    }
    if (reportBudget !== undefined) {
      chars += JSON.stringify(findings.slice(previousFindings)).length + JSON.stringify(unverifiedContrast.slice(previousUnverified)).length;
      // Keep each layer's diagnostics together so the next page can resume at its layer offset.
      if (checked && chars > reportBudget) {
        findings.length = previousFindings;
        unverifiedContrast.length = previousUnverified;
        break;
      }
    }
    checked++;
  }
  // Group only the rows that fit on this page, so a resumed query never counts a label twice.
  const covers = new Map<string, ReturnType<typeof occlusion>>();
  const grouped = findings.filter((issue) => {
    if (issue.kind !== 'occludedText') return true;
    const group = covers.get(issue.id);
    if (!group) {
      covers.set(issue.id, issue);
      return true;
    }
    group.count++;
    if (group.count <= sampleLimit) group.hiddenTextIds.push(issue.hiddenTextIds[0]);
    return false;
  });
  const next = offset + checked;
  return { revision, total: ids.length, checkedRules, skippedRules, checked, findings: grouped, unverifiedContrast, ...(next < ids.length ? { nextOffset: next } : {}) };
}
