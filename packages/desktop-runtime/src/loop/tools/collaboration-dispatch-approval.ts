import { runtimeText, type RuntimeToolCall } from '@setsuna-desktop/contracts';
import {
  isCollaborationDispatchTool, type CollaborationControl, type CollaborationDispatchMember,
  type CollaborationReview, type CollaborationToolExecutionContext,
} from '@setsuna-desktop/feature-collaboration/contracts';
import type { ApprovalGate } from '../../ports/approval-gate.js';
import { parseToolArguments } from '../core/agent-loop-tool-utils.js';
import { isAbortError, throwIfAborted } from '../core/runtime-turn-errors.js';
import { requestToolApproval, type ToolApprovalLifecycleEvents } from './tool-approval-lifecycle.js';
import { ToolPolicyRejectedError } from './tool-orchestrator-policy.js';

type ApprovalContext = {
  control: CollaborationControl;
  execution: CollaborationToolExecutionContext & { steerSignal?: AbortSignal };
  gate?: ApprovalGate;
  events: ToolApprovalLifecycleEvents;
};

/** One model response owns one list of calls. A later response or a nested program cannot inherit its decision. */
export class CollaborationDispatchApprovalBatch {
  private plan?: Promise<Map<RuntimeToolCall, CollaborationDispatchMember | Error>>;
  private decision?: Promise<void>;

  private readonly reviewCall?: RuntimeToolCall;

  constructor(private readonly calls: readonly RuntimeToolCall[], private readonly review?: CollaborationReview) {
    // Match the actual top-level call. Neither another spawn in the batch nor a nested program inherits consent.
    if (review) this.reviewCall = calls.find(call => call.name === 'spawn_agent');
  }

  reviewFor(call: RuntimeToolCall): CollaborationReview | undefined {
    return call === this.reviewCall ? this.review : undefined;
  }

  async authorize(call: RuntimeToolCall, automatic: boolean, context: ApprovalContext): Promise<boolean> {
    if (this.reviewFor(call)) return true;
    if (automatic && !this.plan) return false;
    if (!context.gate) throw new Error('User approval for agent collaboration is unavailable.');
    const plan = await (this.plan ??= this.describeRemaining(call, context));
    const member = plan.get(call);
    if (!member) throw new Error('Dispatch is outside this approval.');
    if (member instanceof Error) throw member;
    if (!this.decision) {
      const members = [...plan.values()].filter((entry): entry is CollaborationDispatchMember => !(entry instanceof Error));
      this.decision = requestDispatchApproval(members, context.gate, context);
    }
    await this.decision;
    return true;
  }

  private async describeRemaining(first: RuntimeToolCall, { control, execution }: ApprovalContext) {
    const plan = new Map<RuntimeToolCall, CollaborationDispatchMember | Error>();
    // Earlier calls may already have run automatically if the user just turned the setting off.
    for (const call of this.calls.slice(this.calls.indexOf(first))) {
      if (call.argumentsError || !isCollaborationDispatchTool(call.name)) continue;
      throwIfAborted(execution.signal);
      try {
        const details = await control.describeDispatch(call.name, parseToolArguments(call.arguments), execution);
        plan.set(call, { toolCallId: call.id, toolName: call.name, ...details });
      } catch (error) {
        if (isAbortError(error)) throw error;
        // Invalid recipients get their own tool error, without blocking valid siblings or receiving consent.
        plan.set(call, error instanceof Error ? error : new Error(String(error)));
      }
    }
    return plan;
  }
}

async function requestDispatchApproval(
  members: CollaborationDispatchMember[], approvalGate: ApprovalGate, { execution, events }: ApprovalContext,
): Promise<void> {
  const first = members[0];
  const single = members.length === 1;
  const text = runtimeText(execution.interfaceLanguage);
  throwIfAborted(execution.signal);
  const answer = await requestToolApproval({
    approvalGate, reviewer: 'user', events, signal: execution.signal, steerSignal: execution.steerSignal,
    request: {
      threadId: execution.threadId, turnId: execution.turnId, toolCallId: first.toolCallId, toolName: first.toolName,
      reason: single ? first.task : text(`Delegate ${members.length} tasks`, `委派 ${members.length} 项子任务`),
      argumentsPreview: JSON.stringify(single ? first.target : { dispatches: members }),
      availableDecisions: [{ type: 'approve' }, { type: 'reject' }],
    },
  });
  if (answer.decision !== 'approve') throw new ToolPolicyRejectedError(answer.message || text(
    'The user declined this delegation. Continue without delegating these tasks.', '用户已拒绝本次委派，请由主代理继续处理。',
  ));
}
