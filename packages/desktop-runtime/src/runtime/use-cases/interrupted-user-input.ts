import { isDeepStrictEqual } from 'node:util';
import {
  isPendingToolApproval,
  REQUEST_USER_INPUT_TOOL_NAME,
  runtimeText,
  type AnswerRuntimeApprovalInput,
  type PendingRuntimeEvent,
  type RuntimeHookRun,
  type RuntimeThread,
} from '@setsuna-desktop/contracts';
import { sha256CanonicalJson } from '../../hooks/runtime-hook-output.js';
import { createRuntimeToolHookRunner } from '../../hooks/runtime-hooks.js';
import { parseToolArguments } from '../../loop/core/agent-loop-tool-utils.js';
import { prepareStoredToolOutput } from '../../loop/tools/stored-tool-output.js';
import { TOOL_OUTPUT_BUDGET_DEFAULT_TOKENS } from '../../loop/tools/tool-output-budget.js';
import { filterToolResult } from '../../loop/tools/tool-result-filter.js';
import { RUN_CODE_TOOL_NAME } from '../../loop/tools/programmatic-tool.js';
import type { ThreadStore } from '../../ports/thread-store.js';
import type { ToolResultStore } from '../../ports/tool-result-store.js';
import { userInputResult, validateUserInputAnswer } from '../../utils/structured-input-response.js';
import type { RuntimeContainer } from '../runtime-factory.js';
import { RuntimeUseCaseError, runtimeUseCaseErrorMessage } from './errors.js';

type UserInputHost = Pick<RuntimeContainer, 'agentLoop' | 'clock' | 'configStore' | 'environmentResolver' | 'eventWriter'
  | 'extensionManager' | 'ids' | 'threadStore'> & { toolResultStore: Pick<ToolResultStore, 'withPendingResult'> };

/** Accepts an answer to the original persisted form without rerunning the interrupted tools. */
export function answerInterruptedUserInput(
  runtime: UserInputHost,
  threadId: string,
  approvalId: string,
  input: AnswerRuntimeApprovalInput,
): Promise<void> {
  return runtime.agentLoop.commitFormReply(threadId, async () => {
    const thread = await runtime.threadStore.getThread(threadId);
    if (!thread) throw new RuntimeUseCaseError('thread_not_found', `Thread not found: ${threadId}`);
    const form = findUserInput(thread, approvalId);
    if (thread.archived || !form) throw unavailable();

    const response = input.userInputResponse;
    try {
      validateUserInputAnswer({ toolName: form.run.name, userInput: form.run.userInput }, input);
      if (!response || response.action === 'timeout') throw new Error('This form requires a user response.');
    } catch (error) {
      throw new RuntimeUseCaseError('invalid_input', runtimeUseCaseErrorMessage(error));
    }
    const result = userInputResult(response);
    const receipt = { action: response.action, answerFingerprint: sha256CanonicalJson(result.data) };
    if (!isPendingToolApproval(form.run)) {
      if (isDeepStrictEqual(form.run.data, result.data) || isDeepStrictEqual(form.run.data, receipt)
        || (response.action === 'cancel' && form.run.approvalStatus === 'cancelled' && form.run.approvalResolutionSource === 'user')) return;
      throw unavailable();
    }
    if (!form.run.interruptedUserInput) throw unavailable();

    const { message, run, turnId } = form;
    const createdAt = runtime.clock.now().toISOString();
    const base = { threadId, turnId, createdAt };
    const events: PendingRuntimeEvent[] = [{
      ...base, id: runtime.ids.id('event'), type: 'approval.resolved',
      payload: { approvalId, messageId: message.id, decision: input.decision, source: 'user' },
    }];
    const commit = async () => {
      const saved = await runtime.eventWriter.appendBatch(threadId, events, (current) => {
        const pending = findUserInput(current, approvalId);
        return !current.archived && pending?.message.id === message.id
          && pending.run.interruptedUserInput === true && isPendingToolApproval(pending.run);
      });
      if (!saved.length) throw unavailable();
    };
    if (response.action === 'cancel') {
      await commit();
      return;
    }

    const config = await runtime.configStore.getConfig();
    const environment = await runtime.environmentResolver.resolve({
      threadId, projectId: thread.projectId, workspaceId: thread.workspaceId, threadCreatedAt: thread.createdAt,
    });
    const call = message.toolCalls?.find((item) => (item.originalId ?? item.id) === run.id && item.name === run.name);
    const toolArguments = await originalFormArguments(runtime.threadStore, threadId, turnId, approvalId, run.id);
    const toolCall = { id: run.id, name: run.name, arguments: toolArguments ?? call?.arguments ?? JSON.stringify(run.userInput) };
    const recordHook = async (type: 'hook.started' | 'hook.completed', payload: RuntimeHookRun) => {
      events.push({ ...base, id: runtime.ids.id('event'), type, createdAt: payload.completedAt ?? payload.startedAt ?? createdAt, payload });
    };
    const visible = await filterToolResult({
      approvalPolicy: config.approvalPolicy, environment, toolCall, parsedArguments: parseToolArguments(toolCall.arguments), result,
      context: { threadId, turnId, projectId: thread.projectId, features: config.features, environment },
      events: { publishHookStarted: (run) => recordHook('hook.started', run), publishHookCompleted: (run) => recordHook('hook.completed', run) },
    }, { hookRunner: createRuntimeToolHookRunner(config), extensions: runtime.extensionManager, plugin: run.plugin });
    const text = runtimeText(config.desktopSettings?.interfaceLanguage);
    const resultMessageId = runtime.ids.id('msg');
    const queuedId = runtime.ids.id('queued_input');
    await runtime.toolResultStore.withPendingResult(async (store) => {
      const reply = await prepareStoredToolOutput({
        threadId, toolCall, content: visible.content, tokenLimit: TOOL_OUTPUT_BUDGET_DEFAULT_TOKENS, ids: runtime.ids, store,
      });
      events.push({
        ...base, id: runtime.ids.id('event'), type: 'tool.completed',
        payload: {
          messageId: message.id, toolCallId: run.id, toolName: run.name, status: 'success', content: result.preview ?? reply.content,
          resultPreview: result.preview, data: visible.content === result.content && !visible.blocked ? result.data : receipt,
        },
      }, {
        ...base, id: runtime.ids.id('event'), type: 'message.created',
        payload: { message: {
          id: resultMessageId, turnId, role: 'tool', toolCallId: run.id, toolName: run.name,
          ...(!call && message.toolCalls?.some((item) => item.name === RUN_CODE_TOOL_NAME) ? { visibility: 'transcript' } : {}),
          ...reply, createdAt, status: visible.blocked ? 'error' : 'complete',
        } },
      }, {
        id: runtime.ids.id('event'), threadId, createdAt, type: 'turn.input_queued',
        payload: { input: {
          id: queuedId, kind: 'message', createdAt,
          input: response.action === 'submit'
            ? text('Continue with the form response.', '根据表单回答继续。')
            : text('Continue after skipping this question.', '跳过这个问题并继续。'),
          userInputReply: { questionMessageId: message.id, resultMessageId },
        } },
      });
      await commit();
    }, async () => {
      const current = await runtime.threadStore.getThread(threadId);
      return current?.messages.some((item) => item.id === resultMessageId) ?? false;
    });
    return queuedId;
  });
}

/** Read the effective input once on recovery. Older form events may only have the tool.started preview. */
async function originalFormArguments(store: ThreadStore, threadId: string, turnId: string, approvalId: string, callId: string) {
  const events = await store.listEvents(threadId, 0, { turnId, types: ['tool.started', 'approval.requested'] });
  let preview: string | undefined;
  for (const event of events) {
    if (event.type === 'tool.started' && event.payload.toolCallId === callId && event.payload.toolName === REQUEST_USER_INPUT_TOOL_NAME) {
      preview = event.payload.argumentsPreview;
    }
    if (event.type === 'approval.requested' && event.payload.approval.id === approvalId) {
      if (event.payload.userInputToolArguments !== undefined) return event.payload.userInputToolArguments;
      break;
    }
  }
  return preview && typeof parseToolArguments(preview) === 'object' ? preview : undefined;
}

function findUserInput(thread: Readonly<RuntimeThread>, approvalId: string) {
  for (const message of thread.messages) {
    if (message.role !== 'assistant' || !message.turnId) continue;
    const run = message.toolRuns?.find((item) =>
      item.approvalId === approvalId && item.name === REQUEST_USER_INPUT_TOOL_NAME && item.userInput);
    if (run) return { message, turnId: message.turnId, run };
  }
  return null;
}

function unavailable() {
  return new RuntimeUseCaseError('conflict', 'This question is no longer awaiting an answer.');
}
