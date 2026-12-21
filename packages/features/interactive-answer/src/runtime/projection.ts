import { FeatureEventRegistry, type SequencedThreadEventRecord } from '@setsuna-desktop/feature-core/events';
import { answerFeature, stateReset, stateSaved,
  type Projection, type StateChange, type Block } from '../contracts/index.js';

export function matches(a: Block, b: Block) {
  return a.threadId === b.threadId && a.turnId === b.turnId && a.messageId === b.messageId &&
    a.blockId === b.blockId && a.digest === b.digest;
}

const events = new FeatureEventRegistry<Projection>(answerFeature.id);
function update(state: Projection, change: StateChange) {
  const updates = state.updates.filter(item => !matches(item, change));
  return { ...state, updates: [...updates, change] };
}
events.register(stateSaved, update);
events.register(stateReset, update);
export const initial = (): Projection => ({ updates: [] });
export function reduce(state: Projection, record: SequencedThreadEventRecord): Projection {
  if (record.type === 'thread.context_cleared') return initial();
  if (record.type === 'messages.deleted' || record.type === 'messages.truncated' || record.type === 'message.updated') {
    const data = record.payload as { messageId?: string; messageIds?: string[]; removedMessageIds?: string[] };
    if (record.type === 'messages.truncated' && !data.removedMessageIds) return initial();
    const ids = new Set(data.messageIds ?? data.removedMessageIds ?? [data.messageId]);
    return { updates: state.updates.filter(v => !ids.has(v.messageId)) };
  }
  return events.reduce(state, record);
}
