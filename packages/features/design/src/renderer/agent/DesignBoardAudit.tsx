import { CircleAlert, CircleDashed, Frame, Layers2, LocateFixed } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button, Disclosure, SelectField, useToast } from '@setsuna-desktop/renderer-ui';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { auditDesignBoard } from './design-board-audit.js';
import type { DesignReportView } from './design-layout-report.js';
import '../canvas/design-board-audit.css';

type AuditIssues = Awaited<ReturnType<typeof auditDesignBoard>>['issues'];
type LocateIssue = (id: string, overflow?: AuditIssues[number]['overflow']) => void;

function AuditClear({ label }: { label: string }) {
  return <div className="design-board-audit__clear" role="status">
    <div className="design-board-audit__art" aria-hidden="true">
      <svg width="84" height="64" viewBox="0 0 84 64" fill="none">
        <g stroke="currentColor" fill="var(--app-surface-overlay)">
          <rect x="12" y="10" width="56" height="40" rx="2" />
          <path d="M9 7h6v6H9zM65 7h6v6h-6zM9 47h6v6H9z" />
        </g>
        <g fill="currentColor">
          <rect x="18" y="16" width="12" height="28" rx="2" opacity=".32" />
          <rect x="34" y="16" width="28" height="8" rx="2" opacity=".42" />
          <rect x="34" y="28" width="28" height="16" rx="2" opacity=".16" />
        </g>
        <circle cx="67" cy="48" r="12" fill="var(--app-success)" stroke="var(--app-surface-overlay)" strokeWidth="3" />
        <path d="m62 48 3.5 3.5 6.5-7" stroke="var(--app-surface-overlay)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
    {label}
  </div>;
}

function AuditIssueList({ issues, onLocate, translate: t }: {
  issues: AuditIssues; onLocate: LocateIssue; translate: RendererTranslate;
}) {
  const [limit, setLimit] = useState(64);
  return <>
    {issues.slice(0, limit).map((issue) => <button type="button" key={issue.id + ':' + issue.kind + (issue.clipperId ?? '')}
      className="design-board-audit__issue" onClick={() => onLocate(issue.id, issue.overflow)}>
      {issue.kind === 'unverifiedContrast' || issue.kind === 'unverifiedClipping'
        ? <CircleDashed size={15} aria-hidden="true" />
        : <CircleAlert className="design-board-audit__warning" size={15} aria-hidden="true" />}
      <span>
        {issue.kind !== 'unverifiedContrast' && <span>
          {'ratio' in issue && 'minimum' in issue ? `${issue.ratio} / ${issue.minimum}` : t(`feature.design.audit.${issue.kind}`)}
          {issue.affectedCount !== undefined && issue.affectedCount > 1 && ' · ' + t('feature.design.audit.affected', { count: issue.affectedCount })}
        </span>}
        <small>{issue.path.join(' › ')}</small>
      </span>
      <LocateFixed className="design-board-audit__locate" size={15} aria-hidden="true" />
    </button>)}
    {limit < issues.length && <Button onClick={() => setLimit((current) => current + 64)}>{t('feature.design.audit.more')}</Button>}
  </>;
}

export default function DesignBoardAudit({ projected, scene, revision, start, loadImage, onClear, onLocate, translate: t }: DesignReportView & {
  revision: string; start?: string; onClear(): void; onLocate: LocateIssue; translate: RendererTranslate;
}) {
  const [chosen, setChosen] = useState(start);
  const board = chosen && projected.rootIds.includes(chosen) ? chosen : undefined;
  const boards = projected.rootIds.filter((id) => projected.nodes[id].kind === 'frame');
  const request = useMemo(() => ({ projected, scene, revision, board, loadImage }), [projected, scene, revision, board, loadImage]);
  const [result, setResult] = useState<{ request: typeof request; issues?: AuditIssues }>();
  const { error } = useToast();
  useEffect(() => {
    const controller = new AbortController();
    const { board, projected, revision } = request;
    void auditDesignBoard({ ...request, signal: controller.signal }, board ? [board] : projected.rootIds, revision).then(({ issues }) => {
      if (!controller.signal.aborted) setResult({ request, issues });
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      setResult({ request });
      error(cause instanceof Error ? cause.message : String(cause));
    });
    return () => controller.abort();
  }, [request, error]);
  const current = result?.request === request ? result : undefined;
  const issues = current?.issues;
  const { layoutIssues, contrastIssues, contrastReviews } = useMemo(() => {
    const layoutIssues: AuditIssues = [];
    const contrastIssues: AuditIssues = [];
    const contrastReviews: AuditIssues = [];
    for (const issue of issues ?? []) {
      if (issue.kind === 'lowContrast') contrastIssues.push(issue);
      else if (issue.kind === 'unverifiedContrast') contrastReviews.push(issue);
      else layoutIssues.push(issue);
    }
    return { layoutIssues, contrastIssues, contrastReviews };
  }, [issues]);
  return <>
    <SelectField className="design-board-audit__scope" aria-label={t('feature.design.artboard')} value={board ?? ''}
      menuAlign="start" menuMinWidth={224} title={board ? projected.nodes[board].name || board : undefined}
      renderOptionIcon={(id) => id ? <Frame size={15} /> : <Layers2 size={15} />}
      onValueChange={(id) => { onClear(); setChosen(id); }}>
      <option value="">{t('feature.design.audit.all')}</option>
      {boards.map((id) => <option key={id} value={id}>{projected.nodes[id].name || id}</option>)}
    </SelectField>
    <div key={board ?? ''} className="design-board-audit" aria-busy={!current}>
      {!current && <span className="sd-spinner" aria-label={t('feature.design.audit')} role="status" />}
      {issues?.length === 0 && <AuditClear label={t('feature.design.audit.clear')} />}
      <AuditIssueList issues={layoutIssues} onLocate={onLocate} translate={t} />
      {contrastIssues.length > 0 && <Disclosure title={t('feature.design.audit.lowContrast')}>
        <AuditIssueList issues={contrastIssues} onLocate={onLocate} translate={t} />
      </Disclosure>}
      {contrastReviews.length > 0 && <Disclosure title={t('feature.design.audit.unverifiedContrast')}>
        <AuditIssueList issues={contrastReviews} onLocate={onLocate} translate={t} />
      </Disclosure>}
    </div>
  </>;
}
