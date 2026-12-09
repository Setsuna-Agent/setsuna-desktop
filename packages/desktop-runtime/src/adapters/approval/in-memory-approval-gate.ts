import type {
  AnswerRuntimeApprovalInput,
  RuntimeApprovalList,
  RuntimeApprovalRequest,
} from '@setsuna-desktop/contracts';
import type { ApprovalGate, CreateApprovalInput } from '../../ports/approval-gate.js';
import type { Clock } from '../../ports/clock.js';
import type { IdGenerator } from '../../ports/id-generator.js';
import { validateElicitationAnswer, validateUserInputAnswer } from '../../utils/structured-input-response.js';

type PendingDecision = {
  resolve: (input: AnswerRuntimeApprovalInput) => void;
  reject: (error: Error) => void;
};

type PendingApprovalWaiter = {
  resolve: (approval: RuntimeApprovalRequest) => void;
  reject: (error: Error) => void;
};

const MAX_RETAINED_RESOLVED_APPROVALS = 100;

export class InMemoryApprovalGate implements ApprovalGate {
  private readonly approvals = new Map<string, RuntimeApprovalRequest>();
  private readonly pending = new Map<string, PendingDecision>();
  private readonly pendingApprovalWaiters = new Set<PendingApprovalWaiter>();
  private readonly resolvedAnswers = new Map<string, AnswerRuntimeApprovalInput>();

  constructor(
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  hasApproval(approvalId: string): boolean {
    return this.approvals.has(approvalId);
  }

  async createApproval(input: CreateApprovalInput): Promise<RuntimeApprovalRequest> {
    if (input.elicitation && input.userInput) throw new Error('An approval cannot contain both MCP elicitation and user input.');
    const approval: RuntimeApprovalRequest = {
      id: this.ids.id('approval'),
      status: 'pending',
      createdAt: this.clock.now().toISOString(),
      ...input,
    };
    this.approvals.set(approval.id, approval);
    this.resolvePendingApprovalWaiters(approval);
    return approval;
  }

  waitForPendingApproval(): Promise<RuntimeApprovalRequest> {
    const pending = this.pendingApproval();
    if (pending) return Promise.resolve(pending);
    return new Promise((resolve, reject) => {
      this.pendingApprovalWaiters.add({ resolve, reject });
    });
  }

  async waitForDecision(approvalId: string): Promise<AnswerRuntimeApprovalInput> {
    const approval = this.approvals.get(approvalId);
    if (!approval) throw new Error(`Approval not found: ${approvalId}`);
    if (approval.status === 'approved') {
      return this.resolvedAnswers.get(approvalId) ?? { decision: approval.decision ?? 'approve', message: approval.message };
    }
    if (approval.status === 'rejected' || approval.status === 'cancelled') {
      return this.resolvedAnswers.get(approvalId) ?? {
        decision: approval.decision ?? (approval.status === 'cancelled' ? 'cancel' : 'reject'),
        message: approval.message,
      };
    }
    return new Promise((resolve, reject) => {
      this.pending.set(approvalId, { resolve, reject });
    });
  }

  async answerApproval(approvalId: string, input: AnswerRuntimeApprovalInput): Promise<RuntimeApprovalRequest> {
    const approval = this.approvals.get(approvalId);
    if (!approval) throw new Error(`Approval not found: ${approvalId}`);
    if (approval.reviewer === 'automatic') {
      throw new Error('Automatic approval requests can only be resolved by the runtime reviewer.');
    }
    return this.resolveApproval(approvalId, input);
  }

  async resolveApproval(approvalId: string, input: AnswerRuntimeApprovalInput): Promise<RuntimeApprovalRequest> {
    const approval = this.approvals.get(approvalId);
    if (!approval) throw new Error(`Approval not found: ${approvalId}`);
    if (approval.status !== 'pending') return approval;
    validateElicitationAnswer(approval, input);
    validateUserInputAnswer(approval.userInput, input);

    const next: RuntimeApprovalRequest = {
      ...approval,
      status: input.decision === 'cancel' ? 'cancelled' : input.decision === 'reject' ? 'rejected' : 'approved',
      resolvedAt: this.clock.now().toISOString(),
      decision: input.decision,
      message: input.message,
    };
    this.approvals.set(approvalId, next);
    this.resolvedAnswers.set(approvalId, input);
    const pending = this.pending.get(approvalId);
    this.pending.delete(approvalId);
    pending?.resolve(input);
    this.pruneResolvedApprovals();
    return next;
  }

  async listApprovals(): Promise<RuntimeApprovalList> {
    return {
      approvals: [...this.approvals.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    };
  }

  forgetApproval(approvalId: string): void {
    if (this.approvals.get(approvalId)?.status === 'pending') return;
    this.approvals.delete(approvalId);
    this.resolvedAnswers.delete(approvalId);
  }

  rejectPending(error: Error): void {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
    for (const waiter of this.pendingApprovalWaiters) waiter.reject(error);
    this.pendingApprovalWaiters.clear();
  }

  private pendingApproval(): RuntimeApprovalRequest | undefined {
    return [...this.approvals.values()]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .find((approval) => approval.status === 'pending');
  }

  private resolvePendingApprovalWaiters(approval: RuntimeApprovalRequest): void {
    if (!this.pendingApprovalWaiters.size) return;
    const waiters = [...this.pendingApprovalWaiters];
    this.pendingApprovalWaiters.clear();
    for (const waiter of waiters) waiter.resolve(approval);
  }

  private pruneResolvedApprovals(): void {
    const resolved = [...this.approvals.values()]
      .filter((approval) => approval.status !== 'pending')
      .sort((left, right) => right.resolvedAt!.localeCompare(left.resolvedAt!));
    for (const approval of resolved.slice(MAX_RETAINED_RESOLVED_APPROVALS)) {
      this.approvals.delete(approval.id);
      this.resolvedAnswers.delete(approval.id);
    }
  }
}
