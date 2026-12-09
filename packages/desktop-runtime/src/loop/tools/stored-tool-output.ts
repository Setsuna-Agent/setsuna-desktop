import type { RuntimeMessage, RuntimeToolCall } from '@setsuna-desktop/contracts';
import type { IdGenerator } from '../../ports/id-generator.js';
import type { ToolResultStore } from '../../ports/tool-result-store.js';
import { boundToolOutput } from './tool-output-budget.js';
import { READ_TOOL_RESULT_TOOL_NAME } from './tool-router.js';

/** Limit the first visible result and retain its original for subsequent range reads. */
export async function prepareStoredToolOutput({
  threadId, toolCall, content, tokenLimit, ids, store,
}: {
  threadId: string;
  toolCall: Pick<RuntimeToolCall, 'id' | 'name'>;
  content: string;
  tokenLimit: number;
  ids: IdGenerator;
  store?: Pick<ToolResultStore, 'save'>;
}): Promise<Pick<RuntimeMessage, 'content' | 'toolResultRef'>> {
  const bounded = boundToolOutput({ content, tokenLimit });
  const needsReference = bounded.truncated
    || (toolCall.name !== READ_TOOL_RESULT_TOOL_NAME && bounded.originalEstimatedTokens >= 1_024);
  if (!store || !needsReference) return { content: bounded.content };

  const resultId = ids.id('tool_result');
  let locallyTruncated: boolean;
  try {
    const saved = await store.save({
      resultId,
      threadId,
      toolCallId: toolCall.id,
      toolName: toolCall.name,
      fullText: content,
      originalEstimatedTokens: bounded.originalEstimatedTokens,
      visibleTokenLimit: tokenLimit,
      locallyTruncated: false,
    });
    locallyTruncated = saved.locallyTruncated;
  } catch (error) {
    console.warn(`[desktop-runtime] Failed to store tool result ${resultId}.`, error);
    return { content: bounded.content };
  }
  const visible = bounded.truncated ? boundToolOutput({ content, tokenLimit, resultId, locallyTruncated }) : bounded;
  return {
    content: visible.content,
    toolResultRef: {
      resultId,
      originalEstimatedTokens: visible.originalEstimatedTokens,
      visibleTokens: visible.visibleTokens,
      visibleTokenLimit: tokenLimit,
      ...(locallyTruncated ? { locallyTruncated: true } : {}),
    },
  };
}
