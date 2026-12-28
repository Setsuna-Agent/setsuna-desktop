import {
  RUNTIME_LOCAL_ATTACHMENT_LINK_PATH,
  RUNTIME_PROCESS_SHUTDOWN_MESSAGE,
  WORKSPACE_ENTRY_EXISTS_ERROR_CODE,
  type RuntimeEvent,
} from '@setsuna-desktop/contracts';
import { installLocalPlugin } from '@setsuna-desktop/feature-plugin-management/contracts';
import type { WebContents } from 'electron';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  RuntimeHost,
  resolveBuiltinPluginsDir,
  resolveBuiltinSkillsDir,
  resolvePackagedRuntimeEntry,
  resolveRuntimeNodeExecutable,
  resolveRuntimeSpawnCwd,
  runtimeProcessEnvironment,
  stopRuntimeChild,
  type RuntimeChildProcess,
} from '../../../src/runtime/host.js';
import { runtimeSseFaultResponse } from '../../support/runtime-sse-faults.js';

describe('runtime host packaging paths', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('uses a real directory for the runtime child process cwd when packaged in asar', () => {
    const appRoot = path.join('/Applications/Setsuna Desktop.app/Contents/Resources', 'app.asar');

    expect(resolveRuntimeSpawnCwd(appRoot)).toBe(path.join('/Applications/Setsuna Desktop.app/Contents/Resources'));
  });

  it('keeps the source app root as cwd during local development', () => {
    const appRoot = '/Users/zy/Documents/setsuna-desktop';

    expect(resolveRuntimeSpawnCwd(appRoot)).toBe(appRoot);
  });

  it('points packaged runtime startup at the CommonJS bundle', () => {
    const appRoot = path.join('/Applications/Setsuna Desktop.app/Contents/Resources', 'app.asar');

    expect(resolvePackagedRuntimeEntry(appRoot)).toBe(
      path.join('/Applications/Setsuna Desktop.app/Contents/Resources/app.asar/dist/runtime/cli.cjs'),
    );
  });

  it('runs macOS Node mode through the background Electron Helper', () => {
    const executablePath = path.join(
      '/Applications/Setsuna Desktop.app',
      'Contents',
      'MacOS',
      'Setsuna Desktop',
    );
    const helperPath = path.join(
      '/Applications/Setsuna Desktop.app',
      'Contents',
      'Frameworks',
      'Setsuna Desktop Helper.app',
      'Contents',
      'MacOS',
      'Setsuna Desktop Helper',
    );

    expect(resolveRuntimeNodeExecutable(
      executablePath,
      'darwin',
      (candidate) => candidate === helperPath,
    )).toBe(helperPath);
  });

  it('falls back to the main executable when a macOS Helper is unavailable', () => {
    const executablePath = path.join('/Applications/Custom.app', 'Contents', 'MacOS', 'custom-bin');

    expect(resolveRuntimeNodeExecutable(executablePath, 'darwin', () => false)).toBe(executablePath);
  });

  it('keeps the current executable on Windows', () => {
    const executablePath = 'C:/Program Files/Setsuna Desktop/Setsuna Desktop.exe';
    expect(resolveRuntimeNodeExecutable(executablePath, 'win32', () => true)).toBe(executablePath);
  });

  it('points packaged built-in skills at the asar app root', () => {
    const appRoot = path.join('/Applications/Setsuna Desktop.app/Contents/Resources', 'app.asar');

    expect(resolveBuiltinSkillsDir(appRoot)).toBe(
      path.join('/Applications/Setsuna Desktop.app/Contents/Resources/app.asar/skills'),
    );
  });

  it('points local built-in skills at the source app root', () => {
    const appRoot = '/Users/zy/Documents/setsuna-desktop';

    expect(resolveBuiltinSkillsDir(appRoot)).toBe(path.join('/Users/zy/Documents/setsuna-desktop', 'skills'));
  });

  it('points the default plugin marketplace at the app-managed catalog', () => {
    const appRoot = path.join('/Applications/Setsuna Desktop.app/Contents/Resources', 'app.asar');

    expect(resolveBuiltinPluginsDir(appRoot)).toBe(
      path.join('/Applications/Setsuna Desktop.app/Contents/Resources/app.asar/plugins'),
    );
  });

  it('passes the absolute bundled rg path to runtime and prepends its directory', () => {
    const ripgrepPath = path.join('/Applications/Setsuna Desktop.app/Contents/Resources', 'setsuna-path', 'rg');
    const env = runtimeProcessEnvironment(
      { appVersion: '1.2.3', ripgrepPath, requireBundledRipgrep: true },
      { PATH: '/usr/bin:/bin', SETSUNA_DESKTOP_APP_VERSION: 'old', npm_package_version: 'unrelated' },
    );

    expect(env.SETSUNA_DESKTOP_APP_VERSION).toBe('1.2.3');
    expect(env.SETSUNA_DESKTOP_RG_PATH).toBe(ripgrepPath);
    expect(env.SETSUNA_DESKTOP_REQUIRE_BUNDLED_RG).toBe('1');
    expect(String(env.PATH).split(path.delimiter)[0]).toBe(path.dirname(ripgrepPath));
  });

  it('always starts the selected Electron executable in Node mode', () => {
    expect(runtimeProcessEnvironment({ appVersion: '1.2.3' }, {}).ELECTRON_RUN_AS_NODE).toBe('1');
  });

  it('fails closed when a packaged runtime has no bundled rg path', () => {
    expect(() => runtimeProcessEnvironment(
      { appVersion: '1.2.3', requireBundledRipgrep: true },
      { PATH: '' },
    )).toThrow('Bundled ripgrep is required');
  });

  it.each(['eof', 'reset'])('reconnects an SSE %s from the last delivered sequence', async (disconnect) => {
    const firstEvent = runtimeEvent(1);
    const secondEvent = runtimeEvent(2);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(runtimeSseFaultResponse([firstEvent], {
        disconnectError: disconnect === 'reset' ? new Error('socket reset') : undefined,
      }))
      .mockResolvedValueOnce(sseResponse(secondEvent));
    vi.stubGlobal('fetch', fetchMock);
    const send = vi.fn();
    const onDiagnostic = vi.fn();
    const listeners = new Map<string, () => void>();
    const webContents = {
      isDestroyed: () => false,
      once: (event: string, listener: () => void) => {
        listeners.set(event, listener);
      },
      removeListener: (event: string) => {
        listeners.delete(event);
      },
      send,
    } as unknown as WebContents;
    const host = new RuntimeHost({
      appRoot: '/tmp/setsuna',
      appVersion: '1.2.3',
      dataDir: '/tmp/setsuna-data',
      onDiagnostic, sseRetryBaseDelayMs: 1,
    });

    const subscriptionId = host.subscribeEvents(webContents, { threadId: 'thread_1' });
    await waitFor(() => deliveredRuntimeEvents(send).some((event) => event.seq === 2));
    host.unsubscribe(subscriptionId);

    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain('sinceSeq=1');
    expect(onDiagnostic).toHaveBeenCalledWith('runtime-sse-disconnected', expect.objectContaining({ sinceSeq: 1, retryDelayMs: 1 }));
    expect(deliveredRuntimeEvents(send).map((event) => event.seq)).toEqual([1, 2]);
  });

  it('deduplicates repeated SSE events split across arbitrary transport chunks', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => runtimeSseFaultResponse(
      [runtimeEvent(1), runtimeEvent(2)],
      {
        chunkSizes: [1, 2, 5, 3, 8],
        duplicateSequences: [1, 2],
      },
    ));
    vi.stubGlobal('fetch', fetchMock);
    const send = vi.fn();
    const webContents = {
      isDestroyed: () => false,
      once: vi.fn(),
      removeListener: vi.fn(),
      send,
    } as unknown as WebContents;
    const host = new RuntimeHost({
      appRoot: '/tmp/setsuna',
      appVersion: '1.2.3',
      dataDir: '/tmp/setsuna-data',
      sseRetryBaseDelayMs: 1,
    });

    const subscriptionId = host.subscribeEvents(webContents, { threadId: 'thread_1' });
    await waitFor(() => deliveredRuntimeEvents(send).some((event) => event.seq === 2));
    host.unsubscribe(subscriptionId);

    expect(deliveredRuntimeEvents(send).map((event) => event.seq)).toEqual([1, 2]);
  });

  it('forwards runtime resync frames as an atomic renderer batch', async () => {
    const thread = {
      id: 'thread_1',
      title: 'Resynced thread',
      createdAt: '2026-07-15T00:00:00.000Z',
      updatedAt: '2026-07-15T00:00:01.000Z',
      archived: false,
      messageCount: 0,
      lastMessagePreview: '',
      messages: [],
      lastSeq: 9,
    };
    const payload = `event: runtime-resync\ndata: ${JSON.stringify({
      reason: 'retention_gap',
      requestedSinceSeq: 2,
      retainedFromSeq: 6,
      thread,
    })}\n\n`;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(payload, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    })));
    const send = vi.fn();
    const webContents = {
      isDestroyed: () => false,
      once: vi.fn(),
      removeListener: vi.fn(),
      send,
    } as unknown as WebContents;
    const host = new RuntimeHost({
      appRoot: '/tmp/setsuna',
      appVersion: '1.2.3',
      dataDir: '/tmp/setsuna-data',
      sseRetryBaseDelayMs: 1,
    });

    const subscriptionId = host.subscribeEvents(webContents, { threadId: 'thread_1', sinceSeq: 2 });
    await waitFor(() => send.mock.calls.some(([, value]) => value.batch?.resync));
    host.unsubscribe(subscriptionId);

    const resync = send.mock.calls.find(([, value]) => value.batch?.resync)?.[1].batch.resync;
    expect(resync).toMatchObject({ requestedSinceSeq: 2, retainedFromSeq: 6, thread });
  });

  it('retries one idempotent runtime GET after a transport failure', async () => {
    const transportError = Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('socket reset'), { code: 'ECONNRESET' }),
    });
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(transportError)
      .mockResolvedValueOnce(new Response(JSON.stringify({ threads: [] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const host = new RuntimeHost({
      appRoot: '/tmp/setsuna',
      appVersion: '1.2.3',
      dataDir: '/tmp/setsuna-data',
      runtimeRequestRetryDelayMs: 0,
    });

    await expect(host.request({ path: '/v1/threads' }))
      .resolves.toEqual({ threads: [] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(warning).toHaveBeenCalledWith(
      '[runtime] GET /v1/threads transport failed; retrying once',
      transportError,
    );
  });

  it('preserves workspace conflicts as serializable responses without retrying the mutation', async () => {
    const onDiagnostic = vi.fn();
    const message = 'A file or folder with that name already exists.';
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      error: message, code: WORKSPACE_ENTRY_EXISTS_ERROR_CODE,
    }, { status: 409 }));
    vi.stubGlobal('fetch', fetchMock);
    const host = new RuntimeHost({ appRoot: '/tmp/setsuna', appVersion: '1.2.3', dataDir: '/tmp/setsuna-data', onDiagnostic });
    await expect(host.request({
      path: '/v1/projects/private-project/entries?path=private-file', method: 'POST',
      body: { parentPath: '', name: 'test', type: 'directory' }, responseMode: 'feature-operation',
    })).resolves.toEqual({
      ok: false, status: 409,
      error: { code: WORKSPACE_ENTRY_EXISTS_ERROR_CODE, message, retryable: false },
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(onDiagnostic).toHaveBeenCalledWith('runtime-request-failed', expect.objectContaining({
      status: 409, route: '/v1/projects/:id/entries', errorCode: WORKSPACE_ENTRY_EXISTS_ERROR_CODE,
    }));
    expect(JSON.stringify(onDiagnostic.mock.calls)).not.toContain('private');
    expect(JSON.stringify(onDiagnostic.mock.calls)).not.toContain(message);
  });

  it('returns renderer cancellation without retrying or reporting a transport failure', async () => {
    const fetchMock = vi.fn((
      _input: string | URL | Request,
      init?: RequestInit,
    ) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (!signal) {
        reject(new Error('Expected a renderer request signal.'));
        return;
      }
      const rejectCancellation = () => reject(
        signal.reason ?? new Error('Runtime request was cancelled.'),
      );
      if (signal.aborted) {
        rejectCancellation();
        return;
      }
      signal.addEventListener('abort', rejectCancellation, { once: true });
    }));
    vi.stubGlobal('fetch', fetchMock);
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const onDiagnostic = vi.fn();
    const host = new RuntimeHost({
      onDiagnostic,
      appRoot: '/tmp/setsuna',
      appVersion: '1.2.3',
      dataDir: '/tmp/setsuna-data',
      runtimeRequestRetryDelayMs: 0,
    });

    const request = host.request({
      path: '/v1/features/goal/threads/thread_1/state',
      requestId: 'request_1',
      responseMode: 'feature-operation',
    });
    await waitFor(() => fetchMock.mock.calls.length === 1);

    expect(host.cancelRequest('request_1')).toBe(true);
    await expect(request).resolves.toEqual({
      ok: false,
      status: 499,
      error: {
        code: 'OPERATION_CANCELLED',
        message: 'Feature operation was cancelled.',
        retryable: false,
      },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(warning).not.toHaveBeenCalled();
    expect(onDiagnostic).not.toHaveBeenCalled();
    expect(host.cancelRequest('request_1')).toBe(false);
  });

  it('keeps local plugin path installation on the main-only runtime route', async () => {
    const localInstallPath = installLocalPlugin.path;
    const bundlePath = path.resolve('/tmp/local-plugin');
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      plugin: {
        id: 'local-plugin',
        name: 'Local Plugin',
        installedAt: '2026-08-26T00:00:00.000Z',
        skills: [],
        mcpServers: [],
        hooks: [],
        hookCount: 0,
        resources: [],
      },
      installedMcpServers: [],
      reusedMcpServers: [],
    }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    const host = new RuntimeHost({
      appRoot: '/tmp/setsuna',
      appVersion: '1.2.3',
      dataDir: '/tmp/setsuna-data',
    });

    await expect(host.request({ path: localInstallPath }))
      .rejects.toThrow('Runtime path is not allowed');
    await expect(host.request({ path: `/v1/..${localInstallPath}` }))
      .rejects.toThrow('Runtime path is not allowed');
    await expect(host.request({ path: `/v1/%2e%2e${localInstallPath}` }))
      .rejects.toThrow('Runtime path is not allowed');
    await expect(host.installLocalPluginBundle(bundlePath)).resolves.toMatchObject({
      plugin: { id: 'local-plugin' },
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`http://127.0.0.1:0${localInstallPath}`);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ path: bundlePath }),
    });
  });

  it('registers selected local files through a main-only runtime route', async () => {
    const filePath = path.resolve('/tmp/notes.txt');
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: 'attachment_1',
      assetId: 'attachment_1',
      source: 'runtime',
      name: 'notes.txt',
      type: 'text/plain',
      size: 5,
    }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    const host = new RuntimeHost({ appRoot: '/tmp/setsuna', appVersion: '1.2.3', dataDir: '/tmp/setsuna-data' });

    await expect(host.request({ path: RUNTIME_LOCAL_ATTACHMENT_LINK_PATH }))
      .rejects.toThrow('Runtime path is not allowed');
    await expect(host.linkAttachment({ path: filePath, type: 'text/plain' }))
      .resolves.toMatchObject({ assetId: 'attachment_1' });

    expect(fetchMock.mock.calls[0]?.[0]).toBe(`http://127.0.0.1:0${RUNTIME_LOCAL_ATTACHMENT_LINK_PATH}`);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ path: filePath, type: 'text/plain' }),
    });
  });

  it('does not retry a mutating request and preserves transport diagnostics', async () => {
    const transportError = Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' }),
    });
    const fetchMock = vi.fn().mockRejectedValue(transportError);
    vi.stubGlobal('fetch', fetchMock);
    const onDiagnostic = vi.fn();
    const host = new RuntimeHost({
      onDiagnostic,
      appRoot: '/tmp/setsuna',
      appVersion: '1.2.3',
      dataDir: '/tmp/setsuna-data',
      runtimeRequestRetryDelayMs: 0,
    });

    const request = host.request({
      path: '/v1/threads',
      method: 'POST',
      body: {},
    });
    await expect(request).rejects.toThrow(
      'Runtime request transport failed (POST /v1/threads; runtime=stopped; attempts=1; cause=ECONNREFUSED).',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onDiagnostic).toHaveBeenCalledWith('runtime-request-failed', expect.objectContaining({
      route: '/v1/threads', errorCode: 'ECONNREFUSED', status: null,
    }));
  });

  it('uploads attachment bytes directly to the authenticated runtime endpoint', async () => {
    const fetchMock = vi.fn(async (..._args: Parameters<typeof fetch>) => new Response(JSON.stringify({
      id: 'attachment_1',
      assetId: 'attachment_1',
      source: 'runtime',
      name: 'guide.pdf',
      type: 'application/pdf',
      size: 8,
    }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    const host = new RuntimeHost({ appRoot: '/tmp/setsuna', appVersion: '1.2.3', dataDir: '/tmp/setsuna-data' });

    await expect(host.uploadAttachment({
      name: 'guide.pdf',
      type: 'application/pdf',
      data: new Uint8Array([1, 2, 3]),
    })).resolves.toMatchObject({ assetId: 'attachment_1' });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain('/v1/attachments?name=guide.pdf&type=application%2Fpdf');
    expect(init).toMatchObject({
      method: 'POST',
      headers: expect.objectContaining({ Authorization: expect.stringMatching(/^Bearer /u) }),
    });
    expect(Buffer.from(init?.body as Uint8Array)).toEqual(Buffer.from([1, 2, 3]));
  });

  it('reads thread-owned image bytes through the authenticated runtime endpoint', async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const fetchMock = vi.fn(async (..._args: Parameters<typeof fetch>) => new Response(bytes, {
      status: 200,
      headers: { 'Content-Type': 'image/png' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const host = new RuntimeHost({ appRoot: '/tmp/setsuna', appVersion: '1.2.3', dataDir: '/tmp/setsuna-data' });

    await expect(host.readAttachmentImage('thread 1', 'attachment 1')).resolves.toEqual({
      ok: true,
      data: bytes,
      type: 'image/png',
    });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain('/v1/threads/thread%201/attachments/attachment%201/image');
    expect(init?.headers).toEqual(expect.objectContaining({ Authorization: expect.stringMatching(/^Bearer /u) }));
  });

  it('asks the runtime to shut down through stdin before terminating it', async () => {
    const stdin = new PassThrough();
    const childState = Object.assign(new EventEmitter(), {
      exitCode: null as number | null,
      signalCode: null as NodeJS.Signals | null,
      stdin,
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: vi.fn(),
    });
    let controlInput = '';
    stdin.setEncoding('utf8');
    stdin.on('data', (chunk: string) => {
      controlInput += chunk;
      if (controlInput !== RUNTIME_PROCESS_SHUTDOWN_MESSAGE) return;
      childState.exitCode = 0;
      childState.emit('exit', 0, null);
    });

    await stopRuntimeChild(childState as unknown as RuntimeChildProcess, 100);

    expect(controlInput).toBe(RUNTIME_PROCESS_SHUTDOWN_MESSAGE);
    expect(childState.kill).not.toHaveBeenCalled();
  });

  it('rejects a runtime that requires forced termination', async () => {
    const childState = Object.assign(new EventEmitter(), {
      exitCode: null as number | null,
      signalCode: null as NodeJS.Signals | null,
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: vi.fn(() => {
        childState.signalCode = 'SIGTERM';
        childState.emit('exit', null, 'SIGTERM');
        return true;
      }),
    });

    await expect(stopRuntimeChild(childState as unknown as RuntimeChildProcess, 0))
      .rejects.toThrow('required forced termination');

    expect(childState.kill).toHaveBeenCalledWith('SIGTERM');
  });

  it('does not trust an exit code of zero after the graceful timeout elapsed', async () => {
    const childState = Object.assign(new EventEmitter(), {
      exitCode: null as number | null,
      signalCode: null as NodeJS.Signals | null,
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: vi.fn(() => {
        childState.exitCode = 0;
        childState.emit('exit', 0, null);
        return true;
      }),
    });

    await expect(stopRuntimeChild(childState as unknown as RuntimeChildProcess, 0))
      .rejects.toThrow('required forced termination');
    expect(childState.kill).toHaveBeenCalledWith('SIGTERM');
  });

  it('rejects a graceful shutdown that exits with a runtime error', async () => {
    const stdin = new PassThrough();
    const childState = Object.assign(new EventEmitter(), {
      exitCode: null as number | null,
      signalCode: null as NodeJS.Signals | null,
      stdin,
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: vi.fn(),
    });
    stdin.on('data', () => {
      childState.exitCode = 1;
      childState.emit('exit', 1, null);
    });

    await expect(stopRuntimeChild(childState as unknown as RuntimeChildProcess, 100))
      .rejects.toThrow('unsuccessful graceful shutdown');
    expect(childState.kill).not.toHaveBeenCalled();
  });
});

function runtimeEvent(seq: number): RuntimeEvent {
  return {
    id: `event_${seq}`,
    seq,
    threadId: 'thread_1',
    turnId: 'turn_1',
    type: 'turn.started',
    createdAt: '2026-07-15T00:00:00.000Z',
    payload: { input: 'test', taskKind: 'regular' },
  };
}

function sseResponse(event: ReturnType<typeof runtimeEvent>): Response {
  return runtimeSseFaultResponse([event]);
}

function deliveredRuntimeEvents(send: ReturnType<typeof vi.fn>): RuntimeEvent[] {
  return send.mock.calls.flatMap(([, payload]) => payload.batch?.events ?? []);
}

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 1_000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('Timed out waiting for SSE reconnect.');
}
