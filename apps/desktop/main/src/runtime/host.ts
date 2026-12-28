import {
  diagnosticThreadId,
  type DiagnosticReporter,
  RUNTIME_LOCAL_ATTACHMENT_LINK_PATH,
  type DesktopImageDataResult,
  type DesktopRuntimeEventPayload,
  type RuntimeDataMigrationReadiness,
  type RuntimeAttachmentLinkInput,
  type RuntimeAttachmentUploadInput,
  type RuntimeEvent,
  type RuntimeEventResync,
  type RuntimePluginInstallResult,
  type RuntimeFeatureOperationResponse,
  type RuntimeRequestInput,
  type RuntimeStoredMessageAttachment,
} from '@setsuna-desktop/contracts';
import type { WebContents } from 'electron';
import { importDesignPackage, isDesignPackageTransferPath, prepareDesignPackage,
  type DesignPackageReceipt, type ImportDesignPackageInput, type PrepareDesignPackageInput } from '@setsuna-desktop/feature-design/contracts';
import { installLocalPlugin } from '@setsuna-desktop/feature-plugin-management/contracts';
import { KERNEL_FEATURE_OPERATION_ERRORS } from '@setsuna-desktop/feature-core/operation';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { RuntimeEventBatcher } from './runtime-event-batcher.js';
import { RuntimeSseParser, type SseFrame } from './runtime-sse-parser.js';
import { diagnosticErrorFields, reportDiagnostic } from '../diagnostics/report.js';
import { reportRequestFailure } from './runtime-request-diagnostics.js';
import { fetchRuntimeResponse } from './runtime-request.js';
import { readRuntimeProgressResponse } from './runtime-progress-response.js';
import { RuntimeProcess, type RuntimeProcessOptions } from './runtime-process.js';
import { abortableDelay } from './runtime-process-control.js';
import { trackRendererSubscription } from './renderer-subscription-lifecycle.js';
export { stopRuntimeChild, type RuntimeChildProcess } from './runtime-process-control.js';
export {
  resolveBuiltinPluginsDir, resolveBuiltinSkillsDir, resolvePackagedRuntimeEntry,
  resolveRuntimeNodeExecutable, resolveRuntimeSpawnCwd, runtimeProcessEnvironment,
} from './runtime-process-environment.js';

type RuntimeHostOptions = RuntimeProcessOptions & {
  runtimeRequestRetryDelayMs?: number;
  sseRetryBaseDelayMs?: number;
};

type Subscription = {
  abort: AbortController;
  batcher: RuntimeEventBatcher;
  disposeLifecycle: () => void;
};

const DEFAULT_SSE_RETRY_BASE_DELAY_MS = 250;
const MAX_SSE_RETRY_DELAY_MS = 5_000;

/**
 * 管理本地 runtime 子进程，并把它的 HTTP/SSE 能力收敛到 Electron bridge 后面。
 */
export class RuntimeHost {
  private readonly process: RuntimeProcess;
  private readonly subscriptions = new Map<string, Subscription>();
  private readonly rendererRequests = new Map<string, AbortController>();

  constructor(private readonly options: RuntimeHostOptions) {
    this.process = new RuntimeProcess(options);
  }

  start(): Promise<void> {
    return this.process.start();
  }

  /** Keep renderer subscriptions and their replay cursors while replacing the dev runtime. */
  restart(): Promise<void> {
    return this.process.restart();
  }

  async stop(): Promise<void> {
    for (const subscriptionId of this.subscriptions.keys()) this.unsubscribe(subscriptionId);
    await this.process.stop();
  }

  /**
   * 通过受限 path 代理一次 renderer 到 runtime 的请求。
   *
   * @param input renderer 传来的 method、path 和 body。
   */
  async request<T = unknown>(input: RuntimeRequestInput, senderId?: number): Promise<T> {
    const safePath = normalizeRuntimePath(input.path);
    if (input.method === 'POST' && /^\/v1\/threads\/[^/]+\/turns$/u.test(safePath)) {
      reportDiagnostic(this.options.onDiagnostic, 'runtime-turn-requested', {
        threadId: diagnosticThreadId(safePath.split('/')[3]), senderId: senderId ?? null,
      });
    }
    if (!input.requestId) return this.sendRequest(input, safePath, { senderId });
    const requestId = normalizeRendererRequestId(input.requestId);
    if (this.rendererRequests.has(requestId)) throw new Error('Runtime request ID is already active.');
    const controller = new AbortController();
    this.rendererRequests.set(requestId, controller);
    try {
      return await this.sendRequest(input, safePath, { signal: controller.signal, senderId });
    } finally {
      if (this.rendererRequests.get(requestId) === controller) this.rendererRequests.delete(requestId);
    }
  }

  cancelRequest(requestId: string): boolean {
    const controller = this.rendererRequests.get(normalizeRendererRequestId(requestId));
    if (!controller) return false;
    controller.abort(new Error('Renderer cancelled the runtime request.'));
    return true;
  }

  /** Main-only progress callbacks never cross the renderer's generic request bridge. */
  requestWithProgress(input: RuntimeRequestInput, options: { signal?: AbortSignal; onProgress: (value: unknown) => void }): Promise<unknown> {
    return this.sendRequest(input, normalizeRuntimePath(input.path), options);
  }

  /** Installs a native-picker-selected bundle through a main-only runtime route. */
  async installLocalPluginBundle(sourcePath: string): Promise<RuntimePluginInstallResult> {
    if (!path.isAbsolute(sourcePath)) throw new Error('Plugin bundle path must be absolute.');
    const input = installLocalPlugin.input.parse({ path: sourcePath });
    const result = await this.sendRequest<unknown>({
      path: installLocalPlugin.path,
      method: installLocalPlugin.method,
      body: input,
    }, installLocalPlugin.path);
    return installLocalPlugin.output.parse(result);
  }

  async prepareDesignPackage(input: PrepareDesignPackageInput, signal: AbortSignal): Promise<DesignPackageReceipt> {
    const { path, method } = prepareDesignPackage;
    const result = await this.sendRequest({ path, method, body: prepareDesignPackage.input.parse(input) }, path, { signal });
    return prepareDesignPackage.output.parse(result);
  }

  async importDesignPackage(input: ImportDesignPackageInput, signal: AbortSignal) {
    const { path, method } = importDesignPackage;
    const result = await this.sendRequest({ path, method, body: importDesignPackage.input.parse(input) }, path, { signal });
    return importDesignPackage.output.parse(result);
  }

  private async sendRequest<T>(
    input: RuntimeRequestInput,
    safePath: string,
    options: { signal?: AbortSignal; senderId?: number; onProgress?: (value: unknown) => void } = {},
  ): Promise<T> {
    const { signal, senderId, onProgress } = options;
    const started = performance.now();
    let status: number | undefined;
    const method = input.method ?? 'GET';
    const requestLabel = `${method} ${safePath}`;
    // Main keeps the runtime token and port private for both renderer-proxied and internal requests.
    try {
      const { response, text } = await fetchRuntimeResponse(
        this.process, safePath,
        {
          method,
          headers: {
            Authorization: `Bearer ${this.process.token}`,
            'Content-Type': 'application/json',
            ...(onProgress ? { Accept: 'application/x-ndjson' } : {}),
          },
          body: input.body === undefined ? undefined : JSON.stringify(input.body),
          signal,
        },
        {
          label: requestLabel,
          retryDelayMs: this.options.runtimeRequestRetryDelayMs,
          retryOnce: !onProgress && method === 'GET',
        },
        async (response) => ({ response, text: onProgress ? '' : await response.text() }),
      );
      status = response.status;
      if (onProgress) return await readRuntimeProgressResponse(response, onProgress) as T;
      if (input.responseMode === 'feature-operation') {
        const result = runtimeFeatureOperationResponse(response, text);
        if (!result.ok && !signal?.aborted) {
          reportRequestFailure(this.options.onDiagnostic, { method, path: safePath, started, status, senderId, error: result.error });
        }
        return result as T;
      }
      return runtimeJsonResponse<T>(response, requestLabel, text);
    } catch (error) {
      if (signal?.aborted && input.responseMode === 'feature-operation') {
        return runtimeFeatureOperationCancelledResponse() as T;
      }
      if (!signal?.aborted) reportRequestFailure(this.options.onDiagnostic, { method, path: safePath, started, status, senderId, error });
      throw error;
    }
  }

  prepareDataMigration(): Promise<RuntimeDataMigrationReadiness> {
    return this.request({
      path: '/v1/data-migration/prepare',
      method: 'POST',
    });
  }

  async cancelDataMigrationPreparation(): Promise<void> {
    await this.request({
      path: '/v1/data-migration/prepare',
      method: 'DELETE',
    });
  }

  /** Registers a renderer-selected local file without copying its bytes into runtime storage. */
  linkAttachment(input: RuntimeAttachmentLinkInput): Promise<RuntimeStoredMessageAttachment> {
    if (!path.isAbsolute(input.path)) throw new Error('Attachment path must be absolute.');
    return this.sendRequest<RuntimeStoredMessageAttachment>({
      path: RUNTIME_LOCAL_ATTACHMENT_LINK_PATH,
      method: 'POST',
      body: input,
    }, RUNTIME_LOCAL_ATTACHMENT_LINK_PATH);
  }

  /** Stores clipboard content without a local path (pasted images or text). */
  async uploadAttachment(input: RuntimeAttachmentUploadInput): Promise<RuntimeStoredMessageAttachment> {
    if (!(input.data instanceof Uint8Array)) throw new Error('Attachment bytes are invalid.');
    const params = new URLSearchParams({ name: input.name, type: input.type });
    const started = performance.now();
    let response: Response | undefined;
    try {
      response = await fetch(await this.process.requestUrl(`/v1/attachments?${params}`), {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.process.token}`, 'Content-Type': 'application/octet-stream' },
        body: Buffer.from(input.data),
      });
      return runtimeJsonResponse<RuntimeStoredMessageAttachment>(response, 'POST /v1/attachments', await response.text());
    } catch (error) {
      reportRequestFailure(this.options.onDiagnostic, { method: 'POST', path: '/v1/attachments', started, status: response?.status, error });
      throw error;
    }
  }

  /** Reads one thread-owned raster image without exposing the runtime token or its local path. */
  async readAttachmentImage(threadId: string, assetId: string): Promise<DesktopImageDataResult> {
    const encodedThreadId = encodeURIComponent(threadId.trim());
    const encodedAssetId = encodeURIComponent(assetId.trim());
    if (!encodedThreadId || !encodedAssetId) return { ok: false, error: 'Image attachment id is invalid.' };
    const requestPath = `/v1/threads/${encodedThreadId}/attachments/${encodedAssetId}/image`;
    const started = performance.now();
    const failed = (error: unknown, status?: number) => reportRequestFailure(this.options.onDiagnostic, {
      method: 'GET', path: requestPath, started, status, error,
    });
    return fetchRuntimeResponse(
      this.process, requestPath,
      { headers: { Authorization: `Bearer ${this.process.token}` } },
      {
        label: `GET ${requestPath}`,
        retryDelayMs: this.options.runtimeRequestRetryDelayMs,
        retryOnce: true,
      },
      async (response) => {
        const result = await readRuntimeImageResponse(response);
        if (!result.ok) failed(null, response.status);
        return result;
      },
    ).catch((error) => { failed(error); throw error; });
  }

  /**
   * 为指定线程建立 SSE 订阅，并把事件转发给 renderer。
   *
   * @param webContents 接收 runtime:event 的 renderer webContents。
   * @param input 线程 ID 和可选续订 seq。
   */
  subscribeEvents(webContents: WebContents, input: { threadId: string; sinceSeq?: number }): string {
    const subscriptionId = randomUUID();
    const abort = new AbortController();
    const batcher = new RuntimeEventBatcher((batch) => {
      const payload: DesktopRuntimeEventPayload = { batch, subscriptionId };
      sendRuntimeEventPayload(webContents, payload, this.options.onDiagnostic);
    });
    const disposeLifecycle = trackRendererSubscription(webContents, () => this.unsubscribe(subscriptionId));
    // 每个 renderer 文档独立拥有订阅；崩溃或重载后不能遗留旧连接。
    this.subscriptions.set(subscriptionId, { abort, batcher, disposeLifecycle });
    void this.readSse(subscriptionId, webContents, input, abort.signal);
    return subscriptionId;
  }

  /**
   * 取消指定 SSE 订阅。
   *
   * @param subscriptionId subscribeEvents 返回的订阅 ID。
   */
  unsubscribe(subscriptionId: string): void {
    const subscription = this.subscriptions.get(subscriptionId);
    subscription?.abort.abort();
    subscription?.batcher.cancel();
    subscription?.disposeLifecycle();
    this.subscriptions.delete(subscriptionId);
  }

  /**
   * 读取 runtime SSE 流并转成 renderer 事件。
   *
   * @param subscriptionId 当前订阅 ID。
   * @param webContents 接收事件的 renderer webContents。
   * @param input 线程 ID 和续订 seq。
   * @param signal 用于取消 SSE 读取的信号。
   */
  private async readSse(
    subscriptionId: string,
    webContents: WebContents,
    input: { threadId: string; sinceSeq?: number },
    signal: AbortSignal,
  ): Promise<void> {
    // Advance outside the connection promise: a killed process can deliver events
    // and then reset the socket without ever resolving readSseConnection().
    const cursor = { seq: input.sinceSeq };
    const baseRetryDelay = Math.max(1, this.options.sseRetryBaseDelayMs ?? DEFAULT_SSE_RETRY_BASE_DELAY_MS);
    let retryDelay = baseRetryDelay;
    try {
      while (!signal.aborted && !webContents.isDestroyed()) {
        let disconnectError: unknown = new Error('Runtime SSE disconnected.');
        try {
          await this.readSseConnection(subscriptionId, webContents, input.threadId, cursor, signal);
          retryDelay = baseRetryDelay;
        } catch (error) {
          disconnectError = error;
        }
        if (signal.aborted || webContents.isDestroyed()) break;
        this.subscriptions.get(subscriptionId)?.batcher.flush();
        const payload: DesktopRuntimeEventPayload = {
          subscriptionId,
          error: `${disconnectError instanceof Error ? disconnectError.message : String(disconnectError)} Reconnecting...`,
        };
        reportDiagnostic(this.options.onDiagnostic, 'runtime-sse-disconnected', {
          senderId: webContents.id, threadId: diagnosticThreadId(input.threadId), sinceSeq: cursor.seq ?? null,
          retryDelayMs: retryDelay, status: disconnectError instanceof RuntimeSseError ? disconnectError.status : null,
          ...diagnosticErrorFields(disconnectError),
        });
        sendRuntimeEventPayload(webContents, payload, this.options.onDiagnostic);
        await abortableDelay(retryDelay, signal);
        retryDelay = Math.min(retryDelay * 2, MAX_SSE_RETRY_DELAY_MS);
      }
    } finally {
      const subscription = this.subscriptions.get(subscriptionId);
      if (subscription?.abort.signal === signal) {
        subscription.batcher.cancel();
        subscription.disposeLifecycle();
        this.subscriptions.delete(subscriptionId);
      }
    }
  }

  private async readSseConnection(
    subscriptionId: string,
    webContents: WebContents,
    threadId: string,
    cursor: { seq: number | undefined },
    signal: AbortSignal,
  ): Promise<void> {
    const params = new URLSearchParams();
    if (typeof cursor.seq === 'number') params.set('sinceSeq', String(cursor.seq));
    const suffix = params.size ? `?${params}` : '';
    // SSE 连接由 main 持有，renderer 重载后可以续订，但不会拿到 runtime token。
    const response = await fetch(
      await this.process.requestUrl(`/v1/threads/${encodeURIComponent(threadId)}/events${suffix}`, signal),
      {
        headers: { Authorization: `Bearer ${this.process.token}` },
        signal,
      },
    );
    if (!response.ok || !response.body) throw new RuntimeSseError(response.status);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const parser = new RuntimeSseParser();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        for (const chunk of parser.push(decoder.decode(value, { stream: true }))) {
          const frame = parseSseFrame(chunk);
          if (frame?.resync) {
            if (frame.resync.thread.id !== threadId) continue;
            if (webContents.isDestroyed()) return;
            this.subscriptions.get(subscriptionId)?.batcher.resync(frame.resync);
            cursor.seq = frame.resync.thread.lastSeq;
            continue;
          }
          const event = frame?.event;
          if (event && (cursor.seq === undefined || event.seq > cursor.seq)) {
            if (webContents.isDestroyed()) return;
            this.subscriptions.get(subscriptionId)?.batcher.enqueue(event);
            cursor.seq = event.seq;
          }
        }
      }
    } finally {
      // A reconnect resumes from cursor.seq, so every accepted event must leave the
      // pending IPC batch before this connection can advance to a new one.
      this.subscriptions.get(subscriptionId)?.batcher.flush();
    }
  }
}

class RuntimeSseError extends Error {
  constructor(readonly status: number) { super(`Runtime SSE failed: ${status}`); }
}

function runtimeJsonResponse<T>(response: Response, requestLabel: string, text: string): T {
  const body = text ? JSON.parse(text) as { error?: string; code?: string } : null;
  if (!response.ok) {
    const reason = body?.error ?? `Runtime request failed: ${response.status}`;
    throw Object.assign(new Error(`${reason} (${requestLabel})`), { code: body?.code });
  }
  return body as T;
}

function runtimeFeatureOperationResponse(response: Response, text: string): RuntimeFeatureOperationResponse {
  const body = text ? JSON.parse(text) as unknown : null;
  if (response.ok) return Object.freeze({ ok: true, value: body });
  const record = body && typeof body === 'object' ? body as Record<string, unknown> : {};
  return Object.freeze({
    ok: false,
    status: response.status,
    error: Object.freeze({
      code: typeof record.code === 'string' ? record.code : 'INTERNAL',
      message: typeof record.error === 'string' ? record.error : 'Feature operation failed.',
      retryable: record.retryable === true,
      ...('details' in record ? { details: record.details } : {}),
    }),
  });
}

function runtimeFeatureOperationCancelledResponse(): RuntimeFeatureOperationResponse {
  return Object.freeze({
    ok: false,
    status: KERNEL_FEATURE_OPERATION_ERRORS.OPERATION_CANCELLED.status,
    error: Object.freeze({
      code: 'OPERATION_CANCELLED',
      message: 'Feature operation was cancelled.',
      retryable: false,
    }),
  });
}

function normalizeRendererRequestId(value: string): string {
  const requestId = value.trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/u.test(requestId)) throw new Error('Runtime request ID is invalid.');
  return requestId;
}

const runtimeImageMimeTypes = new Set(['image/gif', 'image/jpeg', 'image/png', 'image/webp']);

async function readRuntimeImageResponse(response: Response): Promise<DesktopImageDataResult> {
  if (!response.ok) return { ok: false, error: await runtimeResponseError(response, 'Image attachment is unavailable.') };
  const type = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  if (!runtimeImageMimeTypes.has(type)) return { ok: false, error: 'Runtime returned an unsupported image type.' };
  const data = new Uint8Array(await response.arrayBuffer());
  if (!data.byteLength) return { ok: false, error: 'Runtime returned invalid image bytes.' };
  return { ok: true, data, type };
}

async function runtimeResponseError(response: Response, fallback: string): Promise<string> {
  const text = await response.text();
  if (!text) return fallback;
  try {
    const body = JSON.parse(text) as { error?: unknown };
    return typeof body.error === 'string' && body.error.trim() ? body.error : fallback;
  } catch {
    return fallback;
  }
}

function normalizeRuntimePath(value: string): string {
  // bridge 必须是窄白名单，避免 renderer 借 runtime host 代理任意 localhost 路径。
  if (!value.startsWith('/')) throw new Error('Runtime path must be absolute.');
  const runtimeOrigin = new URL('http://setsuna-runtime.local');
  let normalized: URL;
  try {
    normalized = new URL(value, runtimeOrigin);
  } catch {
    throw new Error('Runtime path is not allowed.');
  }
  // Validate the canonical URL. WHATWG URL parsing collapses literal and encoded
  // dot segments, preventing an allowed /v1 path from reaching a main-only route.
  if (normalized.origin !== runtimeOrigin.origin || normalized.hash) {
    throw new Error('Runtime path is not allowed.');
  }
  if (!normalized.pathname.startsWith('/v1/') && normalized.pathname !== '/health') {
    throw new Error('Runtime path is not allowed.');
  }
  // Local file transfers are coordinated by Main and cannot use the renderer proxy.
  if (normalized.pathname === installLocalPlugin.path || isDesignPackageTransferPath(normalized.pathname)) {
    throw new Error('Runtime path is not allowed.');
  }
  return `${normalized.pathname}${normalized.search}`;
}

type RuntimeSseFrame =
  | { event: RuntimeEvent; resync?: never }
  | { event?: never; resync: RuntimeEventResync };

function parseSseFrame(frame: SseFrame): RuntimeSseFrame | null {
  if (frame.event === 'runtime-resync') {
    return { resync: JSON.parse(frame.data) as RuntimeEventResync };
  }
  if (frame.event === 'runtime-event') {
    return { event: JSON.parse(frame.data) as RuntimeEvent };
  }
  return null;
}

function sendRuntimeEventPayload(
  webContents: WebContents,
  payload: DesktopRuntimeEventPayload,
  report?: DiagnosticReporter,
): void {
  if (webContents.isDestroyed()) return;
  try {
    webContents.send('runtime:event', payload);
  } catch (error) {
    // Destruction can race a frame-sized batch timer; the subscription cleanup
    // remains authoritative and a renderer IPC race must not crash Electron main.
    if (!webContents.isDestroyed()) {
      reportDiagnostic(report, 'runtime-event-delivery-failed', { senderId: webContents.id, ...diagnosticErrorFields(error) });
      console.warn('[runtime] failed to deliver event batch', error);
    }
  }
}
