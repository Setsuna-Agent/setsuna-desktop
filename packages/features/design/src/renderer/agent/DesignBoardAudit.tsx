import { Fragment, useEffect, useMemo, useState } from 'react';
import { Button, Disclosure, SelectField, useToast } from '@setsuna-desktop/renderer-ui';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { auditDesignBoard } from './design-board-audit.js';
import type { DesignReportView } from './design-layout-report.js';

type AuditIssues = Awaited<ReturnType<typeof auditDesignBoard>>['issues'];
type LocateIssue = (id: string, overflow?: AuditIssues[number]['overflow']) => void;

function AuditIssueList({ issues, onLocate, translate: t }: {
  issues: AuditIssues; onLocate: LocateIssue; translate: RendererTranslate;
}) {
  const [limit, setLimit] = useState(64);
  return <>
    {issues.slice(0, limit).map((issue) => <button type="button" key={issue.id + ':' + issue.kind + (issue.clipperId ?? '')}
      className="design-board-audit__issue" onClick={() => onLocate(issue.id, issue.overflow)}>
      {issue.kind !== 'unverifiedContrast' && <span>
        {'ratio' in issue && 'minimum' in issue ? `${issue.ratio} / ${issue.minimum}` : t(`feature.design.audit.${issue.kind}`)}
        {issue.affectedCount !== undefined && issue.affectedCount > 1 && ' · ' + t('feature.design.audit.affected', { count: issue.affectedCount })}
      </span>}
      <small>{issue.path.join(' › ')}</small>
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
  const [result, setResult] = useState<{ request: typeof request; issues: AuditIssues }>();
  const { error } = useToast();
  useEffect(() => {
    const controller = new AbortController();
    const { board, projected, revision } = request;
    void auditDesignBoard({ ...request, signal: controller.signal }, board ? [board] : projected.rootIds, revision).then(({ issues }) => {
      if (!controller.signal.aborted) setResult({ request, issues });
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) error(cause instanceof Error ? cause.message : String(cause));
    });
    return () => controller.abort();
  }, [request, error]);
  const issues = result?.request === request ? result.issues : undefined;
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
  return <div className="design-board-audit" aria-busy={!issues}>
    <SelectField aria-label={t('feature.design.artboard')} value={board ?? ''} onValueChange={(id) => { onClear(); setChosen(id); }}>
      <option value="">{t('feature.design.audit.all')}</option>
      {boards.map((id) => <option key={id} value={id}>{projected.nodes[id].name || id}</option>)}
    </SelectField>
    <Fragment key={board ?? ''}>
      {issues?.length === 0 && <p>{t('feature.design.audit.clear')}</p>}
      <AuditIssueList issues={layoutIssues} onLocate={onLocate} translate={t} />
      {contrastIssues.length > 0 && <Disclosure title={t('feature.design.audit.lowContrast')}>
        <AuditIssueList issues={contrastIssues} onLocate={onLocate} translate={t} />
      </Disclosure>}
      {contrastReviews.length > 0 && <Disclosure title={t('feature.design.audit.unverifiedContrast')}>
        <AuditIssueList issues={contrastReviews} onLocate={onLocate} translate={t} />
      </Disclosure>}
    </Fragment>
  </div>;
}
