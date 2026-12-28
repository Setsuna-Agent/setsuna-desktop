import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  openPath: vi.fn(),
}));
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => mocks.handlers.set(channel, handler),
    removeHandler: (channel: string) => mocks.handlers.delete(channel),
  },
  shell: { openPath: mocks.openPath },
}));
import { diagnosticsMainFeature, diagnosticsMainHostCapability } from '../../src/main/feature.js';
import { DesktopDiagnosticLog } from '../../src/main/diagnostic-log.js';
import { defineMainFeatureHost, type MainFeatureComposition } from '@setsuna-desktop/feature-core/main';
import { provideHostCapability } from '@setsuna-desktop/feature-core/capability';

let root: string;
let directory: string;
let log: DesktopDiagnosticLog;
let composition: MainFeatureComposition | undefined;
beforeEach(async () => {
  composition = undefined;
  root = await mkdtemp(path.join(tmpdir(), 'setsuna-diagnostic-ipc-'));
  directory = path.join(root, 'logs');
  log = new DesktopDiagnosticLog(directory, {
    appVersion: '0.7.3', electronVersion: '43', chromeVersion: '150', v8Version: '15',
    platform: 'win32', arch: 'x64', osVersion: '10.0.26100',
  });
  mocks.openPath.mockReset().mockResolvedValue('');
  mocks.handlers.clear();
  composition = await defineMainFeatureHost({ required: [], optional: [diagnosticsMainFeature] }).activate({
    hostCapabilities: [provideHostCapability(diagnosticsMainHostCapability, {
      directory, isAllowedSender: (id) => id === 1, onDiagnostic: log.record.bind(log),
    })],
  });
});
afterEach(async () => {
  await composition?.dispose();
  await log.flush();
  await rm(root, { recursive: true, force: true });
});
const get = (event: unknown) => mocks.handlers.get('diagnostics:log-directory')!(event);
const open = (event: unknown, ...args: unknown[]) => mocks.handlers.get('diagnostics:open-log-directory')!(event, ...args);

function sender(registered = true) {
  const contents = { id: registered ? 1 : 2, mainFrame: {} };
  return { sender: contents, senderFrame: contents.mainFrame };
}

it('opens the main-owned directory even before the first crash and ignores supplied paths', async () => {
  const event = sender();
  expect(get(event)).toBe(directory);
  await expect(open(event, root)).resolves.toEqual({ ok: true });
  expect((await stat(directory)).isDirectory()).toBe(true);
  expect(mocks.openPath).toHaveBeenCalledExactlyOnceWith(directory);
});

it('persists only trusted renderer error metadata and call sites, even for a forged bridge payload', async () => {
  const report = mocks.handlers.get('diagnostics:renderer-error')!;
  const event = sender();
  // A shared button inside a tooltip and dropdown can have over 30 frames before its owner.
  const providers = '    at Provider (file:///C:/Users/private/app.asar/index-H12.js:56:80787)\n'.repeat(31);
  const input = {
    source: 'app', senderId: 99, event: 'desktop-startup-ready', errorName: 'Error', reactCode: 185,
    message: 'private message', token: 'sk-secret',
    errorStack: 'Error: private message\n    at X (file:///C:/Users/private/app.asar/dist/renderer/assets/index-H12.js:40:288)',
    componentStack: `\n    at div\n${providers}    at ChatComposer (http://localhost/src/ChatComposer.tsx?token=sk-secret:51:9)`,
  };
  for (const untrusted of [sender(false), { ...event, senderFrame: {} }]) {
    expect(() => report(untrusted, input)).toThrow('Desktop renderer is unavailable.');
  }
  report(event, { ...input, source: 'arbitrary event' });
  report(event, input);
  await log.flush();
  const line = await readFile(path.join(directory, 'desktop-diagnostics.jsonl'), 'utf8');
  expect(JSON.parse(line)).toMatchObject({ event: 'renderer-error', details: {
    senderId: 1, source: 'app', errorName: 'Error', reactCode: 185,
    errorStack: 'at X (index-H12.js:40:288)', componentStack: expect.stringContaining('at ChatComposer (ChatComposer.tsx:51:9)'),
  } });
  expect(line).not.toMatch(/secret|private|localhost|Users|desktop-startup-ready/u);
});

it('rejects guests and child frames before exposing or creating the log directory', async () => {
  const event = sender();
  for (const untrusted of [sender(false), { ...event, senderFrame: {} }]) {
    expect(() => get(untrusted)).toThrow('Desktop renderer is unavailable.');
    await expect(open(untrusted)).resolves.toMatchObject({ ok: false });
  }
  expect(mocks.openPath).not.toHaveBeenCalled();
  await expect(stat(directory)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('returns filesystem and OS open failures for the existing toast flow', async () => {
  const event = sender();
  mocks.openPath.mockResolvedValueOnce('No file manager');
  await expect(open(event)).resolves.toEqual({ ok: false, error: 'No file manager' });
  mocks.openPath.mockRejectedValueOnce(new Error('OS unavailable'));
  await expect(open(event)).resolves.toEqual({ ok: false, error: 'OS unavailable' });
  await rm(directory, { recursive: true });
  await writeFile(directory, 'blocked');
  await expect(open(event)).resolves.toMatchObject({ ok: false });
  expect(mocks.openPath).toHaveBeenCalledTimes(2);
});

it('registers the optional Feature without disk access and releases its handlers on disposal', async () => {
  expect(get(sender())).toBe(directory);
  await expect(stat(directory)).rejects.toMatchObject({ code: 'ENOENT' });
  await composition!.dispose();
  expect(mocks.handlers.size).toBe(0);
});
