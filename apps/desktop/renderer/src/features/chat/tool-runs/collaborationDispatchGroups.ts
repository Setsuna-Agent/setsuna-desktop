import type { RuntimeToolRun } from '@setsuna-desktop/contracts';
import {
  isCollaborationDispatchApproval, readCollaborationDispatchMembers,
  type CollaborationDispatchApprovalRun, type CollaborationDispatchMember,
} from '../../../composition/CollaborationFeatureBoundary.js';

export type CollaborationDispatchRuns = [approval: CollaborationDispatchApprovalRun, ...peers: RuntimeToolRun[]];

export function collaborationDispatchMembers(run: CollaborationDispatchApprovalRun): readonly CollaborationDispatchMember[] {
  return readCollaborationDispatchMembers(run.id, run.name, run.approvalArgumentsPreview ?? run.argumentsPreview, run.approvalReason);
}

/** Only the first call carries the approval. Later tool events belong to it by ID within this model response. */
export function indexCollaborationDispatchRuns(runs: readonly RuntimeToolRun[]) {
  const approvals = runs.filter(isCollaborationDispatchApproval);
  if (!approvals.length) return;
  const byId = new Map(runs.map((run) => [run.id, run]));
  const groups = new Map<string, CollaborationDispatchRuns>();
  for (const approval of approvals) {
    const group: CollaborationDispatchRuns = [approval];
    groups.set(approval.id, group);
    for (const member of collaborationDispatchMembers(approval)) {
      const peer = byId.get(member.toolCallId);
      if (!peer || peer.approvalId || peer.plugin || peer.name !== member.toolName || groups.has(peer.id)) continue;
      groups.set(peer.id, group);
      group.push(peer);
    }
  }
  return groups;
}
