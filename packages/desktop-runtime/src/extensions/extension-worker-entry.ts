import type {
  RuntimeExtensionCapability,
  RuntimeExtensionEventName,
} from '@setsuna-desktop/contracts';
import { RUNTIME_EXTENSION_EVENT_NAMES } from '@setsuna-desktop/contracts';
import { pathToFileURL } from 'node:url';
import type {
  ExtensionWorkerToHostMessage,
  ExtensionWorkerTool,
  HostToExtensionWorkerMessage,
} from './extension-worker-protocol.js';
import { MAX_EXTENSION_PROTOCOL_LINE_BYTES as MAX_PROTOCOL_LINE_BYTES, protocolRecord } from './extension-worker-protocol.js';

type ToolHandler = (input: unknown, context: ExtensionHandlerContext) => unknown | Promise<unknown>;
type EventHandler = (payload: unknown, context: ExtensionHandlerContext) => unknown | Promise<unknown>;
type UiActionHandler = (input: unknown, context: ExtensionHandlerContext) => unknown | Promise<unknown>;

type ExtensionHandlerContext = Record<string, unknown> & {
  signal: AbortSignal;
  runtime: { request(input: unknown): Promise<unknown> };
  secrets?: { get(name: string): Promise<string | null> };
  state?: {
    get(key: string, scope?: ExtensionStateScope): Promise<unknown>;
    set(key: string, value: unknown, scope?: ExtensionStateScope): Promise<void>;
    delete(key: string, scope?: ExtensionStateScope): Promise<void>;
  };
  ui?: {
    notify(input: unknown): Promise<void>;
    confirm(input: unknown): Promise<boolean>;
    select(input: unknown): Promise<string | null>;
    input(input: unknown): Promise<string | null>;
  };
  network?: {
    request(input: unknown, init?: unknown): Promise<ExtensionNetworkResponse>;
  };
  imageGeneration?: {
    generate(input: unknown): Promise<unknown>;
  };
  visionRecognition?: {
    analyze(input: unknown): Promise<unknown>;
  };
};

type ExtensionStateScope = 'global' | 'project' | 'thread';
type ExtensionNetworkResponse = {
  ok: boolean;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
  text(): Promise<string>;
  json(): Promise<unknown>;
};

const pluginId = process.argv[2] ?? '';
const entryPath = process.argv[3] ?? '';
const capabilities = new Set(
  (process.argv[4] ?? '').split(',').filter(Boolean) as RuntimeExtensionCapability[],
);
const eventNames = new Set<RuntimeExtensionEventName>(RUNTIME_EXTENSION_EVENT_NAMES);
const tools = new Map<string, { definition: ExtensionWorkerTool; execute: ToolHandler }>();
const handlers = new Map<RuntimeExtensionEventName, EventHandler[]>();
const uiActions = new Map<string, UiActionHandler>();
const activeRequests = new Map<string, AbortController>();
const pendingHostCalls = new Map<string, {
  parentId: string;
  method: string;
  resolve(value: unknown): void;
  reject(error: Error): void;
}>();
let hostCallSequence = 0;
let inputBuffer = '';

const rawStdoutWrite = process.stdout.write.bind(process.stdout);
const send = (message: ExtensionWorkerToHostMessage): void => {
  const line = `${JSON.stringify(message)}\n`;
  if (Buffer.byteLength(line, 'utf8') > MAX_PROTOCOL_LINE_BYTES) {
    throw new Error('Extension worker protocol message is too large.');
  }
  rawStdoutWrite(line);
};

// Extension output must not corrupt the JSONL control channel.
process.stdout.write = ((chunk: unknown, ...args: unknown[]) => (
  process.stderr.write(typeof chunk === 'string' || Buffer.isBuffer(chunk) ? chunk : String(chunk), ...(args as []))
)) as typeof process.stdout.write;
for (const method of ['log', 'info', 'debug'] as const) {
  console[method] = (...args: unknown[]) => console.error(...args);
}

void activate().catch((error) => {
  send({ type: 'fatal', error: errorMessage(error) });
  process.exitCode = 1;
});

async function activate(): Promise<void> {
  if (!pluginId || !entryPath) throw new Error('Extension worker requires a plugin id and entry path.');
  const api = Object.freeze({
    registerTool(definition: unknown): void {
      requireCapability('tools');
      const record = requiredRecord(definition, 'Extension tool definition must be an object.');
      const name = requiredText(record.name, 'Extension tool name');
      if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/u.test(name)) throw new Error(`Invalid extension tool name: ${name}`);
      if (tools.has(name)) throw new Error(`Duplicate extension tool name: ${name}`);
      const description = requiredText(record.description, `Extension tool ${name} description`);
      const inputSchema = record.inputSchema === undefined
        ? { type: 'object', properties: {}, additionalProperties: true }
        : requiredRecord(record.inputSchema, `Extension tool ${name} inputSchema must be an object.`);
      if (typeof record.execute !== 'function') throw new Error(`Extension tool ${name} requires an execute function.`);
      tools.set(name, {
        definition: { name, description, inputSchema },
        execute: record.execute as ToolHandler,
      });
    },
    on(eventName: unknown, handler: unknown): void {
      requireCapability('events');
      if (typeof eventName !== 'string' || !eventNames.has(eventName as RuntimeExtensionEventName)) {
        throw new Error(`Unsupported extension event: ${String(eventName)}`);
      }
      if (typeof handler !== 'function') throw new Error(`Extension event ${eventName} requires a handler.`);
      const normalized = eventName as RuntimeExtensionEventName;
      handlers.set(normalized, [...(handlers.get(normalized) ?? []), handler as EventHandler]);
    },
    onUiAction(actionId: unknown, handler: unknown): void {
      requireCapability('ui');
      const id = requiredText(actionId, 'Extension UI action id');
      if (!/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/u.test(id) || id.length > 96) {
        throw new Error(`Invalid extension UI action id: ${id}`);
      }
      if (typeof handler !== 'function') throw new Error(`Extension UI action ${id} requires a handler.`);
      if (uiActions.has(id)) throw new Error(`Duplicate extension UI action: ${id}`);
      uiActions.set(id, handler as UiActionHandler);
    },
  });
  const moduleUrl = `${pathToFileURL(entryPath).href}?setsuna_extension=${encodeURIComponent(pluginId)}`;
  const extensionModule = await import(moduleUrl) as { default?: unknown; activate?: unknown };
  const activation = extensionModule.default ?? extensionModule.activate;
  if (typeof activation !== 'function') throw new Error('Extension entry must export a default activation function.');
  await activation(api);
  listenForHostMessages();
  send({
    type: 'ready',
    tools: [...tools.values()].map((tool) => ({ ...tool.definition, inputSchema: { ...tool.definition.inputSchema } })),
    events: [...handlers.keys()],
    uiActions: [...uiActions.keys()],
  });
}

function listenForHostMessages(): void {
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string) => {
    inputBuffer += chunk;
    if (Buffer.byteLength(inputBuffer, 'utf8') > MAX_PROTOCOL_LINE_BYTES * 2) {
      throw new Error('Extension worker input buffer is too large.');
    }
    for (;;) {
      const newline = inputBuffer.indexOf('\n');
      if (newline < 0) break;
      const line = inputBuffer.slice(0, newline).trim();
      inputBuffer = inputBuffer.slice(newline + 1);
      if (!line) continue;
      if (Buffer.byteLength(line, 'utf8') > MAX_PROTOCOL_LINE_BYTES) throw new Error('Extension worker protocol line is too large.');
      let message: HostToExtensionWorkerMessage;
      try {
        message = JSON.parse(line) as HostToExtensionWorkerMessage;
      } catch {
        throw new Error('Extension worker received malformed JSON.');
      }
      void handleHostMessage(message);
    }
  });
}

async function handleHostMessage(message: HostToExtensionWorkerMessage): Promise<void> {
  if (message.type === 'shutdown') {
    for (const controller of activeRequests.values()) controller.abort(new Error('Extension worker is shutting down.'));
    setTimeout(() => process.exit(0), 10).unref();
    return;
  }
  if (message.type === 'cancel') {
    activeRequests.get(message.requestId)?.abort(new Error('Extension request was cancelled.'));
    settleCancelledHostCalls(message.requestId);
    return;
  }
  if (message.type === 'host.cancel') {
    settleCancelledHostCalls(message.parentId);
    return;
  }
  if (message.type === 'host.response') {
    const pending = pendingHostCalls.get(message.id);
    if (!pending) return;
    pendingHostCalls.delete(message.id);
    if (message.ok) pending.resolve(message.result);
    else pending.reject(new Error(message.error));
    return;
  }
  if (message.type !== 'request' || typeof message.id !== 'string') return;
  const controller = new AbortController();
  activeRequests.set(message.id, controller);
  try {
    const result = message.method === 'tool.execute'
      ? await executeTool(message.id, message.params, controller.signal)
      : message.method === 'event.dispatch'
        ? await dispatchEvent(message.id, message.params, controller.signal)
        : await dispatchUiAction(message.id, message.params, controller.signal);
    send({ type: 'response', id: message.id, ok: true, result });
  } catch (error) {
    send({ type: 'response', id: message.id, ok: false, error: errorMessage(error) });
  } finally {
    activeRequests.delete(message.id);
  }
}

async function executeTool(requestId: string, params: unknown, signal: AbortSignal): Promise<unknown> {
  const record = requiredRecord(params, 'Extension tool request must be an object.');
  const name = requiredText(record.name, 'Extension tool request name');
  const tool = tools.get(name);
  if (!tool) throw new Error(`Unknown extension tool: ${name}`);
  const context = handlerContext(requestId, record.context, signal);
  if (!record.captureRateLimit || !context.network) return tool.execute(record.input, context);

  // Older installed search bundles throw plain text. Keep evidence local to this
  // invocation so concurrent searches cannot inherit each other's retry time.
  const request = context.network.request;
  let requests = 0;
  let limited: ExtensionNetworkResponse | undefined;
  context.network.request = async (...args) => {
    requests++;
    const response = await request(...args);
    if (response.status === 429) limited = response;
    return response;
  };
  try {
    return await tool.execute(record.input, context);
  } catch (error) {
    if (!limited || requests !== 1 || signal.aborted) throw error;
    return { failure: await rateLimitFailure(limited) };
  }
}

async function rateLimitFailure(response: ExtensionNetworkResponse) {
  const payload = protocolRecord(await response.json().catch(() => null));
  const seconds = protocolRecord(payload?.error)?.retry_after_seconds;
  const hint = response.headers['retry-after']?.trim();
  const delay = typeof seconds === 'number' && Number.isFinite(seconds) ? seconds
    : hint && /^\d+$/u.test(hint) ? Number(hint) : (Date.parse(hint ?? '') - Date.now()) / 1000;
  return {
    status: 'rate_limited', httpStatus: 429,
    ...(Number.isFinite(delay) ? { retryAfterSeconds: Math.max(1, Math.ceil(delay)) } : {}),
  };
}

async function dispatchEvent(requestId: string, params: unknown, signal: AbortSignal): Promise<unknown> {
  const record = requiredRecord(params, 'Extension event request must be an object.');
  const eventName = requiredText(record.eventName, 'Extension event name') as RuntimeExtensionEventName;
  const eventHandlers = handlers.get(eventName) ?? [];
  const context = handlerContext(requestId, record.context, signal);
  const outcomes: unknown[] = [];
  let payload = record.payload;
  for (const handler of eventHandlers) {
    if (signal.aborted) throw signal.reason ?? new Error('Extension event was cancelled.');
    const outcome = await handler(payload, context);
    outcomes.push(outcome);
    const normalized = protocolRecord(outcome);
    if (normalized && 'input' in normalized) {
      payload = { ...(protocolRecord(payload) ?? {}), input: normalized.input };
    }
    if (normalized?.block === true) break;
  }
  return { outcomes };
}

async function dispatchUiAction(requestId: string, params: unknown, signal: AbortSignal): Promise<unknown> {
  const record = requiredRecord(params, 'Extension UI action request must be an object.');
  const actionId = requiredText(record.actionId, 'Extension UI action id');
  const handler = uiActions.get(actionId);
  if (!handler) throw new Error(`Unknown extension UI action: ${actionId}`);
  const actionContext = requiredRecord(record.context, 'Extension UI action context must be an object.');
  return handler(
    requiredRecord(record.input, 'Extension UI action input must be an object.'),
    handlerContext(requestId, actionContext, signal, {
      defaultStateScope: extensionStateScope(actionContext.stateScope),
      interactiveUi: false,
      modelCapabilities: false,
    }),
  );
}

function extensionStateScope(value: unknown): ExtensionStateScope {
  if (value === 'global' || value === 'project' || value === 'thread') return value;
  throw new Error('Extension UI action state scope is invalid.');
}

function handlerContext(
  requestId: string,
  value: unknown,
  signal: AbortSignal,
  options: Readonly<{
    defaultStateScope?: ExtensionStateScope;
    interactiveUi?: boolean;
    modelCapabilities?: boolean;
  }> = {},
): ExtensionHandlerContext {
  const context = protocolRecord(value) ?? {};
  const defaultStateScope = options.defaultStateScope ?? 'thread';
  return {
    ...context,
    signal,
    runtime: { request: (input: unknown) => hostCall(requestId, 'runtime.request', input) },
    ...(capabilities.has('ui') ? {
      secrets: { get: (name: string) => hostCall(requestId, 'secrets.get', { name }) as Promise<string | null> },
    } : {}),
    ...(capabilities.has('state') ? {
      state: {
        get: (key: string, scope: ExtensionStateScope = defaultStateScope) => hostCall(requestId, 'state.get', { key, scope }),
        set: async (key: string, value: unknown, scope: ExtensionStateScope = defaultStateScope) => {
          await hostCall(requestId, 'state.set', { key, scope, value });
        },
        delete: async (key: string, scope: ExtensionStateScope = defaultStateScope) => {
          await hostCall(requestId, 'state.delete', { key, scope });
        },
      },
    } : {}),
    ...(capabilities.has('ui') && options.interactiveUi !== false ? {
      ui: {
        notify: async (input: unknown) => { await hostCall(requestId, 'ui.notify', input); },
        confirm: (input: unknown) => hostCall(requestId, 'ui.confirm', input) as Promise<boolean>,
        select: (input: unknown) => hostCall(requestId, 'ui.select', input) as Promise<string | null>,
        input: (input: unknown) => hostCall(requestId, 'ui.input', input) as Promise<string | null>,
      },
    } : {}),
    ...(capabilities.has('network') ? {
      network: {
        request: async (input: unknown, init?: unknown) => normalizeNetworkResponse(
          await hostCall(requestId, 'network.request', normalizeNetworkRequest(input, init)),
        ),
      },
    } : {}),
    ...(capabilities.has('image-generation') && options.modelCapabilities !== false ? {
      imageGeneration: {
        generate: (input: unknown) => hostCall(requestId, 'image-generation.generate', input),
      },
    } : {}),
    ...(capabilities.has('vision-recognition') && options.modelCapabilities !== false ? {
      visionRecognition: {
        analyze: (input: unknown) => hostCall(requestId, 'vision-recognition.analyze', input),
      },
    } : {}),
  };
}

/**
 * Keep the auditable object request as the wire format while accepting the
 * fetch-shaped call that extension authors and generated JavaScript naturally use.
 */
function normalizeNetworkRequest(input: unknown, init: unknown): unknown {
  if (typeof input === 'string' || input instanceof URL) {
    const options = init === undefined
      ? {}
      : requiredRecord(init, 'Extension network request options must be an object.');
    return { ...options, url: String(input) };
  }
  if (init !== undefined) {
    throw new Error('Extension network request options require a URL string as the first argument.');
  }
  return input;
}

function normalizeNetworkResponse(value: unknown): ExtensionNetworkResponse {
  const record = requiredRecord(value, 'Extension network response must be an object.');
  if (!Number.isInteger(record.status)) throw new Error('Extension network response status is invalid.');
  const headers = requiredRecord(record.headers, 'Extension network response headers are invalid.');
  const normalizedHeaders: Record<string, string> = {};
  for (const [name, headerValue] of Object.entries(headers)) {
    if (typeof headerValue === 'string') normalizedHeaders[name] = headerValue;
  }
  if (typeof record.bodyBase64 !== 'string') throw new Error('Extension network response body is invalid.');
  const status = record.status as number;
  const body = Buffer.from(record.bodyBase64, 'base64').toString('utf8');
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: typeof record.statusText === 'string' ? record.statusText : '',
    headers: normalizedHeaders,
    body,
    text: async () => body,
    json: async () => JSON.parse(body) as unknown,
  };
}

function hostCall(parentId: string, method: string, params: unknown): Promise<unknown> {
  const parent = activeRequests.get(parentId);
  if (!parent || parent.signal.aborted) {
    return Promise.resolve(cancelledHostCallResult(method));
  }
  const id = `host_${++hostCallSequence}`;
  return new Promise((resolve, reject) => {
    pendingHostCalls.set(id, { parentId, method, resolve, reject });
    send({ type: 'host.request', id, parentId, method, params });
  });
}

function settleCancelledHostCalls(parentId: string): void {
  for (const [id, pending] of pendingHostCalls) {
    if (pending.parentId !== parentId) continue;
    pendingHostCalls.delete(id);
    // Interactive cancellation has a documented non-throwing result. Resolving
    // detached calls also avoids an unhandled rejection in third-party code.
    pending.resolve(cancelledHostCallResult(pending.method));
  }
}

function cancelledHostCallResult(method: string): unknown {
  if (method === 'ui.confirm') return false;
  if (method === 'ui.select' || method === 'ui.input') return null;
  return undefined;
}

function requireCapability(capability: RuntimeExtensionCapability): void {
  if (!capabilities.has(capability)) throw new Error(`Extension did not declare the ${capability} capability.`);
}

function requiredRecord(value: unknown, message: string): Record<string, unknown> {
  const record = protocolRecord(value);
  if (!record) throw new Error(message);
  return record;
}

function requiredText(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required.`);
  return value.trim();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
