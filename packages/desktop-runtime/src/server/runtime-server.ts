import { observeRuntimeActivity } from './runtime-activity.js';
import { reportModelDiagnostic, reportTurnException, runtimeDiagnostics } from './runtime-diagnostics.js';
import { diagnosticErrorFields, type RuntimeHealth } from '@setsuna-desktop/contracts';
import http from 'node:http';
import { URL } from 'node:url';
import type { RuntimeFeatureComposition } from '@setsuna-desktop/feature-core/runtime';
import { activateBuiltinRuntimeFeatures } from '../composition/runtime-feature-composition.js';
import { createRuntimeFactory } from '../runtime/runtime-factory.js';
import { RuntimeUseCaseError } from '../runtime/use-cases/errors.js';
import { managedGeneratedImageAssetIdsFromStore } from '../utils/generated-image-assets.js';
import { APP_SERVER_DEFAULT_CONNECTION_ID, createAppServerCommandExecManager } from './app-server/command-exec.js';
import { createAppServerConnectionRegistry } from './app-server/connections.js';
import { createAppServerFsManager } from './app-server/fs-protocol.js';
import type { AppServerRpcRequest } from './app-server/rpc-types.js';
import { handleAppServerRpcRequest } from './app-server/rpc.js';
import { RuntimeHttpError } from './http-error.js';
import { isAuthorized, readBody, sendJson } from './http-utils.js';
import { handleRuntimeRestRequest } from './runtime-rest-routes.js';
import { settleStaleRuntimeTurns } from './runtime-thread-events.js';
import { handleAppServerNotificationSse, runtimeEventStreamExperimentalApi } from './sse.js';
import type { RuntimeServer, RuntimeServerOptions } from './types.js';
import { InFlightRequestTracker } from './in-flight-requests.js';
import { RuntimeMaintenanceGate } from './runtime-maintenance-gate.js';
import { createRuntimeApiClient } from './runtime-api-client.js';

export type { RuntimeServer, RuntimeServerOptions } from './types.js';

/**
 * 创建本地 HTTP runtime，只允许 Electron main 通过 loopback + bearer token 访问。
 *
 * @param options runtime server 的数据目录、认证 token、版本、内置 skills 与精选插件目录。
 */
export async function createRuntimeServer(options: RuntimeServerOptions): Promise<RuntimeServer> {
  const startedAt = new Date().toISOString();
  const report = runtimeDiagnostics(options.onDiagnostic);
  const runtime = createRuntimeFactory({
    onModelDiagnostic: report && ((record) => reportModelDiagnostic(report, record)),
    onTurnError: report && ((threadId, turnId, error) => reportTurnException(report, threadId, turnId, error)),
    runtimeApi: createRuntimeApiClient({
      token: options.token,
      deleteThread: (threadId, signal, options) => runtime.nativeBridge.deleteThread(threadId, signal, options),
      baseUrl: () => {
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('Runtime server is not listening.');
        return `http://127.0.0.1:${address.port}`;
      },
    }),
    dataDir: options.dataDir,
    appVersion: options.version,
    builtinSkillsDir: options.builtinSkillsDir,
    builtinPluginsDir: options.builtinPluginsDir,
    nativeBridge: options.nativeBridge,
    extensionWorkerEntryPath: options.extensionWorkerEntryPath,
    extensionWorkerExecArgv: options.extensionWorkerExecArgv,
  });
  let featureComposition: RuntimeFeatureComposition | null = null;
  try {
    await runtime.mcpStore.migrateLegacySecrets();
    await runtime.threadStore.recover();
    const recoveredThreads = await runtime.threadStore.listThreads({ includeArchived: true, includeSide: true, includeFeatures: true });
    const imageCandidates = new Set(await runtime.generatedImageStore.listAssetIds());
    const recoveredGeneratedImageAssetIds = await managedGeneratedImageAssetIdsFromStore(runtime.threadStore, imageCandidates);
    await runtime.generatedImageStore.recover([...recoveredGeneratedImageAssetIds]);
    await runtime.attachmentStore.recover(recoveredThreads.map((thread) => thread.id));
    // 工具结果按 thread 授权,启动时清理已删除线程的孤儿结果,避免悬空引用。
    await runtime.toolResultStore.recover(recoveredThreads.map((thread) => thread.id), async (threadId) => {
      const thread = await runtime.threadStore.getSamplingState(threadId);
      return new Set(thread?.messages.flatMap((message) => message.toolResultRef ? [message.toolResultRef.resultId] : []));
    });
    // 上次异常退出留下的 streaming turn 要先结算，否则 renderer 会误判还有任务在跑。
    await settleStaleRuntimeTurns(runtime);
    featureComposition = await activateBuiltinRuntimeFeatures(runtime);
    // Collaboration repairs only the requested parent's ledger on first access; no all-thread scan on ready.
    // 持久 Goal 在 runtime 重启后必须显式恢复，避免打开应用即静默继续自治执行。
    await runtime.agentLoop.reconcileRestoredGoals();
  } catch (error) {
    await featureComposition?.dispose().catch(() => undefined);
    await runtime.extensionManager.shutdown().catch(() => undefined);
    await runtime.networkProxyFetch.close().catch(() => undefined);
    await runtime.nativeBridge.close().catch(() => undefined);
    await runtime.threadStore.close().catch(() => undefined);
    await runtime.modelLatencyLog.flush();
    throw error;
  }
  // Recovery 完成后再排队历史记忆抽取，避免读取尚未结算的 turn；shutdown 会取消该后台队列。
  void runtime.agentLoop.runMemoryStartupExtraction().catch((error) => {
    report?.('runtime-memory-startup-failed', diagnosticErrorFields(error));
  });
  const stopObservingActivity = options.onActivity || report
    ? observeRuntimeActivity(runtime.eventBus, options.onActivity, report) : () => undefined;
  const commandExecManager = createAppServerCommandExecManager(runtime.appServerNotificationBus, {
    ptyFactory: options.commandExecPtyFactory,
  });
  const fsManager = createAppServerFsManager(runtime.appServerNotificationBus);
  const appServerConnections = createAppServerConnectionRegistry();
  const sseResponses = new Set<http.ServerResponse>();
  const inFlightRequests = new InFlightRequestTracker();
  const maintenanceGate = new RuntimeMaintenanceGate(runtime, inFlightRequests);
  let shuttingDown = false;
  let closingPromise: Promise<void> | null = null;
  const server = http.createServer(async (request, response) => {
    const finishRequest = inFlightRequests.begin();
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (shuttingDown) {
        sendJson(response, 503, { error: 'Runtime is shutting down' });
        return;
      }
      if (request.method === 'GET' && url.pathname === '/health') {
        sendJson(response, 200, {
          ok: true,
          service: 'setsuna-desktop-runtime',
          startedAt,
          version: options.version,
        } satisfies RuntimeHealth);
        return;
      }

      if (!isAuthorized(request, options.token)) {
        sendJson(response, 401, { error: 'Unauthorized' });
        return;
      }

      if (maintenanceGate.handle(request, response, url)) return;
      maintenanceGate.assertAcceptingRequests();

      if (request.method === 'GET' && url.pathname === '/v1/swe/app-server/events') {
        trackSseResponse(response, sseResponses);
        const explicitConnectionId = appServerConnectionId(request, url);
        const connectionId = explicitConnectionId ?? APP_SERVER_DEFAULT_CONNECTION_ID;
        handleAppServerNotificationSse({
          connectionId,
          experimentalApi: runtimeEventStreamExperimentalApi(
            url.searchParams.get('experimentalApi') ?? url.searchParams.get('experimental_api'),
          ) || appServerConnections.experimentalApi(connectionId),
          onClose: () => {
            fsManager.terminateConnection(connectionId);
            if (explicitConnectionId) commandExecManager.terminateConnection(connectionId);
          },
          response,
          runtime,
        });
        return;
      }

      if (request.method === 'GET' && /^\/v1\/threads\/[^/]+\/events$/u.test(url.pathname)) {
        trackSseResponse(response, sseResponses);
      }

      // app-server RPC 承载 SWE 桥接命令，与普通 runtime REST 路由分开处理。
      if (request.method === 'POST' && url.pathname === '/v1/swe/app-server') {
        const message = await readBody<AppServerRpcRequest>(request);
        const responseMessage = await handleAppServerRpcRequest(
          runtime,
          message,
          options,
          commandExecManager,
          fsManager,
          appServerConnectionId(request, url) ?? APP_SERVER_DEFAULT_CONNECTION_ID,
          appServerConnections,
        );
        if (!responseMessage) {
          response.writeHead(204);
          response.end();
          return;
        }
        sendJson(response, 200, responseMessage);
        return;
      }

      if (await handleRuntimeRestRequest(runtime, request, response, url)) return;

      sendJson(response, 404, { error: 'Not found' });
    } catch (error) {
      const statusCode = error instanceof RuntimeHttpError
        ? error.statusCode
        : error instanceof RuntimeUseCaseError
          ? runtimeUseCaseStatusCode(error)
          : 500;
      if (statusCode >= 500) report?.('runtime-handler-failed', { status: statusCode, ...diagnosticErrorFields(error) });
      sendJson(response, statusCode, {
        error: error instanceof Error ? error.message : String(error),
        ...(error instanceof RuntimeHttpError && error.code ? { code: error.code } : {}),
        ...(error instanceof RuntimeUseCaseError ? { code: error.code } : {}),
        ...(error instanceof RuntimeUseCaseError && error.details !== undefined
          ? { details: error.details }
          : {}),
      });
    } finally {
      finishRequest();
    }
  });

  // Built-in authoring content is peripheral. Plugin/Skill reads share this preparation on demand.
  void runtime.installDefaultPlugins().catch((error) => {
    report?.('runtime-plugin-install-failed', diagnosticErrorFields(error));
  });
  return {
    listen: (port) => new Promise((resolve) => server.listen(port, '127.0.0.1', resolve)),
    close: () => {
      if (closingPromise) return closingPromise;
      shuttingDown = true;
      const builtinsStopped = runtime.stopBuiltinPlugins();
      const worktreeMaintenanceStopped = runtime.worktreeMaintenance.close();
      stopObservingActivity();
      closingPromise = (async () => {
        // 先停止接收请求，再关闭长连接流，让服务器回调能在后台轮次逐步结束时完成。
        const serverClosed = server.listening
          ? new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
          : Promise.resolve();
        for (const response of sseResponses) response.end();
        sseResponses.clear();
        server.closeAllConnections();
        commandExecManager.terminateAll();
        fsManager.terminateAll();
        try {
          const drained = await runtime.agentLoop.shutdown();
          await inFlightRequests.waitForIdle();
          await worktreeMaintenanceStopped;
          if (!drained) throw new Error('Runtime tasks did not drain before shutdown timeout.');
        } finally {
          await builtinsStopped;
          try {
            await featureComposition?.dispose();
          } finally {
            try {
              await runtime.extensionManager.shutdown();
            } finally {
              try {
                await runtime.backgroundShellProcesses.shutdown();
              } finally {
                try {
                  await runtime.networkProxyFetch.close();
                } finally {
                  try {
                    await runtime.nativeBridge.close();
                  } finally {
                    try {
                      await runtime.threadStore.close();
                    } finally {
                      await runtime.modelLatencyLog.flush();
                      await serverClosed;
                    }
                  }
                }
              }
            }
          }
        }
      })();
      return closingPromise;
    },
    address: () => server.address(),
  };
}

function runtimeUseCaseStatusCode(error: RuntimeUseCaseError): number {
  if (error.code === 'thread_not_found' || error.code === 'mcp_server_not_found') return 404;
  if (error.code === 'conflict') return 409;
  return 400;
}

function trackSseResponse(response: http.ServerResponse, responses: Set<http.ServerResponse>): void {
  responses.add(response);
  response.once('close', () => responses.delete(response));
}

function appServerConnectionId(request: http.IncomingMessage, url: URL): string | undefined {
  const rawHeader = firstHeaderValue(
    request.headers['x-setsuna-app-server-connection-id']
    ?? request.headers['x-setsuna-app-server-session']
    ?? request.headers['x-codex-app-server-connection-id'],
  );
  const rawQuery = url.searchParams.get('connectionId')
    ?? url.searchParams.get('connection_id')
    ?? url.searchParams.get('sessionId')
    ?? url.searchParams.get('session_id');
  const normalized = (rawHeader ?? rawQuery ?? '').trim();
  return normalized || undefined;
}

function firstHeaderValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
