import type { AnswerRuntimeApprovalInput, RuntimeApprovalRequest, SweToolUserInputRequest } from '@setsuna-desktop/contracts';
import { isCollaborationDispatchTool, readCollaborationDispatchMembers } from '@setsuna-desktop/feature-collaboration/contracts';
import { AppServerRpcError } from './errors.js';
import { recordInput } from './input.js';

const allow = 'Allow once';
const decline = 'Decline';

/** SWE clients return option labels. Bind the question and its answer to the original one-time approval. */
export function appServerDispatchApprovalRequest(approval: RuntimeApprovalRequest): SweToolUserInputRequest | undefined {
  if (!isCollaborationDispatchTool(approval.toolName) || approval.reviewer === 'automatic') return;
  const members = readCollaborationDispatchMembers(approval.toolCallId, approval.toolName, approval.argumentsPreview, approval.reason);
  const tasks = members.map(({ target, task, toolName }) => {
    const recipient = 'thread_id' in target ? target.thread_id : [target.role, target.name].filter(Boolean).join(' / ');
    return `${toolName} (${recipient})\n${task}`;
  });
  return {
    method: 'item/tool/requestUserInput',
    id: approval.id,
    params: {
      threadId: approval.threadId, turnId: approval.turnId, itemId: approval.toolCallId,
      isBlocking: true, autoResolutionMs: null,
      questions: [{
        id: approval.id, header: 'Delegation', question: tasks.join('\n\n'), isOther: false, isSecret: false,
        options: [
          { label: decline, description: 'Continue without dispatching these tasks.' },
          { label: allow, description: 'Allow the listed tasks for this request.' },
        ],
      }],
    },
  };
}

export function appServerDispatchApprovalAnswer(approval: RuntimeApprovalRequest | undefined, answers: unknown): AnswerRuntimeApprovalInput {
  if (!approval || !isCollaborationDispatchTool(approval.toolName) || approval.reviewer === 'automatic') {
    throw new AppServerRpcError(-32602, 'No matching delegation approval');
  }
  const entries = Object.entries(recordInput(answers));
  // A client may dismiss the question by submitting an empty answer set.
  if (!entries.length) return { decision: 'reject' };
  const [[id, answer]] = entries;
  const choices = recordInput(answer).answers;
  if (entries.length !== 1 || id !== approval.id || !Array.isArray(choices) || choices.length !== 1
    || (choices[0] !== allow && choices[0] !== decline)) {
    throw new AppServerRpcError(-32602, 'Invalid delegation approval answer');
  }
  return { decision: choices[0] === allow ? 'approve' : 'reject' };
}
