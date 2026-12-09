import {
  REQUEST_USER_INPUT_TOOL_NAME,
  type RuntimeMessage,
  type RuntimeToolCall,
} from '@setsuna-desktop/contracts';
import type { RuntimeToolCallWireRewrite } from '@setsuna-desktop/feature-conversation-debug/contracts';
import { createHash } from 'node:crypto';

export const LEGACY_ORPHAN_TOOL_RESULT_OMITTED_WARNING = 'legacy_orphan_tool_result_omitted';
const INTERRUPTED_RESULT_ID_PREFIX = 'model_recovery_';

export type RuntimeModelConversationNormalization = {
  diagnostics: {
    interruptedToolResultMessageIds: string[];
    orphanToolResultMessageIds: string[];
    wireToolCallRewrites: RuntimeToolCallWireRewrite[];
  };
  messages: RuntimeMessage[];
  warnings: string[];
};

/** Refresh persisted history in checkpoint order while keeping the current turn's model-only inputs and edits. */
export function refreshSamplingConversation(current: RuntimeMessage[], persisted: RuntimeMessage[], turnId: string): RuntimeMessage[] {
  const persistedIds = new Set(persisted.map((message) => message.id));
  const activeById = new Map<string, RuntimeMessage[]>();
  let pending: RuntimeMessage[] = [];
  for (const message of current) {
    if (message.turnId !== turnId) continue;
    pending.push(message);
    if (persistedIds.has(message.id)) {
      activeById.set(message.id, pending);
      pending = [];
    }
  }
  const refreshed = persisted.flatMap((message) => {
    const active = activeById.get(message.id);
    if (active) return active;
    // Steering and mailbox inputs join this turn only when its runner drains them.
    return message.turnId === turnId && !message.contextCompaction ? [] : [message];
  });
  return refreshed.concat(pending);
}

/**
 * Repairs model-wire compatibility without mutating semantic history.
 *
 * Provider call IDs are transaction-local in practice, even though provider request formats need
 * them to be unique within one submitted window. Reused IDs are deterministically rewritten on the
 * model-facing copy together with their result. Legacy orphan results are retained for the
 * transcript but hidden from the model because guessing their missing call would be unsafe.
 */
export function normalizeModelConversationHistory(
  messages: RuntimeMessage[],
): RuntimeModelConversationNormalization {
  const compatible = normalizeToolTransactionsForModel(messages);
  assertModelHistoryInvariants(compatible.messages);
  const orderedMessages = normalizeConversationOrder(compatible.messages);
  return {
    diagnostics: {
      ...compatible.diagnostics,
      interruptedToolResultMessageIds: orderedMessages
        .filter(isInterruptedToolResult)
        .map((message) => message.id),
    },
    messages: orderedMessages,
    warnings: compatible.warnings,
  };
}

/** Rejects ambiguous tool history before any provider request can use it. */
export function assertModelHistoryInvariants(messages: RuntimeMessage[]): void {
  const callIndexById = new Map<string, number>();
  const resultIndexByCallId = new Map<string, number>();
  for (const [index, message] of messages.entries()) {
    if (message.visibility === 'transcript') continue;
    if (message.role === 'assistant') {
      for (const call of message.toolCalls ?? []) {
        if (!call.id) throw invalidModelHistory('assistant tool call is missing an id');
        if (callIndexById.has(call.id)) {
          throw invalidModelHistory(`duplicate tool call id "${call.id}"`);
        }
        callIndexById.set(call.id, index);
      }
      continue;
    }
    if (message.role !== 'tool') continue;
    if (!message.toolCallId) throw invalidModelHistory(`tool result "${message.id}" is missing a tool call id`);
    if (resultIndexByCallId.has(message.toolCallId)) {
      throw invalidModelHistory(`multiple tool results reference call id "${message.toolCallId}"`);
    }
    resultIndexByCallId.set(message.toolCallId, index);
  }

  for (const [callId, resultIndex] of resultIndexByCallId) {
    const callIndex = callIndexById.get(callId);
    if (callIndex === undefined) {
      throw invalidModelHistory(`tool result references unknown call id "${callId}"`);
    }
    if (callIndex >= resultIndex) {
      throw invalidModelHistory(`tool result for call id "${callId}" appears before its assistant call`);
    }
  }
}

/**
 * Ensures a newly sampled batch is internally unambiguous.
 *
 * A provider may legitimately reuse an ID from an older transaction. The next model request
 * canonicalizes that persisted semantic ID into a window-unique wire ID.
 */
export function assertNewToolCallBatchInvariants(toolCalls: RuntimeToolCall[]): void {
  const batchIds = new Set<string>();
  for (const call of toolCalls) {
    if (!call.id) throw invalidModelHistory('new assistant tool call is missing an id');
    if (batchIds.has(call.id)) {
      throw invalidModelHistory(`duplicate tool call id "${call.id}"`);
    }
    batchIds.add(call.id);
  }
}

function normalizeToolTransactionsForModel(
  messages: RuntimeMessage[],
): RuntimeModelConversationNormalization {
  const output: RuntimeMessage[] = [];
  const warnings = new Set<string>();
  const usedWireIds = new Set<string>();
  let activeCalls = new Map<string, string>();
  let activeRewrites = new Map<string, RuntimeToolCallWireRewrite>();
  let activeAssistantTurnId: string | undefined;
  const userInputCalls = new Map<string, { wireId: string; rewrite?: RuntimeToolCallWireRewrite }>();
  const orphanToolResultMessageIds: string[] = [];
  const wireToolCallRewrites: RuntimeToolCallWireRewrite[] = [];

  for (const message of messages) {
    // A retained window may contain a placeholder from an earlier request. Rebuild it only
    // if this replay still has no recorded result, so a late form answer can take its place.
    if (isInterruptedToolResult(message)) continue;
    if (message.visibility === 'transcript') {
      // A hidden assistant is still a transaction boundary. Clearing here prevents an orphan
      // result from being attached to an older visible call that happened to reuse the same ID.
      if (message.role === 'assistant') activeCalls = new Map();
      if (message.role === 'assistant') activeRewrites = new Map();
      output.push(message);
      continue;
    }
    if (message.role === 'assistant') {
      activeCalls = new Map();
      activeRewrites = new Map();
      activeAssistantTurnId = message.turnId;
      const calls = message.toolCalls ?? [];
      const transactionIds = new Set<string>();
      let rewritten = false;
      const toolCalls = calls.map((call, callIndex) => {
        if (!call.id) throw invalidModelHistory('assistant tool call is missing an id');
        if (transactionIds.has(call.id)) {
          throw invalidModelHistory(`duplicate tool call id "${call.id}"`);
        }
        transactionIds.add(call.id);
        // Old retained windows lack originalId. A persisted form run still owns the semantic ID.
        let originalId = call.originalId ?? call.id;
        if (!call.originalId && call.name === REQUEST_USER_INPUT_TOOL_NAME && call.id.startsWith('call_setsuna_')) {
          const run = message.toolRuns?.find((item) => item.name === call.name && item.userInput
            && uniqueWireToolCallId(message, item, callIndex, usedWireIds) === call.id);
          if (run) originalId = run.id;
        }
        const wireId = usedWireIds.has(call.id)
          ? uniqueWireToolCallId(message, call, callIndex, usedWireIds)
          : call.id;
        usedWireIds.add(wireId);
        activeCalls.set(call.id, wireId);
        const changed = wireId !== call.id || (originalId !== call.id && !call.originalId);
        rewritten ||= changed;
        if (wireId !== call.id) {
          const rewrite: RuntimeToolCallWireRewrite = {
            assistantMessageId: message.id,
            callIndex,
            providerMetadataRemoved: Boolean(message.providerMetadata),
            semanticCallId: originalId,
            toolResultMessageIds: [],
            wireCallId: wireId,
          };
          activeRewrites.set(call.id, rewrite);
          wireToolCallRewrites.push(rewrite);
        }
        if (message.turnId && call.name === REQUEST_USER_INPUT_TOOL_NAME) {
          const entry = { wireId, rewrite: activeRewrites.get(call.id) };
          userInputCalls.set(`${message.turnId}:${originalId}`, entry);
          userInputCalls.set(`${message.turnId}:${wireId}`, entry);
        }
        return changed ? { ...call, originalId, id: wireId } : call;
      });
      if (!rewritten) {
        output.push(message);
        continue;
      }
      // Native envelopes still reference the vendor ID. Once the semantic copy is rewritten,
      // forcing semantic replay is safer than partially rewriting signed/encrypted provider state.
      const rewrittenMessage = { ...message, toolCalls };
      delete rewrittenMessage.providerMetadata;
      output.push(rewrittenMessage);
      continue;
    }
    if (message.role !== 'tool') {
      // A compaction summary starts a replacement model window. Tool results after it cannot be
      // paired with calls that only survived on the archived side of the old boundary.
      if (message.contextCompaction) {
        activeCalls = new Map();
        userInputCalls.clear();
      }
      if (message.contextCompaction) activeRewrites = new Map();
      output.push(message);
      continue;
    }

    const callId = message.toolCallId ?? '';
    // A restored form can be answered after a newer assistant reused the same provider call ID.
    const replyTurnId = message.toolName === REQUEST_USER_INPUT_TOOL_NAME ? message.turnId : undefined;
    const original = replyTurnId ? userInputCalls.get(`${replyTurnId}:${callId}`) : undefined;
    const matchesActiveTurn = !replyTurnId || !activeAssistantTurnId || replyTurnId === activeAssistantTurnId;
    const wireId = original?.wireId ?? (matchesActiveTurn ? activeCalls.get(callId) : undefined);
    if (!wireId) {
      output.push({ ...message, visibility: 'transcript' });
      orphanToolResultMessageIds.push(message.id);
      warnings.add(LEGACY_ORPHAN_TOOL_RESULT_OMITTED_WARNING);
      continue;
    }
    const rewrite = original ? original.rewrite : activeRewrites.get(callId);
    rewrite?.toolResultMessageIds.push(message.id);
    output.push(wireId === message.toolCallId
      ? message
      : { ...message, toolCallId: wireId });
  }

  return {
    diagnostics: {
      interruptedToolResultMessageIds: [],
      orphanToolResultMessageIds,
      wireToolCallRewrites,
    },
    messages: output,
    warnings: [...warnings],
  };
}

function uniqueWireToolCallId(
  assistantMessage: RuntimeMessage,
  call: Pick<RuntimeToolCall, 'id'>,
  callIndex: number,
  usedWireIds: ReadonlySet<string>,
): string {
  let collision = 0;
  while (true) {
    const digest = createHash('sha256')
      .update(`${assistantMessage.id}\0${callIndex}\0${call.id}\0${collision}`)
      .digest('hex')
      .slice(0, 24);
    const candidate = `call_setsuna_${digest}`;
    if (!usedWireIds.has(candidate)) return candidate;
    collision += 1;
  }
}

function normalizeConversationOrder(messages: RuntimeMessage[]): RuntimeMessage[] {
  const output: RuntimeMessage[] = [];
  let index = 0;

  while (index < messages.length) {
    const message = messages[index]!;
    output.push(message);
    index += 1;
    if (message.visibility === 'transcript' || message.role !== 'assistant' || !message.toolCalls?.length) continue;

    const pendingCalls = new Map(message.toolCalls.map((call) => [call.id, call]));
    const deferred: RuntimeMessage[] = [];
    while (index < messages.length && pendingCalls.size) {
      const candidate = messages[index]!;
      index += 1;
      if (
        candidate.role === 'tool'
        && candidate.visibility !== 'transcript'
        && candidate.toolCallId
        && pendingCalls.has(candidate.toolCallId)
      ) {
        output.push(candidate);
        pendingCalls.delete(candidate.toolCallId);
      } else {
        deferred.push(candidate);
      }
    }

    for (const call of pendingCalls.values()) output.push(interruptedToolResult(message, call));
    if (deferred.length) output.push(...normalizeConversationOrder(deferred));
  }

  return output;
}

function invalidModelHistory(detail: string): Error {
  return new Error(`Invalid model history: ${detail}.`);
}

function isInterruptedToolResult(message: RuntimeMessage): boolean {
  return message.role === 'tool' && message.visibility === 'model' && message.id.startsWith(INTERRUPTED_RESULT_ID_PREFIX);
}

function interruptedToolResult(assistantMessage: RuntimeMessage, call: RuntimeToolCall): RuntimeMessage {
  return {
    id: `${INTERRUPTED_RESULT_ID_PREFIX}${assistantMessage.id}_${call.id}`,
    turnId: assistantMessage.turnId,
    role: 'tool',
    content: `Tool ${call.name} did not produce a recorded result because its execution was interrupted.`,
    toolCallId: call.id,
    toolName: call.name,
    createdAt: assistantMessage.createdAt,
    status: 'complete',
    visibility: 'model',
  };
}
