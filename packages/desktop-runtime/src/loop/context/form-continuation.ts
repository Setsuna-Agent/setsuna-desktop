import { REQUEST_USER_INPUT_TOOL_NAME, type RuntimeMessage } from '@setsuna-desktop/contracts';
import { boundToolOutput, TOOL_OUTPUT_BUDGET_DEFAULT_TOKENS } from '../tools/tool-output-budget.js';

export function formContinuationInput(message: RuntimeMessage, transcript: readonly RuntimeMessage[]): string | undefined {
  const reply = message.userInputReply;
  if (!reply) return;
  const result = transcript.find((item) => item.id === reply.resultMessageId);
  const source = transcript.find((item) => item.id === reply.questionMessageId);
  const originalCallId = source?.toolCalls?.find((call) => call.id === result?.toolCallId)?.originalId ?? result?.toolCallId;
  const question = source?.toolRuns?.find((run) => run.name === REQUEST_USER_INPUT_TOOL_NAME && run.id === originalCallId)?.userInput;
  if (!question || !result) return;
  const context = boundToolOutput({
    content: JSON.stringify({
      ...(result.toolResultRef ? { result_id: result.toolResultRef.resultId } : {}),
      question,
      ...(result.status === 'error' ? { status: 'error' } : {}),
      answer: result.content,
    }),
    tokenLimit: TOOL_OUTPUT_BUDGET_DEFAULT_TOKENS,
  });
  return `${message.content}\n\n${context.content}`;
}

/** Replay the exact hook-approved input. Legacy links lack a recorded decision, so keep their displayed text. */
export function projectFormContinuationHistory(history: RuntimeMessage[]): RuntimeMessage[] {
  if (!history.some((message) => message.userInputReply?.modelInput !== undefined)) return history;
  return history.map((message) => {
    if (message.visibility === 'transcript') return message;
    const content = message.userInputReply?.modelInput;
    if (content === null) return { ...message, visibility: 'transcript' };
    return content !== undefined && content !== message.content ? { ...message, content } : message;
  });
}

/** A compaction event owns message visibility, while the transcript owns the displayed form input. */
export function restoreFormContinuationText(messages: RuntimeMessage[], transcript: readonly RuntimeMessage[]): RuntimeMessage[] {
  if (!messages.some((message) => message.userInputReply)) return messages;
  const byId = new Map(transcript.map((message) => [message.id, message]));
  return messages.map((message) => {
    const stored = message.userInputReply && byId.get(message.id);
    return stored ? { ...message, content: stored.content, turnId: stored.turnId } : message;
  });
}
