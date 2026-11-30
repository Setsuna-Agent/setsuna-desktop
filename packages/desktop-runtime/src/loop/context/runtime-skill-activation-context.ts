import { parsePluginMentions, type RuntimeMessage } from '@setsuna-desktop/contracts';
import { parseCollaborationAgentMentions } from '@setsuna-desktop/feature-collaboration/contracts';

/** Read the persisted transcript before hooks or compaction rewrite the model's copy of the request. */
export function currentTurnCapabilityInputs(messages: readonly RuntimeMessage[], turnId: string, regeneratedInputId?: string) {
  const requests = messages.filter((message) => isTaskInput(message) && !message.threadMessage);
  const current = requests.filter((message) => message.turnId === turnId || message.id === regeneratedInputId);
  // Legacy requests and assigned child tasks can route ordinary tools. Only the current user's own inputs carry explicit choices.
  const legacyInput = current.length ? undefined : requests.reverse().find((message) => !message.turnId);
  const inputs = legacyInput ? [legacyInput] : current;
  const userInputs = current.filter((message) => !message.promptSource && message.inputKind !== 'subagent_task');
  return {
    taskText: inputs.map((message) => message.content.trim()).filter(Boolean).join('\n'),
    userSelections: {
      pluginIds: [...new Set(userInputs.flatMap((message) => parsePluginMentions(message.content).map(({ pluginId }) => pluginId)))],
      skillIds: [...new Set(userInputs.flatMap((message) => message.skillIds ?? []))],
    },
    collaborationRoles: [...new Set(userInputs.flatMap((message) => parseCollaborationAgentMentions(message.content).map(({ role }) => role)))],
  };
}

export function isTaskInput(message: RuntimeMessage): boolean {
  return message.role === 'user'
    && message.visibility !== 'model'
    && !message.contextCompaction && !message.goalMode && !message.reviewMode && !message.planMode
    // Assigned tasks are actionable; collaboration reports, mailboxes and inherited history are context.
    && (!message.promptSource || (message.promptSource === 'collaboration' && message.inputKind === 'subagent_task'));
}
