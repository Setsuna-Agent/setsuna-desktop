import type {
  QueueTurnInput,
  SendTurnInput,
  SteerTurnInput,
} from '@setsuna-desktop/contracts';
import { normalizeRuntimeQueuedTurnInputKind } from '@setsuna-desktop/contracts';
import { readChatDesignReference } from '@setsuna-desktop/feature-design/contracts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { URL } from 'node:url';
import { stringInput } from './app-server/input.js';
import { RuntimeHttpError } from './http-error.js';
import {
  decodeRuntimeId,
  isRuntimeMessageAttachment,
  readBody,
  responseFormatInput,
  sendJson,
} from './http-utils.js';
import { cancelRuntimeTurn } from './runtime-thread-events.js';
import {
  handleSse,
  runtimeEventStreamExperimentalApi,
  runtimeEventStreamFormat,
} from './sse.js';
import type { RuntimeFactory } from './types.js';
import { resolveRuntimeModelSelectionInput } from './runtime-model-selection-input.js';
import { runtimeSkillReferenceList } from './runtime-skill-reference-input.js';

type RuntimeTurnInputBody = {
  attachments?: unknown;
  clientId?: unknown;
  acceptedResponseFormats?: unknown;
  editorContext?: unknown;
  collaborationMode?: unknown;
  collaboration_mode?: unknown;
  expectedTurnId?: unknown;
  input?: unknown;
  modelSelection?: unknown;
  model_selection?: unknown;
  planDecision?: unknown;
  plan_decision?: unknown;
  skillIds?: unknown;
  skillReferences?: unknown;
  thinking?: unknown;
  thinkingEffort?: unknown;
  thinking_effort?: unknown;
};

export async function handleRuntimeTurnRequest(
  runtime: RuntimeFactory,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
): Promise<boolean> {
  const turnMatch = url.pathname.match(/^\/v1\/threads\/([^/]+)\/turns$/u);
  if (turnMatch && request.method === 'POST') {
    const threadId = decodeRuntimeId(turnMatch[1], 'Thread id');
    const input = await readBody<RuntimeTurnInputBody>(request);
    const attachments: SendTurnInput['attachments'] = Array.isArray(input.attachments)
      ? input.attachments.filter(isRuntimeMessageAttachment)
      : [];
    assertSupportedCollaborationMode(input.collaborationMode ?? input.collaboration_mode);
    assertPlanDecisionRemoved(input.planDecision ?? input.plan_decision);
    const modelSelection = await resolveRuntimeModelSelectionInput(
      runtime.configStore,
      input.modelSelection ?? input.model_selection,
    );
    sendJson(response, 202, await runtime.agentLoop.startTurn(threadId, {
      attachments,
      ...responseFormatInput(input.acceptedResponseFormats),
      clientId: stringInput(input.clientId),
      editorContext: readEditorContext(input.editorContext),
      input: typeof input.input === 'string' ? input.input : '',
      modelSelection: modelSelection?.reference,
      skillIds: runtimeStringList(input.skillIds),
      skillReferences: runtimeSkillReferenceList(input.skillReferences),
      thinking: typeof input.thinking === 'boolean' ? input.thinking : undefined,
      thinkingEffort: stringInput(input.thinking_effort ?? input.thinkingEffort),
    } satisfies SendTurnInput));
    return true;
  }

  const suggestionMatch = url.pathname.match(/^\/v1\/threads\/([^/]+)\/turns\/([^/]+)\/prompt-suggestion$/u);
  if (suggestionMatch && request.method === 'GET') {
    const threadId = decodeRuntimeId(suggestionMatch[1], 'Thread id');
    const turnId = decodeRuntimeId(suggestionMatch[2], 'Turn id');
    const suggestion = await runtime.agentLoop.getPromptSuggestion(threadId, turnId);
    runtime.modelLatencyLog.record({ threadId, turnId, phase: suggestion ? 'prompt_suggestion.returned' : 'prompt_suggestion.empty' });
    sendJson(response, 200, suggestion);
    return true;
  }

  const steerTurnMatch = url.pathname.match(
    /^\/v1\/threads\/([^/]+)\/turns\/([^/]+)\/steer$/u,
  );
  if (steerTurnMatch && request.method === 'POST') {
    const threadId = decodeRuntimeId(steerTurnMatch[1], 'Thread id');
    const turnId = decodeRuntimeId(steerTurnMatch[2], 'Turn id');
    const input = await readBody<RuntimeTurnInputBody>(request);
    const attachments: SteerTurnInput['attachments'] = Array.isArray(input.attachments)
      ? input.attachments.filter(isRuntimeMessageAttachment)
      : [];
    sendJson(response, 202, await runtime.agentLoop.steerTurn(threadId, {
      attachments,
      clientId: stringInput(input.clientId),
      expectedTurnId: stringInput(input.expectedTurnId) ?? turnId,
      input: typeof input.input === 'string' ? input.input : '',
      skillIds: runtimeStringList(input.skillIds),
      skillReferences: runtimeSkillReferenceList(input.skillReferences),
      thinking: typeof input.thinking === 'boolean' ? input.thinking : undefined,
      thinkingEffort: stringInput(input.thinking_effort ?? input.thinkingEffort),
    }));
    return true;
  }

  const queuedTurnInputCollectionMatch = url.pathname.match(
    /^\/v1\/threads\/([^/]+)\/queued-turn-inputs$/u,
  );
  if (queuedTurnInputCollectionMatch && request.method === 'POST') {
    const threadId = decodeRuntimeId(
      queuedTurnInputCollectionMatch[1],
      'Thread id',
    );
    const input = await readBody<RuntimeTurnInputBody & { kind?: unknown }>(request);
    const attachments: QueueTurnInput['attachments'] = Array.isArray(input.attachments)
      ? input.attachments.filter(isRuntimeMessageAttachment)
      : [];
    const modelSelection = await resolveRuntimeModelSelectionInput(
      runtime.configStore,
      input.modelSelection ?? input.model_selection,
    );
    sendJson(response, 202, await runtime.agentLoop.queueTurnInput(threadId, {
      attachments,
      ...responseFormatInput(input.acceptedResponseFormats),
      clientId: stringInput(input.clientId),
      editorContext: readEditorContext(input.editorContext),
      input: typeof input.input === 'string' ? input.input : '',
      kind: queuedTurnInputKind(input.kind),
      modelSelection: modelSelection?.reference,
      skillIds: runtimeStringList(input.skillIds),
      skillReferences: runtimeSkillReferenceList(input.skillReferences),
      thinking: typeof input.thinking === 'boolean' ? input.thinking : undefined,
      thinkingEffort: stringInput(input.thinking_effort ?? input.thinkingEffort),
    }));
    return true;
  }

  const queuedTurnInputReorderMatch = url.pathname.match(
    /^\/v1\/threads\/([^/]+)\/queued-turn-inputs\/reorder$/u,
  );
  if (queuedTurnInputReorderMatch && request.method === 'POST') {
    const threadId = decodeRuntimeId(queuedTurnInputReorderMatch[1], 'Thread id');
    const input = await readBody<{ inputIds?: unknown }>(request);
    if (!Array.isArray(input.inputIds) || input.inputIds.some((id) => typeof id !== 'string' || !id)) {
      throw new RuntimeHttpError(400, 'inputIds must be an array of queued input IDs.');
    }
    sendJson(response, 200, await runtime.agentLoop.reorderQueuedTurnInputs(threadId, {
      inputIds: input.inputIds,
    }));
    return true;
  }

  const queuedTurnInputSendNowMatch = url.pathname.match(
    /^\/v1\/threads\/([^/]+)\/queued-turn-inputs\/([^/]+)\/send-now$/u,
  );
  if (queuedTurnInputSendNowMatch && request.method === 'POST') {
    const threadId = decodeRuntimeId(queuedTurnInputSendNowMatch[1], 'Thread id');
    const inputId = decodeRuntimeId(
      queuedTurnInputSendNowMatch[2],
      'Queued input id',
    );
    sendJson(
      response,
      202,
      await runtime.agentLoop.sendQueuedTurnInputNow(threadId, inputId),
    );
    return true;
  }

  const queuedTurnInputRetrieveMatch = url.pathname.match(
    /^\/v1\/threads\/([^/]+)\/queued-turn-inputs\/([^/]+)\/retrieve$/u,
  );
  if (queuedTurnInputRetrieveMatch && request.method === 'POST') {
    const threadId = decodeRuntimeId(queuedTurnInputRetrieveMatch[1], 'Thread id');
    const inputId = decodeRuntimeId(
      queuedTurnInputRetrieveMatch[2],
      'Queued input id',
    );
    sendJson(
      response,
      200,
      await runtime.agentLoop.retrieveQueuedTurnInput(threadId, inputId),
    );
    return true;
  }

  const queuedTurnInputMatch = url.pathname.match(
    /^\/v1\/threads\/([^/]+)\/queued-turn-inputs\/([^/]+)$/u,
  );
  if (queuedTurnInputMatch && request.method === 'DELETE') {
    const threadId = decodeRuntimeId(queuedTurnInputMatch[1], 'Thread id');
    const inputId = decodeRuntimeId(queuedTurnInputMatch[2], 'Queued input id');
    sendJson(
      response,
      200,
      await runtime.agentLoop.deleteQueuedTurnInput(threadId, inputId),
    );
    return true;
  }

  const cancelTurnMatch = url.pathname.match(
    /^\/v1\/threads\/([^/]+)\/turns\/([^/]+)\/cancel$/u,
  );
  if (cancelTurnMatch && request.method === 'POST') {
    const cancelled = await cancelRuntimeTurn(
      runtime,
      decodeRuntimeId(cancelTurnMatch[1], 'Thread id'),
      decodeRuntimeId(cancelTurnMatch[2], 'Turn id'),
    );
    sendJson(response, 200, { ok: true, cancelled });
    return true;
  }

  const eventsMatch = url.pathname.match(/^\/v1\/threads\/([^/]+)\/events$/u);
  if (eventsMatch && request.method === 'GET') {
    await handleSse({
      experimentalApi: runtimeEventStreamExperimentalApi(
        url.searchParams.get('experimentalApi')
          ?? url.searchParams.get('experimental_api'),
      ),
      format: runtimeEventStreamFormat(url.searchParams.get('format')),
      response,
      threadId: decodeRuntimeId(eventsMatch[1], 'Thread id'),
      sinceSeq: Number(url.searchParams.get('sinceSeq') ?? '0') || 0,
      runtime,
    });
    return true;
  }

  return false;
}

function assertSupportedCollaborationMode(value: unknown): void {
  const text = stringInput(value);
  if (!text || text === 'default') return;
  if (text === 'plan') {
    throw new RuntimeHttpError(400, 'Plan mode is no longer supported.', 'plan_mode_removed');
  }
  throw new RuntimeHttpError(400, 'collaborationMode must be default.', 'invalid_collaboration_mode');
}

function assertPlanDecisionRemoved(value: unknown): void {
  if (value === undefined || value === null || value === '') return;
  throw new RuntimeHttpError(400, 'Plan decisions are no longer supported.', 'plan_mode_removed');
}

function queuedTurnInputKind(value: unknown): QueueTurnInput['kind'] {
  const kind = stringInput(value);
  // 旧数据的 plan -> message 转换只能发生在持久化投影中；新 API 输入必须明确失败。
  if (kind === 'plan') {
    throw new RuntimeHttpError(400, 'Plan mode is no longer supported.', 'plan_mode_removed');
  }
  return normalizeRuntimeQueuedTurnInputKind(kind);
}

function readEditorContext(value: unknown): SendTurnInput['editorContext'] {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || !('reference' in value) || typeof value.reference !== 'string') {
    throw new RuntimeHttpError(400, 'Invalid editor context.');
  }
  const reference = value.reference.trim();
  try { readChatDesignReference(reference); }
  catch { throw new RuntimeHttpError(400, 'Invalid editor reference.'); }
  if (!('variantCount' in value)) return { reference };
  const { variantCount } = value;
  if (typeof variantCount !== 'number' || !Number.isSafeInteger(variantCount) || variantCount < 1) {
    throw new RuntimeHttpError(400, 'Invalid editor variant count.');
  }
  return { reference, variantCount };
}

function runtimeStringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}
