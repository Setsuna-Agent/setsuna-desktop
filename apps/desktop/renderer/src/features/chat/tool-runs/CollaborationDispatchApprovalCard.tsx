import { isPendingToolApproval, type RuntimeApprovalAvailableDecision, type RuntimeToolRun } from '@setsuna-desktop/contracts';
import { Button } from '@setsuna-desktop/renderer-ui';
import { ChevronDown } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { CollaborationFeatureAvatar, type CollaborationDispatchApprovalRun } from '../../../composition/CollaborationFeatureBoundary.js';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import type { AnswerApprovalHandler } from './runtime-tool-run-types.js';
import { ApprovalActions } from './RuntimeToolApprovalActions.js';
import { ToolPreview } from './ToolPreview.js';
import { useCollaborationDispatchMembers } from './useCollaborationDispatchMembers.js';
import '../styles/chat-collaboration-approval.css';

const dispatchDecisions: RuntimeApprovalAvailableDecision[] = [{ type: 'reject' }, { type: 'approve' }];

export function CollaborationDispatchApprovalCard({ run, peers, onAnswerApproval }: {
  run: CollaborationDispatchApprovalRun;
  peers: readonly RuntimeToolRun[];
  onAnswerApproval: AnswerApprovalHandler;
}) {
  const { t } = useI18n();
  const members = useCollaborationDispatchMembers(run, peers);
  const pending = isPendingToolApproval(run);
  const single = members.length === 1;
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const approvalPreview = run.approvalArgumentsPreview ?? run.argumentsPreview;

  useLayoutEffect(() => {
    if (!listRef.current || expanded) return;
    const tasks = [...listRef.current.querySelectorAll('.collaboration-dispatch-approval__task')];
    // Opening the card reveals the full text for every recipient, including in the narrow design pane.
    const measure = () => setOverflows(tasks.some((task) => task.scrollHeight > task.clientHeight + 1));
    measure();
    const observer = new ResizeObserver(measure);
    for (const task of tasks) observer.observe(task);
    return () => observer.disconnect();
  }, [expanded, approvalPreview, run.approvalReason]);

  const first = members[0];
  const label = single ? `${first.identity.displayName} ${first.request}` : t('toolRun.collaboration.batchTitle', { count: members.length });
  const approveLabel = single ? t('toolRun.collaboration.allowOnce') : t('toolRun.collaboration.allowBatch', { count: members.length });
  const tint = single && first.identity.avatar?.type === 'preset' ? first.identity.avatar.color : undefined;
  const style = tint ? { '--dispatch-tint': tint === 'text' ? 'var(--app-text)' : tint } as CSSProperties : undefined;
  return (
    <section className="collaboration-dispatch-approval" aria-label={label} style={style}>
      <div className="collaboration-dispatch-approval__members" id={listId} ref={listRef} data-grouped={!single}
        tabIndex={single ? undefined : 0}>
        {members.map(({ toolCallId, identity, request, task, error, openTask }) => (
          <div className="collaboration-dispatch-approval__member" key={toolCallId}>
            <header className="collaboration-dispatch-approval__header">
              <span className="collaboration-dispatch-approval__portrait">
                <CollaborationFeatureAvatar identity={identity} size={single ? 44 : 36} />
              </span>
              <div>
                <h3>{openTask ? (
                  <button type="button" className="collaboration-dispatch-approval__agent" onClick={openTask}>{identity.displayName}</button>
                ) : identity.displayName}</h3>
                <p>{request}</p>
              </div>
            </header>
            {task && (
              <p className="collaboration-dispatch-approval__task" data-expanded={expanded}
                tabIndex={expanded && single ? 0 : undefined}>{task}</p>
            )}
            {error && <ToolPreview label={t('toolRun.preview.error')} value={error} />}
          </div>
        ))}
      </div>
      {(pending || overflows) && (
        <footer className="collaboration-dispatch-approval__footer">
          {overflows && (
            <Button variant="ghost" className="collaboration-dispatch-approval__toggle" aria-expanded={expanded}
              aria-controls={listId} onClick={() => setExpanded((value) => !value)}>
              {t(expanded ? 'toolRun.collaboration.hideTask' : 'toolRun.collaboration.showTask')}
              <ChevronDown size={13} aria-hidden="true" />
            </Button>
          )}
          {pending && <ApprovalActions approvalId={run.approvalId} approveLabel={approveLabel}
            availableDecisions={dispatchDecisions} onAnswerApproval={onAnswerApproval} />}
        </footer>
      )}
    </section>
  );
}
