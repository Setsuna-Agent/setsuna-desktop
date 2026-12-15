import type { RuntimeModelRequestStepSnapshot } from '../provider.js';

export type RuntimeThreadMessagePageInfo = {
  nextBefore: number | null;
  total: number;
};

export type RuntimeMessagePageQuery = {
  before?: number;
  /** Prefer the current position of this message if compaction shifted the numeric cursor. */
  beforeMessageId?: string;
  /** Target record count; transcript pages keep prompts together up to a hard cap of 200 records. */
  limit?: number;
};

/**
 * A model request can reference the entire preceding conversation. Copying every
 * ID list into a chat page makes its size quadratic even with a fixed page limit.
 * Only the last transcript input of a Skill is used to anchor it to a reply.
 * Full thread reads and the event log keep the original request diagnostics.
 */
export function createMessagePageStepProjector(messages: readonly { id: string }[]) {
  let positions: Map<string, number> | undefined;
  return (snapshot: RuntimeModelRequestStepSnapshot): RuntimeModelRequestStepSnapshot => {
    let boundary = -1;
    if (snapshot.selectedSkills.length) {
      positions ??= new Map(messages.map((message, index) => [message.id, index]));
      for (const id of snapshot.conversationMessageIds ?? snapshot.messageIds) {
        boundary = Math.max(boundary, positions.get(id) ?? -1);
      }
    }
    return {
      ...snapshot,
      conversationMessageIds: boundary < 0 ? [] : [messages[boundary]!.id],
      messageIds: [],
      inputMessageIds: undefined,
    };
  };
}
