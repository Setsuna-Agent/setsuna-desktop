import { ToastNotice, Button } from '@setsuna-desktop/renderer-ui';
import type {
  AnswerRuntimeApprovalInput,
  RuntimeApprovalAvailableDecision,
  RuntimeStructuredInputValue,
  RuntimeToolRun,
} from '@setsuna-desktop/contracts';
import { Fragment, useState } from 'react';
import {
  useI18n,
  type Translate,
} from '../../../shared/i18n/I18nProvider.js';
import type { AnswerApprovalHandler } from './runtime-tool-run-types.js';
import { permissionApprovalDetails } from './runtimeApprovalSummaries.js';
import {
  compactStructuredInputValues,
  RuntimeStructuredInputField,
  structuredInputDefaults,
} from './RuntimeStructuredInputField.js';

export function PermissionApprovalDetails({ run }: { run: RuntimeToolRun }) {
  const { t } = useI18n();
  const permissions = permissionApprovalDetails(run);
  if (!permissions) return null;
  const rows = [
    { label: t('toolRun.permission.cwd'), values: permissions.cwd ? [permissions.cwd] : [] },
    { label: t('toolRun.permission.read'), values: permissions.readRoots },
    { label: t('toolRun.permission.write'), values: permissions.writeRoots },
    { label: t('toolRun.permission.network'), values: permissions.network ? [t('toolRun.permission.enabled')] : [] },
  ].filter(({ values }) => values.length > 0);
  if (!rows.length) return null;

  // The tool summary already names the request; details only describe its scope.
  return (
    <dl className="chat-tool-run__permission-details">
      {rows.map(({ label, values }) => (
        <Fragment key={label}>
          <dt>{label}</dt>
          <dd>{values.map((value) => <span key={value}>{value}</span>)}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

export function RuntimeToolApprovalControl({
  approvalId,
  run,
  onAnswerApproval,
}: {
  approvalId?: string;
  run: RuntimeToolRun;
  onAnswerApproval: AnswerApprovalHandler;
}) {
  const assessment = run.approvalReviewAssessment;
  const approvalPending = run.approvalStatus === 'pending'
    || (!run.approvalStatus && run.status === 'pending_approval');
  const showAutomaticReview = assessment?.status === 'failed'
    || assessment?.status === 'timed_out'
    || assessment?.status === 'denied';
  const showUserActions = Boolean(
    approvalId
    && run.approvalReviewer !== 'automatic'
    && approvalPending,
  );
  if (!showAutomaticReview && !showUserActions) return null;

  return (
    <>
      {showAutomaticReview
        ? (
            <div className="chat-tool-run__approval">
              <AutomaticApprovalReviewResult run={run} />
            </div>
          )
        : null}
      {showUserActions && approvalId
        ? (
            <ApprovalActions
              approvalId={approvalId}
              availableDecisions={run.availableApprovalDecisions}
              manualRiskOverride={assessment?.status === 'denied'}
              onAnswerApproval={onAnswerApproval}
            />
          )
        : null}
    </>
  );
}

function AutomaticApprovalReviewResult({
  run,
}: {
  run: RuntimeToolRun;
}) {
  const { t } = useI18n();
  const assessment = run.approvalReviewAssessment;
  if (!assessment || assessment.status === 'allowed') return null;
  const status = assessment.status;
  const manualReviewPending = status === 'denied'
    && run.approvalReviewer === 'user'
    && (run.approvalStatus === 'pending' || run.status === 'pending_approval');
  const label = status === 'denied'
    ? t(manualReviewPending
      ? 'toolRun.approvalReview.manualRequired'
      : 'toolRun.approvalReview.denied')
    : status === 'timed_out'
      ? t('toolRun.approvalReview.timedOut')
      : t('toolRun.approvalReview.failed');
  const technicalDetail = approvalReviewTechnicalDetail(assessment.rationale);
  const potentialImpact = status === 'denied'
    ? approvalReviewPotentialImpact(assessment, t)
    : '';

  return (
    <div
      className={`chat-tool-run__approval-review chat-tool-run__approval-review--${status}`}
      role={status === 'denied' ? 'alert' : 'status'}
    >
      <span className="chat-tool-run__approval-review-label">{label}</span>
      {status === 'denied'
        ? (
            <span className="chat-tool-run__approval-review-details">
              {assessment.riskLevel
                ? (
                    <span>
                      <strong>{t('toolRun.approvalReview.riskLevel')}</strong>
                      {approvalReviewRiskLabel(assessment.riskLevel, t)}
                    </span>
                  )
                : null}
              <span>
                <strong>{t('toolRun.approvalReview.reason')}</strong>
                {approvalReviewReason(assessment, t)}
              </span>
              <span>
                <strong>{t('toolRun.approvalReview.potentialImpact')}</strong>
                {potentialImpact}
              </span>
            </span>
          )
        : technicalDetail
          ? (
              <span className="chat-tool-run__approval-review-detail">
                {t('toolRun.approvalReview.detail', { detail: technicalDetail })}
              </span>
            )
          : null}
    </div>
  );
}

function approvalReviewReason(
  assessment: NonNullable<RuntimeToolRun['approvalReviewAssessment']>,
  t: Translate,
): string {
  const riskSummary = assessment.riskSummary?.trim();
  if (riskSummary) return riskSummary;

  const rationale = assessment.rationale.trim();
  if (rationale && !/^Automatic approval review denied\b/iu.test(rationale)) {
    return rationale;
  }
  return t('toolRun.approvalReview.reasonFallback');
}

function approvalReviewRiskLabel(
  riskLevel: NonNullable<NonNullable<RuntimeToolRun['approvalReviewAssessment']>['riskLevel']>,
  t: Translate,
): string {
  if (riskLevel === 'low') return t('toolRun.approvalReview.risk.low');
  if (riskLevel === 'medium') return t('toolRun.approvalReview.risk.medium');
  if (riskLevel === 'high') return t('toolRun.approvalReview.risk.high');
  return t('toolRun.approvalReview.risk.critical');
}

function approvalReviewPotentialImpact(
  assessment: NonNullable<RuntimeToolRun['approvalReviewAssessment']>,
  t: Translate,
): string {
  if (assessment.potentialImpact) return assessment.potentialImpact;
  if (assessment.riskLevel === 'critical') {
    return t('toolRun.approvalReview.potentialImpactFallback.critical');
  }
  if (assessment.riskLevel === 'high') {
    return t('toolRun.approvalReview.potentialImpactFallback.high');
  }
  return t('toolRun.approvalReview.potentialImpactFallback.default');
}

function approvalReviewTechnicalDetail(rationale: string): string {
  return rationale
    .replace(/^Automatic approval review failed:\s*/u, '')
    .trim();
}

export function ApprovalActions({
  approvalId,
  approveLabel,
  availableDecisions,
  manualRiskOverride = false,
  onAnswerApproval,
}: {
  approvalId: string;
  approveLabel?: string;
  availableDecisions?: RuntimeApprovalAvailableDecision[];
  manualRiskOverride?: boolean;
  onAnswerApproval: AnswerApprovalHandler;
}) {
  const { t } = useI18n();
  const [submittingDecisionKey, setSubmittingDecisionKey] = useState<
    string | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const decisions = availableDecisions?.length
    ? availableDecisions
    : defaultApprovalDecisions();

  const submit = async (decision: RuntimeApprovalAvailableDecision) => {
    if (submittingDecisionKey) return;
    const decisionKey = approvalDecisionKey(decision);
    setSubmittingDecisionKey(decisionKey);
    setError(null);
    try {
      await onAnswerApproval(
        approvalId,
        approvalInputFromDecision(decision),
      );
    } catch (unknownError) {
      setError(
        unknownError instanceof Error
          ? unknownError.message
          : String(unknownError),
      );
      setSubmittingDecisionKey(null);
    }
  };

  return (
    <div className="chat-tool-run__approval">
      <div className="chat-tool-run__actions">
        {decisions.map((decision) => {
          const decisionKey = approvalDecisionKey(decision);
          const tone = approvalDecisionTone(decision, manualRiskOverride);
          const decisionLabel = approvalDecisionLabel(decision, t, manualRiskOverride);
          const label = decision.type === 'approve' ? approveLabel ?? decisionLabel : decisionLabel;
          return (
            <Button variant={tone}
              className={`chat-tool-run__action chat-tool-run__action--${tone}`}
              key={decisionKey}
              type="button"
              disabled={Boolean(submittingDecisionKey)}
              onClick={() => void submit(decision)}
            >
              {submittingDecisionKey === decisionKey
                ? t('toolRun.approval.submitting', {
                  decision: decisionLabel,
                })
                : label}
            </Button>
          );
        })}
      </div>
      {error
        ? <ToastNotice message={error} />
        : null}
    </div>
  );
}

export function McpElicitationActions({
  approvalId,
  run,
  onAnswerApproval,
}: {
  approvalId: string;
  run: RuntimeToolRun;
  onAnswerApproval: AnswerApprovalHandler;
}) {
  const { t } = useI18n();
  const elicitation = run.elicitation;
  const [values, setValues] = useState<
    Record<string, RuntimeStructuredInputValue>
  >(() => (
    elicitation?.mode === 'form'
      ? structuredInputDefaults(elicitation.requestedSchema.properties)
      : {}
  ));
  const [submittingAction, setSubmittingAction] = useState<
    'accept' | 'decline' | 'cancel' | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  if (!elicitation) return null;

  const submit = async (action: 'accept' | 'decline' | 'cancel') => {
    if (submittingAction) return;
    setSubmittingAction(action);
    setError(null);
    try {
      const decision = action === 'accept'
        ? 'approve'
        : action === 'decline'
          ? 'reject'
          : 'cancel';
      await onAnswerApproval(approvalId, {
        decision,
        elicitationResponse: {
          action,
          ...(action === 'accept' && elicitation.mode === 'form'
            ? { content: compactStructuredInputValues(values) }
            : {}),
        },
      });
    } catch (unknownError) {
      setError(
        unknownError instanceof Error
          ? unknownError.message
          : String(unknownError),
      );
      setSubmittingAction(null);
    }
  };

  return (
    <form
      className="chat-tool-run__elicitation"
      onSubmit={(event) => {
        event.preventDefault();
        void submit('accept');
      }}
    >
      <div className="chat-tool-run__elicitation-header">
        <strong>
          {t(
            elicitation.mode === 'form'
              ? 'toolRun.elicitation.formTitle'
              : 'toolRun.elicitation.urlTitle',
          )}
        </strong>
        <span>{elicitation.serverKey}</span>
      </div>
      <p className="chat-tool-run__elicitation-message">
        {elicitation.message}
      </p>
      {elicitation.mode === 'form' ? (
        <div className="chat-tool-run__elicitation-fields">
          {Object.entries(elicitation.requestedSchema.properties).map(
            ([name, field]) => (
              <RuntimeStructuredInputField
                field={field}
                key={name}
                name={name}
                required={
                  elicitation.requestedSchema.required?.includes(name) === true
                }
                value={values[name]}
                onChange={(value) => {
                  setValues((current) => ({ ...current, [name]: value }));
                }}
              />
            ),
          )}
        </div>
      ) : (
        <code className="chat-tool-run__elicitation-url">
          {elicitation.displayUrl}
        </code>
      )}
      <div className="chat-tool-run__actions">
        <Button variant="primary" className="chat-tool-run__action chat-tool-run__action--primary" type="submit" disabled={Boolean(submittingAction)}>
          {t(
            submittingAction === 'accept'
              ? 'toolRun.elicitation.submitting'
              : elicitation.mode === 'form'
                ? 'toolRun.elicitation.submit'
                : 'toolRun.elicitation.opening',
          )}
        </Button>
        <Button variant="ghost"
          className="chat-tool-run__action chat-tool-run__action--secondary"
          type="button"
          disabled={Boolean(submittingAction)}
          onClick={() => void submit('decline')}
        >
          {t(
            submittingAction === 'decline'
              ? 'toolRun.elicitation.declining'
              : 'toolRun.elicitation.decline',
          )}
        </Button>
        <Button variant="danger"
          className="chat-tool-run__action chat-tool-run__action--danger"
          type="button"
          disabled={Boolean(submittingAction)}
          onClick={() => void submit('cancel')}
        >
          {t(
            submittingAction === 'cancel'
              ? 'toolRun.elicitation.cancelling'
              : 'toolRun.elicitation.cancelTurn',
          )}
        </Button>
      </div>
      {error
        ? <ToastNotice message={error} />
        : null}
    </form>
  );
}

function defaultApprovalDecisions(): RuntimeApprovalAvailableDecision[] {
  return [
    { type: 'approve' },
    { type: 'approve_for_session' },
    { type: 'reject' },
  ];
}

function approvalDecisionTone(
  decision: RuntimeApprovalAvailableDecision,
  manualRiskOverride: boolean,
): 'primary' | 'secondary' | 'danger' {
  if (decision.type === 'approve') return manualRiskOverride ? 'secondary' : 'primary';
  if (decision.type === 'cancel') return 'danger';
  if (decision.type === 'approve_network_policy_amendment'
    && decision.networkPolicyAmendment.action === 'deny') return 'danger';
  return 'secondary';
}

function approvalDecisionKey(
  decision: RuntimeApprovalAvailableDecision,
): string {
  if (decision.type === 'approve_exec_policy_amendment') {
    return `${decision.type}:${decision.proposedExecPolicyAmendment.join(' ')}`;
  }
  if (decision.type === 'approve_network_policy_amendment') {
    return [
      decision.type,
      decision.networkPolicyAmendment.host,
      decision.networkPolicyAmendment.action,
    ].join(':');
  }
  return decision.type;
}

function approvalDecisionLabel(
  decision: RuntimeApprovalAvailableDecision,
  t: Translate,
  manualRiskOverride = false,
): string {
  if (decision.type === 'approve') {
    return t(manualRiskOverride
      ? 'toolRun.approval.manualApprove'
      : 'toolRun.approval.approve');
  }
  if (decision.type === 'approve_for_turn_with_strict_auto_review') {
    return t('toolRun.approval.strictReview');
  }
  if (decision.type === 'approve_for_session') {
    return t('toolRun.approval.session');
  }
  if (decision.type === 'approve_persistently') {
    return t('toolRun.approval.persistent');
  }
  if (decision.type === 'approve_exec_policy_amendment') {
    return t('toolRun.approval.execPolicy');
  }
  if (decision.type === 'approve_network_policy_amendment') {
    return t(
      decision.networkPolicyAmendment.action === 'deny'
        ? 'toolRun.approval.networkDeny'
        : 'toolRun.approval.networkAllow',
    );
  }
  if (decision.type === 'cancel') {
    return t('toolRun.approval.cancelTurn');
  }
  return t('toolRun.approval.reject');
}

function approvalInputFromDecision(
  decision: RuntimeApprovalAvailableDecision,
): AnswerRuntimeApprovalInput {
  if (decision.type === 'approve_exec_policy_amendment') {
    return {
      decision: decision.type,
      proposedExecPolicyAmendment: decision.proposedExecPolicyAmendment,
    };
  }
  if (decision.type === 'approve_network_policy_amendment') {
    return {
      decision: decision.type,
      networkPolicyAmendment: decision.networkPolicyAmendment,
    };
  }
  return { decision: decision.type };
}
