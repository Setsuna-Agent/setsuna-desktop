import type { RuntimeEvent } from '../events.js';
import { cloneMessage, mergeCompactedMessages } from '../thread-event-projection.js';
import type { RuntimeMessage, RuntimeThread } from '../threads.js';

type CompactionPayload = Extract<RuntimeEvent, { type: 'thread.context_compacted' }>['payload'];

/** The model window can omit nested executions and reorder tool results. Only
 * new window entries (normally the summary) need a position in the transcript. */
export function projectCompactedMessages(
  thread: RuntimeThread,
  { messages, sourceMessageIds }: CompactionPayload,
): RuntimeMessage[] {
  const partial = thread.messagePage?.nextBefore != null;
  // Legacy checkpoints replaced the whole window and can introduce historical messages.
  if (!sourceMessageIds && !partial) return mergeCompactedMessages(thread.messages, messages);

  const captured = sourceMessageIds && new Set(sourceMessageIds);
  const existing = new Set(thread.messages.map((message) => message.id));
  const replacements = new Map<string, { message: RuntimeMessage; before?: RuntimeMessage[] }>();
  let pending: RuntimeMessage[] | undefined;
  for (const message of messages) {
    if (existing.has(message.id)) {
      replacements.set(message.id, { message, before: pending });
      pending = undefined;
      continue;
    }
    // An SSE event covers the entire model history. Older exchanges must enter
    // a partial transcript only through its page cursor.
    const newSummary = message.contextCompaction && message.visibility !== 'transcript' && !captured?.has(message.id);
    if (!partial || newSummary) (pending ??= []).push(cloneMessage(message));
  }

  const result: RuntimeMessage[] = [];
  let windowEnd = 0;
  for (const original of thread.messages) {
    const replacement = replacements.get(original.id);
    if (replacement) {
      if (replacement.before) result.push(...replacement.before);
      result.push(projectExistingMessage(original, replacement.message));
    } else if (!captured || captured.has(original.id)) {
      if (original.visibility !== 'model') result.push({ ...original, visibility: 'transcript' });
    } else {
      result.push(original);
      continue;
    }
    windowEnd = result.length;
  }
  // A background summary without a retained tail precedes any later input.
  if (pending) result.splice(windowEnd, 0, ...pending);
  return result;
}

function projectExistingMessage(original: RuntimeMessage, replacement: RuntimeMessage): RuntimeMessage {
  // The sampling copy lacks execution details and may contain a rewritten prompt.
  // Retained review inputs carry the full policy used to resume that review.
  if (original.inputKind === 'review' && replacement.visibility !== 'transcript') {
    return { ...original, content: replacement.content, turnId: replacement.turnId, visibility: replacement.visibility };
  }
  return original.visibility === replacement.visibility ? original : { ...original, visibility: replacement.visibility };
}
