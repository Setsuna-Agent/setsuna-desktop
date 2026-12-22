import type {
  AnswerRuntimeApprovalInput,
  RuntimeApprovalDecision,
  RuntimeApprovalRequest,
  RuntimeApprovalResolutionSource,
  RuntimeApprovalReviewer,
  RuntimeApprovalReviewAssessment,
} from '@setsuna-desktop/contracts';
import type { ApprovalGate, CreateApprovalInput } from '../../ports/approval-gate.js';
import type { ApprovalReviewer } from '../../ports/approval-reviewer.js';
import {
  abortable,
  isAbortError,
  throwIfAborted,
  ToolInputChangedError,
  TurnCancelledError,
} from '../core/runtime-turn-errors.js';

export type ApprovalResolutionMetadata = {
  source: RuntimeApprovalResolutionSource;
  assessment?: RuntimeApprovalReviewAssessment;
};

export type ResolvedToolApprovalAnswer = AnswerRuntimeApprovalInput & {
  automaticReviewFallback?: boolean;
  resolution?: ApprovalResolutionMetadata;
};

export type ToolApprovalLifecycleEvents = {
  publishApprovalRequested(approval: RuntimeApprovalRequest): Promise<void>;
  publishApprovalResolved(
    approvalId: string,
    decision: RuntimeApprovalDecision,
    message?: string,
    createdAt?: string,
    metadata?: ApprovalResolutionMetadata,
  ): Promise<void>;
};

export type RequestToolApprovalInput = {
  approvalGate: ApprovalGate;
  events: ToolApprovalLifecycleEvents;
  request: CreateApprovalInput;
  reviewer?: RuntimeApprovalReviewer;
  automaticReviewer?: ApprovalReviewer;
  automaticReview?: { arguments: unknown };
  signal: AbortSignal;
  steerSignal?: AbortSignal;
};

/**
 * Owns the auditable approval lifecycle shared by initial permission checks and retries.
 * A turn abort resolves the pending gate and publishes exactly one cancellation event.
 */
export async function requestToolApproval({
  approvalGate,
  automaticReview,
  automaticReviewer,
  events,
  request,
  reviewer = 'user',
  signal: turnSignal,
  steerSignal,
}: RequestToolApprovalInput): Promise<ResolvedToolApprovalAnswer> {
  const signal = steerSignal && !request.elicitation && !request.userInput
    ? AbortSignal.any([turnSignal, steerSignal]) : turnSignal;
  throwIfAborted(signal);
  let fellBackFromAutomaticReview = false;
  if (
    reviewer === 'automatic'
    && automaticReviewer
    && automaticReview
    && approvalGate.resolveApproval
    && !request.elicitation
    && !request.userInput
  ) {
    const automatic = await requestAutomaticApproval({
      approvalGate,
      automaticReview,
      automaticReviewer,
      events,
      request,
      signal,
    });
    if (automatic) return automatic;
    fellBackFromAutomaticReview = true;
  }
  return requestUserApproval({
    approvalGate,
    events,
    automaticReviewFallback: fellBackFromAutomaticReview,
    request: fellBackFromAutomaticReview
      ? {
          ...request,
          // A manual override of automatic review is intentionally scoped to
          // this exact action; it must not create reusable permission grants.
          availableDecisions: [{ type: 'approve' }, { type: 'reject' }],
        }
      : request,
    signal,
  });
}

async function requestUserApproval({
  approvalGate,
  events,
  automaticReviewFallback = false,
  request,
  signal,
}: Pick<RequestToolApprovalInput, 'approvalGate' | 'events' | 'request' | 'signal'> & {
  automaticReviewFallback?: boolean;
}): Promise<ResolvedToolApprovalAnswer> {
  const approval = await approvalGate.createApproval({ ...request, reviewer: 'user' });
  await events.publishApprovalRequested(approval);

  let answer: AnswerRuntimeApprovalInput;
  try {
    throwIfAborted(signal);
    answer = await abortable(approvalGate.waitForDecision(approval.id), signal);
  } catch (error) {
    const superseded = signal.reason instanceof ToolInputChangedError ? signal.reason : undefined;
    if (superseded || isAbortError(error)) {
      const resolved = await approvalGate.answerApproval(approval.id, {
        decision: 'cancel',
        message: superseded?.message ?? 'Turn cancelled.',
      });
      await events.publishApprovalResolved(
        approval.id,
        'cancel',
        superseded?.message ?? 'Turn cancelled.',
        resolved.resolvedAt,
        { source: 'system' },
      );
    }
    throw superseded ?? error;
  }

  const resolution: ApprovalResolutionMetadata = { source: 'user' };
  await events.publishApprovalResolved(
    approval.id,
    answer.decision,
    answer.message,
    undefined,
    resolution,
  );
  throwIfApprovalCancelled(answer.decision);
  return {
    ...answer,
    ...(automaticReviewFallback ? { automaticReviewFallback: true } : {}),
    resolution,
  };
}

async function requestAutomaticApproval({
  approvalGate,
  automaticReview,
  automaticReviewer,
  events,
  request,
  signal,
}: Required<Pick<RequestToolApprovalInput, 'automaticReview' | 'automaticReviewer'>>
  & Pick<RequestToolApprovalInput, 'approvalGate' | 'events' | 'request' | 'signal'>): Promise<ResolvedToolApprovalAnswer | null> {
  const approval = await approvalGate.createApproval({
    ...request,
    reviewer: 'automatic',
  });
  await events.publishApprovalRequested(approval);

  let assessment: RuntimeApprovalReviewAssessment;
  let interruptTurn = false;
  try {
    // A steer can arrive while the pending approval is being persisted. Do
    // not start a review promise that an already-aborted wait cannot observe.
    throwIfAborted(signal);
    const result = await abortable(automaticReviewer.review({
      arguments: automaticReview.arguments,
      request,
      signal,
    }), signal);
    assessment = result.assessment;
    interruptTurn = result.interruptTurn === true;
  } catch (error) {
    const superseded = signal.reason instanceof ToolInputChangedError ? signal.reason : undefined;
    if (superseded || isAbortError(error)) {
      const resolved = await resolveAutomaticApproval(approvalGate, approval.id, {
        decision: 'cancel',
        message: superseded?.message ?? 'Turn cancelled.',
      });
      await events.publishApprovalResolved(
        approval.id,
        'cancel',
        superseded?.message ?? 'Turn cancelled.',
        resolved.resolvedAt,
        { source: 'system' },
      );
      throw superseded ?? error;
    }
    assessment = {
      status: 'failed',
      rationale: automaticReviewFailureRationale(error),
    };
  }

  const technicalFailure = assessment.status === 'failed' || assessment.status === 'timed_out';
  const requiresManualReview = assessment.status === 'denied';
  const decision: RuntimeApprovalDecision = assessment.status === 'allowed' ? 'approve' : 'reject';
  const resolution: ApprovalResolutionMetadata = {
    source: 'automatic',
    assessment,
  };
  const resolved = await resolveAutomaticApproval(approvalGate, approval.id, {
    decision,
    message: assessment.rationale,
  });
  await events.publishApprovalResolved(
    approval.id,
    decision,
    assessment.rationale,
    resolved.resolvedAt,
    resolution,
  );

  if (technicalFailure || requiresManualReview) return null;
  if (interruptTurn) {
    throw new TurnCancelledError(
      `Automatic approval review interrupted this turn after repeated denials: ${assessment.rationale}`,
    );
  }
  return {
    decision,
    message: automaticApprovalMessage(assessment),
    resolution,
  };
}

function throwIfApprovalCancelled(decision: RuntimeApprovalDecision): void {
  if (decision !== 'cancel') return;
  const error = new Error('Turn cancelled by approval decision.');
  error.name = 'AbortError';
  throw error;
}

function automaticApprovalMessage(assessment: RuntimeApprovalReviewAssessment): string {
  if (assessment.status !== 'denied') return assessment.rationale;
  return [
    `Automatic approval review denied this exact action: ${assessment.rationale}`,
    'Do not pursue the same outcome through a workaround, indirect execution, or policy circumvention.',
    'Continue only with a materially safer alternative; otherwise stop and ask the user.',
  ].join(' ');
}

function resolveAutomaticApproval(
  approvalGate: ApprovalGate,
  approvalId: string,
  input: AnswerRuntimeApprovalInput,
): Promise<RuntimeApprovalRequest> {
  if (!approvalGate.resolveApproval) {
    throw new Error('The approval gate does not expose the runtime-only automatic resolver.');
  }
  return approvalGate.resolveApproval(approvalId, input);
}

/** Provider-controlled error text must never be copied into the persistent approval audit. */
function automaticReviewFailureRationale(_error: unknown): string {
  return 'Automatic approval review failed: Unexpected reviewer error.';
}
