import type { ChatDesignTools } from './chat-design.js';
import type { DesignCommandKey } from './design-command-key.js';
import type { RuntimeEditorSelection, RuntimeMessage, RuntimeToolDefinition } from '@setsuna-desktop/contracts';
import { defineCapability } from '@setsuna-desktop/feature-core/capability';
import { defineRuntimeCodec } from '@setsuna-desktop/feature-core/codec';
import { defineFeatureOperation } from '@setsuna-desktop/feature-core/operation';
import type { DesignConversationOwner, DesignConversation } from './design-conversations.js';
import { designDocumentCodec, parseDesignEdit, type DesignEdit, type DesignDocument } from './document.js';
import { parseDesignId } from './design-resource-id.js';
import { readDesignDocument, type DesignDocumentRef, type DesignTurnSummary } from './operations.js';

export { designLayoutChecks } from './inspection/layout-checks.js';
// A task reply is JSON. Leave room for Base64 and metadata under the 32 MiB HTTP limit.
export const maxTaskDeckBytes = 22 * 1024 * 1024;
export const maxDesignTaskResultChars = 200_000;
export const maxDesignTaskEdits = 20_000;
export const designToolNames = ['design_measure_text', 'design_diff', 'design_inspect', 'design_edit', 'design_preview', 'design_resources', 'design_export', 'design_prototype', 'design_view', 'design_asset'] as const;
export type DesignToolName = typeof designToolNames[number];
export const designActions = ['batch', 'update', 'bindTokens', 'insert', 'alternatives', 'layout', 'removeLayout', 'align', 'group', 'frame', 'ungroup', 'duplicate',
  'delete', 'paste', 'replace', 'front', 'back', 'component', 'detach', 'mask', 'removeMask', 'union', 'subtract', 'variant', 'override', 'createVariant', 'insertInstance', 'insertSvg', 'replaceSvg', 'freehand', 'convertScript', 'reparent', 'reorder',
  'setStyle', 'setVariableCollection', 'moveVariable', 'linkLibrary', 'unlinkLibrary', 'addNote'] as const;

const standaloneActions = new Set(['batch', 'alternatives', 'paste', 'replace', 'linkLibrary', 'unlinkLibrary', 'addNote', 'convertScript']);
export function isBatchableDesignAction(action: unknown): action is typeof designActions[number] {
  return typeof action === 'string' && !standaloneActions.has(action) && designActions.some(name => name === action);
}

export function stagesDesignTrial(args: Record<string, unknown>) {
  return args.dryRun === true && !args.retarget && (args.action === 'batch' || isBatchableDesignAction(args.action));
}

export type DesignTaskStart = { sessionId: string; canvasRequestId?: string; clientId?: string; ref: DesignDocumentRef; documentId: string; pageId?: string; selection: string[]; threadId: string };
export type DesignAgent = Readonly<{ threadId: string; turnId: string; name: string; colorIndex: number }>;
export type DesignLayerRefs = Record<string, string>;

export function parseDesignRef(name: unknown) {
  if (typeof name !== 'string' || !/^[\p{L}\p{N}_][\p{L}\p{N}_.-]{0,63}$/u.test(name)
    || Object.hasOwn(Object.prototype, name) || name === 'prototype') throw new Error('Invalid layer ref. Use a short name without a leading $.');
  return name;
}

export function designLayerRefs(entries: Iterable<readonly [string, unknown]>, nodes?: DesignDocument['nodes']) {
  const refs: DesignLayerRefs = Object.create(null);
  let size = 0;
  for (const [name, id] of entries) {
    if (++size > 1024) throw new Error('Declare refs only for layers you need to reference (max 1024).');
    const key = parseDesignRef(name);
    if (Object.hasOwn(refs, key)) throw new Error('Duplicate layer ref: ' + key);
    refs[key] = parseDesignId(id);
  }
  // A later operation may have removed a whole subtree, including descendants with refs.
  if (nodes) for (const [key, id] of Object.entries(refs)) {
    if (!Object.hasOwn(nodes, id)) delete refs[key];
  }
  return Object.keys(refs).length ? refs : undefined;
}

type DesignTaskPlan = { refs?: DesignLayerRefs; revision: string; edits: DesignEdit[]; operationSizes?: number[]; ids?: string[] };
export type DesignTrialReplay = DesignTaskPlan & { operationSizes: number[]; ids: string[] };
export type DesignTaskResult = { content: string; pptx?: string; image?: string; failed?: boolean; plan?: DesignTaskPlan };
export type DesignTaskStep = { kind: 'tool'; id: string; agent?: DesignAgent; name: DesignToolName; args: Record<string, unknown>; activeTrialId?: string; restore?: DesignTrialReplay; baseline?: DesignDocument; libraryId?: string; networkAccess?: boolean; canEditSharedResources?: boolean; selection?: string[] }
  | { kind: 'trialReady'; id: string; trialId: string; agent?: DesignAgent }
  | { kind: 'applied'; id: string; revision: string; agent?: DesignAgent }
  | { kind: 'agentJoined'; id: string; agent: DesignAgent }
  | { kind: 'agentDone'; id: string; agent: DesignAgent }
  | { kind: 'ready'; id: string }
  | { kind: 'heartbeat'; id: string }
  | { kind: 'done' };
export type DesignTaskReply = { sessionId: string; id: string } & (
  | { kind: 'heartbeat' }
  | { kind?: never; result: DesignTaskResult }
);
export type DesignInputBinding = { sessionId: string; clientId: string; selection: string[] };
export type DesignToolPolicy = { networkAccess: boolean; readOnly?: boolean; inputClientId?: string };
export type DesignTaskClient = {
  watchCommand(input: DesignCommandKey, signal: AbortSignal): Promise<null>;
  bindInput(input: DesignInputBinding, signal: AbortSignal): Promise<null>;
  start(input: DesignTaskStart, signal: AbortSignal): Promise<DesignTaskStep>;
  reply(input: DesignTaskReply, signal: AbortSignal): Promise<DesignTaskStep>;
  stop(sessionId: string): Promise<null>;
};

export function designTaskRecord(value: unknown): Record<string, unknown> {
  if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error('Expected design task arguments.');
  return value as Record<string, unknown>;
}

export function designEditTargetRoots(args: Record<string, unknown>) {
  if (args.retarget === undefined || args.retarget === false) return;
  if (args.retarget !== true || (args.action !== 'update' && args.action !== 'delete')) throw new Error('retarget is available for update and delete.');
  const ids = readDesignSelection(args.ids);
  if (!ids.length) throw new Error('retarget requires explicit layer IDs.');
  return new Set(ids);
}

/** An explicit root destination applies to this edit; it does not clear the task's selection scope. */
export function requestedDesignRootEdit(args: Record<string, unknown>): 'insert' | 'reparent' | undefined {
  if ((args.action === 'insert' || args.action === 'insertSvg' || args.action === 'alternatives') && Array.isArray(args.ids) && args.ids.length === 0) return 'insert';
  if (args.action === 'reparent' && designTaskRecord(args.fields ?? {}).parentId === null) return 'reparent';
}

function string(value: unknown, max: number): string {
  if (typeof value !== 'string' || value.length > max) throw new Error('Invalid design task text.');
  return value;
}
function token(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(value)) throw new Error('Invalid design task identifier.');
  return value;
}
function readAgent(input: unknown): DesignAgent {
  const { threadId, turnId, name, colorIndex } = designTaskRecord(input);
  if (typeof colorIndex !== 'number' || !Number.isSafeInteger(colorIndex) || colorIndex < 0) throw new Error('Invalid design agent color.');
  return { threadId: string(threadId, 256), turnId: string(turnId, 256), name: string(name, 256), colorIndex };
}
function readTaskPlan(plan: unknown): DesignTaskPlan {
  const { revision, edits, operationSizes, ids, refs } = designTaskRecord(plan);
  if (!Array.isArray(edits) || edits.length > maxDesignTaskEdits) throw new Error('Invalid design command batch.');
  if (operationSizes !== undefined && (!Array.isArray(operationSizes) || operationSizes.length > 64
    || operationSizes.some(n => !Number.isSafeInteger(n) || n < 0))) throw new Error('Invalid design operation sizes.');
  return { revision: string(revision, 256), edits: edits.map(parseDesignEdit), operationSizes, ids: ids === undefined ? undefined : readDesignSelection(ids),
    refs: refs === undefined ? undefined : designLayerRefs(Object.entries(designTaskRecord(refs))) };
}

export function readTrialReplay(input: unknown): DesignTrialReplay {
  const { revision, edits, operationSizes, ids, refs } = readTaskPlan(input);
  if (!operationSizes?.length || operationSizes.reduce((sum, size) => sum + size, 0) !== edits.length) {
    throw new Error('Invalid design checkpoint.');
  }
  return { revision, edits, operationSizes, refs, ids: ids ?? [] };
}

const step = defineRuntimeCodec<DesignTaskStep>((input) => {
  const value = designTaskRecord(input);
  if (value.kind === 'done') return { kind: 'done' };
  if (value.kind === 'agentJoined' || value.kind === 'agentDone') {
    return { kind: value.kind, id: token(value.id), agent: readAgent(value.agent) };
  }
  const identity = value.agent === undefined ? {} : { agent: readAgent(value.agent) };
  if (value.kind === 'trialReady') return { kind: 'trialReady', ...identity, id: token(value.id), trialId: token(value.trialId) };
  if (value.kind === 'applied') return { kind: 'applied', ...identity, id: token(value.id), revision: string(value.revision, 256) };
  if (value.kind === 'ready') return { kind: 'ready', id: token(value.id) };
  if (value.kind === 'heartbeat') return { kind: 'heartbeat', id: token(value.id) };
  const name = designToolNames.find((item) => item === value.name);
  if (value.kind !== 'tool' || !name) throw new Error('Unknown design tool.');
  return { kind: 'tool', ...identity, id: token(value.id), name, args: designTaskRecord(value.args), libraryId: value.libraryId === undefined ? undefined : string(value.libraryId, 256), networkAccess: value.networkAccess === true,
    restore: value.restore === undefined ? undefined : readTrialReplay(value.restore),
    activeTrialId: value.activeTrialId === undefined ? undefined : token(value.activeTrialId),
    canEditSharedResources: value.canEditSharedResources === true,
    baseline: value.baseline === undefined ? undefined : designDocumentCodec.parse(value.baseline),
    selection: value.selection === undefined ? undefined : readDesignSelection(value.selection) };
});
// Offsets are JavaScript string indices. Keep each JSON string within its encoded budget and never split a surrogate pair.
export function designSourcePage(source: string, start: number, limit: number, byteBudget: number) {
  if (!Number.isSafeInteger(start) || start < 0 || start >= source.length || /[\uDC00-\uDFFF]/u.test(source[start])) {
    throw new Error('Invalid source offset. Use the returned nextOffset.');
  }
  const encoder = new TextEncoder();
  let end = Math.min(source.length, start + limit);
  while (encoder.encode(JSON.stringify(source.slice(start, end))).length > byteBudget) {
    end = start + Math.floor((end - start) / 2);
  }
  if (end < source.length && /[\uD800-\uDBFF]/u.test(source[end - 1])) end--;
  return { content: source.slice(start, end), nextOffset: end < source.length ? end : undefined };
}

function resourceDefinition(kind: unknown, item: unknown) {
  if (kind === 'icons') return { kind: 'icon', icon: item };
  if (kind === 'components') return { kind: 'frame', instanceOf: designTaskRecord(item).id };
  if (kind === 'fonts') {
    if (typeof item === 'string') return { fontFamily: item };
    const { family, style } = designTaskRecord(item);
    return { fontFamily: family, fontStyle: style };
  }
  if (kind === 'images') return { kind: 'image', assetPath: item };
  throw new Error('Definitions are available for icons, components, fonts and images.');
}

function resourceKeys(item: unknown) {
  if (typeof item === 'string') return [item.toLowerCase()];
  const { id, name, family } = designTaskRecord(item);
  return [id, name, family].flatMap(value => typeof value === 'string' ? [value.toLowerCase()] : []);
}

export function designResourcePage(values: readonly unknown[], args: Record<string, unknown>) {
  const { queries, kind, offset = 0 } = args;
  if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid resource offset.');
  const batchable = kind === 'icons' || kind === 'fonts' || kind === 'components';
  if (queries !== undefined && (args.query !== undefined || !batchable || !Array.isArray(queries)
    || !queries.length || queries.length > 64 || queries.some(value => typeof value !== 'string' || !value.trim() || value.length > 256))) {
    throw new Error('Use 1–64 queries without query for icons, fonts or components.');
  }
  if (args.includeDefinitions === true && !batchable && kind !== 'images') throw new Error('No insertion definitions for this collection.');
  const limit = Array.isArray(queries) ? Math.floor(64 / queries.length) : 64;
  const page = (filtered: readonly unknown[]) => {
    const items = filtered.slice(offset, offset + limit);
    return { items, total: filtered.length,
      ...(args.includeDefinitions === true ? { definitions: items.map(item => resourceDefinition(kind, item)) } : {}),
      ...(queries && offset + limit < filtered.length ? { nextOffset: offset + limit } : {}) };
  };
  const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
  if (!queries && !query) return page(values);
  if (!batchable) return page(values.filter(item => JSON.stringify(item).toLowerCase().includes(query)));

  // Index one catalog per request. Exact queries never serialize the resource payloads.
  const catalog = values.map(item => ({ item, keys: resourceKeys(item),
    search: args.exact === true ? '' : (typeof item === 'string' ? item : JSON.stringify(item)).toLowerCase() }));
  function search(term: string) {
    const exact = [], partial = [];
    for (const entry of catalog) {
      if (entry.keys.includes(term)) exact.push(entry.item);
      else if (entry.search.includes(term)) partial.push(entry.item);
    }
    return page([...exact, ...partial]);
  }
  return Array.isArray(queries)
    ? { results: queries.map(query => ({ query, ...search(query.trim().toLowerCase()) })) }
    : search(query);
}

export function readDesignSelection(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 20_000) throw new Error('Invalid design selection.');
  return value.map((id) => string(id, 256));
}
const route = '/v1/features/design/tasks';
export const startDesignTask = defineFeatureOperation({
  id: 'design.task.start', method: 'POST', path: route, errors: {}, idempotency: 'non-idempotent',
  input: defineRuntimeCodec<DesignTaskStart>((input) => {
    const { ref, threadId, sessionId, canvasRequestId, clientId, documentId, pageId, selection } = designTaskRecord(input);
    return { sessionId: token(sessionId), canvasRequestId: canvasRequestId === undefined ? undefined : token(canvasRequestId), clientId: clientId === undefined ? undefined : string(clientId, 256), ref: readDesignDocument.input.parse(ref), documentId: string(documentId, 256),
      pageId: pageId === undefined ? undefined : parseDesignId(pageId), selection: readDesignSelection(selection), threadId: string(threadId, 256) };
  }), output: step,
});
export const replyDesignTask = defineFeatureOperation({
  id: 'design.task.reply', method: 'POST', path: route + '/reply', errors: {}, idempotency: 'non-idempotent',
  input: defineRuntimeCodec<DesignTaskReply>((input) => {
    const { sessionId, id, kind, result } = designTaskRecord(input);
    const key = { sessionId: token(sessionId), id: token(id) };
    if (kind === 'heartbeat') return { ...key, kind };
    const { content, image, pptx, failed, plan } = designTaskRecord(result);
    if (pptx !== undefined && (typeof pptx !== 'string' || pptx.length > Math.ceil(maxTaskDeckBytes / 3) * 4
      || pptx.length % 4 || !pptx.startsWith('UEsDB') || /[^A-Za-z0-9+/=]/u.test(pptx))) {
      throw new Error('Invalid PowerPoint export.');
    }
    if (image !== undefined && (typeof image !== 'string' || image.length > 8_000_000 || !image.startsWith('data:image/png;base64,'))) {
      throw new Error('Invalid design preview image.');
    }
    return { ...key, result: { content: string(content, maxDesignTaskResultChars), image, pptx, failed: failed === true,
      plan: plan === undefined ? undefined : readTaskPlan(plan) } };
  }), output: step,
});
export const watchDesignCommand = defineFeatureOperation({
  id: 'design.task.watch-command', method: 'POST', path: route + '/watch-command', errors: {}, idempotency: 'idempotent',
  input: defineRuntimeCodec<DesignCommandKey>((input) => {
    const { sessionId, id } = designTaskRecord(input);
    return { sessionId: token(sessionId), id: token(id) };
  }), output: defineRuntimeCodec<null>(() => null),
});
export const bindDesignInput = defineFeatureOperation({
  id: 'design.task.bind-input', method: 'POST', path: route + '/bind-input', errors: {}, idempotency: 'idempotent',
  input: defineRuntimeCodec<DesignInputBinding>((input) => {
    const { sessionId, clientId, selection } = designTaskRecord(input);
    return { sessionId: token(sessionId), clientId: string(clientId, 256), selection: readDesignSelection(selection) };
  }), output: defineRuntimeCodec<null>(() => null),
});
export const stopDesignTask = defineFeatureOperation({
  id: 'design.task.stop', method: 'POST', path: route + '/stop', errors: {}, idempotency: 'idempotent',
  input: defineRuntimeCodec((input) => ({ sessionId: token(designTaskRecord(input).sessionId) })),
  output: defineRuntimeCodec<null>((value) => { if (value !== null) throw new Error('Invalid stop result.'); return null; }),
});

export interface DesignTurnHost {
  list(owner: DesignConversationOwner): Promise<DesignConversation[]>;
  create(owner: DesignConversationOwner): Promise<DesignConversation>;
  resolveOwnedRoot(threadId: string, owner: DesignConversationOwner): Promise<string | undefined>;
  cancel(threadId: string, expectedTurnId?: string): Promise<void>;
}
export interface DesignToolService {
  definitions: RuntimeToolDefinition[];
  chatCanvasRole(threadId: string, turnId?: string): 'owner' | 'participant' | undefined;
  captureSelection(threadId: string, clientId: string, content: string): Promise<RuntimeEditorSelection | undefined>;
  restoreSelection(threadId: string, clientId: string, selection: RuntimeEditorSelection, refs: readonly DesignDocumentRef[]): Promise<void>;
  join(parentThreadId: string, agent: DesignAgent, parentTurnId?: string): void;
  leave(threadId: string, turnId: string): Promise<void>;
  scope(threadId: string, turnId?: string, inputClientId?: string): { kind: 'document' | 'selection'; root: string; path: string } | undefined;
  execute(threadId: string, name: DesignToolName, args: unknown, signal: AbortSignal, turnId?: string, policy?: DesignToolPolicy): Promise<{
    content: string; pptx?: Uint8Array; data?: { designSummary: DesignTurnSummary }; attachments?: RuntimeMessage['attachments']; containsExternalContext: true;
  }>;
}
export const designTurnHostCapability = defineCapability<DesignTurnHost>({
  id: 'design.turn-host', description: 'Run a design task in a dedicated agent conversation.',
});
export const designToolsCapability = defineCapability<{ editor: DesignToolService; chat: ChatDesignTools }>({
  id: 'design.tools', description: 'Tools scoped to a live design editor task.',
});
