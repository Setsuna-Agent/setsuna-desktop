import { designReferenceProblems } from '../../contracts/inspection/design-dependencies.js';
import { auditExampleLimit, designLayerPath, designLayoutReport, type DesignReportView } from './design-layout-report.js';
import { groupDesignClipping } from './design-clipping-groups.js';
import { designOverflowMeasurements } from './design-overflow-measurements.js';
import { reportCoordinate, reportPoint } from './design-report-geometry.js';

const priority = { invalidPrototype: 0, invalidAlias: 0, clipped: 0, occludedText: 0, lowContrast: 0, textOverflow: 0, fillInHug: 1, unverifiedClipping: 1, unverifiedContrast: 1,
  outsideParent: 2, possibleOverlap: 2, expectedOverlap: 2 };

export async function auditDesignBoard(view: DesignReportView, roots: readonly string[], revision: string, checks?: unknown, includeExpected = false) {
  const { findings, checked, unverifiedContrast, checkedRules, skippedRules } = await designLayoutReport(view, roots, revision, 0, includeExpected, checks, Infinity);
  const rootIds = new Set(roots);
  const clipped = new Map<string, Extract<(typeof findings)[number], { kind: 'outOfBounds' }> | undefined>();
  const otherIssues = [...findings, ...unverifiedContrast.map((id) => ({ kind: 'unverifiedContrast' as const, id }))].flatMap((issue) => {
    if (issue.kind === 'outOfBounds' && issue.visibility === 'clipped') {
      clipped.set(issue.id, issue);
      return [];
    }
    if (issue.kind === 'textOverflow' && issue.reason === 'clipped') {
      if (!clipped.has(issue.id)) clipped.set(issue.id, undefined);
      return [];
    }
    const kind = issue.kind === 'outOfBounds' ? issue.visibility : issue.kind;
    const path = issue.kind === 'outOfBounds' ? issue.path : designLayerPath(view, issue.id);
    const overflow = issue.kind === 'outOfBounds' ? designOverflowMeasurements(view, issue.id, issue.parentId, false) : undefined;
    return [{ ...issue, kind, path, clipperId: undefined, affectedCount: undefined, overflow }];
  });
  // Variable aliases belong to the whole draft. Prototype links belong to their source branches.
  const references = checks === undefined && !!view.document;
  const problems = references && view.document ? designReferenceProblems(view.document, view.region?.ids).flatMap((issue) => {
    if (issue.kind === 'invalidAlias') return roots.length || !view.projected.rootIds.length ? [{ ...issue, path: [issue.id], overflow: undefined, clipperId: undefined, affectedCount: undefined }] : [];
    for (let id: string | null = issue.id; id; id = view.scene[id]?.parentId) {
      if (rootIds.has(id)) return [{ ...issue, path: designLayerPath(view, issue.id), overflow: undefined, clipperId: undefined, affectedCount: undefined }];
    }
    return [];
  }) : [];
  const issues = [...problems, ...groupDesignClipping(view, clipped.keys(), view.compareGroups ? Infinity : auditExampleLimit).map((group) => ({
    ...(group.affectedCount === 1 ? clipped.get(group.id) : undefined),
    kind: 'clipped' as const, ...group, path: designLayerPath(view, group.id),
  })), ...otherIssues];
  const rank = (issue: (typeof issues)[number]) => 'priority' in issue && issue.priority === 'high' ? 0 : priority[issue.kind];
  issues.sort((a, b) => rank(a) - rank(b));
  const summary: Record<string, number> = {};
  for (const { kind } of issues) summary[kind] = (summary[kind] ?? 0) + 1;
  return { revision, checked, checkedRules: references ? [...checkedRules, 'references'] : checkedRules,
    skippedRules: references ? skippedRules : [...skippedRules, 'references'], issueCount: issues.length, summary, issues };
}

// The transport caps a tool reply. Page only issue details; totals always cover the whole board.
export function designAuditPage(report: Awaited<ReturnType<typeof auditDesignBoard>>, offset: number, budget = 140_000, limit = Infinity) {
  const issues = [];
  let length = 0;
  for (let i = offset; i < report.issues.length && issues.length < limit; i++) {
    const issue = report.issues[i];
    const row = !issue.overflow ? issue : { ...issue, overflow: issue.overflow.map(({ edge, distance, from, to }) => ({
      edge, distance: reportCoordinate(distance), from: reportPoint(from), to: reportPoint(to),
    })) };
    length += JSON.stringify(row).length + 1;
    if (issues.length && length > budget) break;
    issues.push(row);
  }
  const next = offset + issues.length;
  return { ...report, issues, ...(next < report.issueCount ? { nextOffset: next } : {}) };
}
