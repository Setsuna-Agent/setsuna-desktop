import { sameDesignValue } from '../../contracts/inspection/document-diff.js';
import { designTextLineCounts } from '../design-text.js';
import { auditDesignBoard, designAuditPage } from './design-board-audit.js';
import type { DesignCommandContext } from './design-command.js';
import { designCandidate } from './design-edit-preflight.js';
import { designDiagnosticScope, matchingDesignLayers } from './design-layer-query.js';
import { auditExampleLimit } from './design-layout-report.js';
import { reportBounds } from './design-report-geometry.js';

type Issue = Awaited<ReturnType<typeof auditDesignBoard>>['issues'][number] & {
  examples?: string[]; peers?: string[]; relations?: string[]; hiddenTextIds?: string[];
};

// Paths and measurements may change while the same layer still fails the same check.
function key(issue: Issue) {
  const members = issue.examples ?? issue.hiddenTextIds ?? issue.peers;
  const ids = issue.relations ? members?.map((id, i) => JSON.stringify([id, issue.relations?.[i]])) : members?.slice();
  return JSON.stringify([issue.kind, issue.id, issue.clipperId, 'reason' in issue && issue.reason,
    'targetId' in issue && issue.targetId, 'maskId' in issue && issue.maskId,
    ids?.sort(), 'priority' in issue && issue.priority]);
}

function trimExamples(issue: Issue) {
  for (const list of [issue.examples, issue.hiddenTextIds, issue.peers, issue.relations]) {
    if (list && list.length > auditExampleLimit) list.length = auditExampleLimit;
  }
}

export async function compareDesignAudits(view: DesignCommandContext & { signal?: AbortSignal }, baseline: DesignCommandContext['document'],
  roots: readonly string[], revision: string, args: Record<string, unknown>, offset: number, limit = 256, budget = 125_000) {
  const baseRevision = String(args.baseRevision);
  const before = designCandidate(view, baseline);
  const whole = args.scope === 'document' && !(Array.isArray(args.ids) && args.ids.length);
  const targets = whole ? undefined : roots;
  async function inspect(candidate: DesignCommandContext, version: string) {
    const ids = targets ? targets.filter((id) => Object.hasOwn(candidate.scene, id)) : candidate.document.rootIds;
    const { branches, region } = designDiagnosticScope(candidate, ids, args);
    const audit = await auditDesignBoard({ ...candidate, region, compareGroups: true, preset: args.preset, signal: view.signal }, branches, version, args.checks, args.includeExpectedOverlaps === true);
    // Compare every member before shortening the examples for the tool response.
    const keys = audit.issues.map(key);
    audit.issues.forEach(trimExamples);
    const issues = designAuditPage(audit, 0, Infinity).issues;
    return { issues, keys, checkedRules: audit.checkedRules, skippedRules: audit.skippedRules, layers: region?.ids ?? new Set(matchingDesignLayers(candidate, branches, {})) };
  }
  const old = await inspect(before, baseRevision);
  view.signal?.throwIfAborted();
  const current = await inspect(view, revision);
  const previous = new Set(old.keys);
  const next = new Set(current.keys);
  const introduced = current.issues.filter((_, index) => !previous.has(current.keys[index]));
  const resolved = old.issues.filter((_, index) => !next.has(old.keys[index]));
  const boards = new Set<string>();
  function affected(candidate: DesignCommandContext, id: string) {
    if (!candidate.scene[id]) return;
    let root = id;
    while (candidate.scene[root].parentId) root = candidate.scene[root].parentId!;
    boards.add(root);
  }
  for (const issue of introduced) affected(view, issue.id);
  for (const issue of resolved) affected(before, issue.id);
  const geometryChanges = [];
  const wrapChanges = [];
  for (const id of new Set([...old.layers, ...current.layers])) {
    const prior = before.scene[id];
    const box = view.scene[id];
    const source = before.projected.nodes[id];
    const node = view.projected.nodes[id];
    const changed = !sameDesignValue(source, node);
    const moved = !prior || !box || prior.parentId !== box.parentId || !sameDesignValue(prior.paintBounds, box.paintBounds);
    if (!changed && !moved) continue;
    affected(before, id);
    affected(view, id);
    if (moved) geometryChanges.push({ id, before: prior ? reportBounds(prior.paintBounds) : null, after: box ? reportBounds(box.paintBounds) : null });
    if (source?.kind === 'text' && node?.kind === 'text' && (changed || prior.width !== box.width)) {
      const from = designTextLineCounts(source, prior.width);
      const to = designTextLineCounts(node, box.width);
      if (from.wraps !== to.wraps || from.lines !== to.lines) {
        wrapChanges.push({ id, before: from.wraps, after: to.wraps, beforeLines: from.lines, afterLines: to.lines });
      }
    }
  }
  // Share a single cursor across issue and geometry details. Counts describe the entire comparison.
  let index = 0;
  let count = 0;
  let length = 0;
  function page<T>(items: T[]) {
    const start = Math.max(offset - index, 0);
    index += items.length;
    const rows = [];
    for (let i = start; i < items.length && count < limit; i++) {
      length += JSON.stringify(items[i]).length + 1;
      if (count && length > budget) break;
      rows.push(items[i]);
      count++;
    }
    return rows;
  }
  const details = { introduced: page(introduced), resolved: page(resolved), affectedBoards: page([...boards]),
    wrapChanges: page(wrapChanges), geometryChanges: page(geometryChanges) };
  return { revision, baseRevision, checkedRules: current.checkedRules, skippedRules: current.skippedRules, ...details, introducedCount: introduced.length, resolvedCount: resolved.length,
    unchangedCount: current.issues.length - introduced.length, affectedBoardCount: boards.size,
    wrapChangeCount: wrapChanges.length, geometryChangeCount: geometryChanges.length, nextOffset: offset + count < index ? offset + count : undefined };
}
