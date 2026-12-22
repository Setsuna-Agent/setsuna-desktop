import type { RuntimeMessage, RuntimeTaskCheckpoint } from '@setsuna-desktop/contracts';
import { isTaskInput } from './runtime-skill-activation-context.js';

/** Extract only successful, model-visible receipts. An assistant's proposed call is not evidence. */
export function taskCheckpoint(history: RuntimeMessage[], retained: RuntimeMessage[]): RuntimeTaskCheckpoint | undefined {
  const state: RuntimeTaskCheckpoint = {
    inputIds: retained.filter(message => message.visibility !== 'transcript' && isTaskInput(message)).slice(-8).map(message => message.id),
    deliverables: [], results: [],
  };
  for (const message of history) {
    if (message.visibility === 'transcript') continue;
    const previous = message.contextCompaction?.taskCheckpoint;
    if (previous) {
      state.reportedPlan = previous.reportedPlan;
      state.deliverables = previous.deliverables.slice(-4);
      state.results = previous.results.slice(-6);
    }
    if (message.role !== 'tool' || message.status !== 'complete' || !message.toolName) continue;
    const tool = message.toolName;
    if (tool === 'update_plan') {
      state.reportedPlan = { messageId: message.id, content: message.content.slice(0, 2_400) };
    } else if (tool === 'publish_artifact' || (tool === 'design_export' && exportedFile(message.content))) {
      state.deliverables.push({ messageId: message.id, tool, receipt: message.content.slice(0, 512) });
      state.deliverables = state.deliverables.slice(-4);
    }
    if (message.toolResultRef) {
      state.results.push({ tool, resultId: message.toolResultRef.resultId });
      state.results = state.results.slice(-6);
    }
  }
  // A newer live plan is already present verbatim in the tail.
  if (retained.some(item => item.visibility !== 'transcript' && item.role === 'tool'
    && item.status === 'complete' && item.toolName === 'update_plan')) delete state.reportedPlan;
  return state.reportedPlan || state.deliverables.length || state.results.length ? state : undefined;
}

function exportedFile(content: string): boolean {
  try {
    const receipt = JSON.parse(content.split('\n', 1)[0]);
    return receipt?.exported === true && typeof receipt?.path === 'string';
  } catch { return false; }
}
