import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { app, shell } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopUpdateState } from '../../src/contracts/index.js';
import { DesktopUpdater } from '../../src/main/updater.js';

const native = vi.hoisted(() => ({ prepare: vi.fn(), quitAndInstall: vi.fn(), dispose: vi.fn() }));
const publishState = vi.hoisted(() => vi.fn<(_channel: string, state: DesktopUpdateState) => void>());
vi.mock('../../src/main/mac-update-installer.js', () => ({
  MacUpdateInstaller: class {
    prepare = native.prepare;
    quitAndInstall = native.quitAndInstall;
    dispose = native.dispose;
  },
}));
vi.mock('electron', () => ({
  app: { quit: vi.fn() }, autoUpdater: {}, BrowserWindow: { getAllWindows: () => [{ webContents: { send: publishState } }] },
  shell: { openPath: vi.fn(async () => ''), showItemInFolder: vi.fn() },
}));

// Independent fake versions exercise an upgrade; the injected fetch never contacts GitHub.
const CURRENT_VERSION = '0.3.2';
const AVAILABLE_VERSION = '0.4.0';
const RELEASE_TAG = `v${AVAILABLE_VERSION}`;
const MANIFEST_URL = 'https://github.com/Setsuna-Agent/setsuna-desktop/releases/latest/download/update.json';

const roots: string[] = [];
const updaters: DesktopUpdater[] = [];
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
beforeEach(() => {
  vi.clearAllMocks();
  native.prepare.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(process, 'platform', { value: 'darwin' });
});
afterEach(async () => {
  updaters.splice(0).forEach((updater) => updater.stop());
  Object.defineProperty(process, 'platform', platform);
  vi.useRealTimers();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture(options: {
  extension?: string;
  checksum?: 'valid' | 'missing' | 'wrong';
  enabled?: boolean;
  allowManualChecks?: boolean;
  currentVersion?: string;
  downloadsDir?: string;
} = {}) {
  const root = options.downloadsDir ?? await mkdtemp(path.join(tmpdir(), 'setsuna-updater-'));
  if (!options.downloadsDir) roots.push(root);
  const extension = options.extension ?? 'zip';
  const target = process.platform === 'win32' ? 'windows-x64' : `mac-${process.arch}`;
  const name = `Setsuna-Desktop-${AVAILABLE_VERSION}-${target}.${extension}`;
  const data = 'signed update fixture';
  const hash = options.checksum === 'wrong' ? '0'.repeat(64) : createHash('sha256').update(data).digest('hex');
  const base = `https://github.com/Setsuna-Agent/setsuna-desktop/releases/download/${RELEASE_TAG}`;
  const fetch = vi.fn(async (input: Parameters<typeof globalThis.fetch>[0]) => {
    const url = String(input);
    if (url === MANIFEST_URL) return Response.json({
      version: RELEASE_TAG,
      assets: [{
        platform: process.platform, arch: process.platform === 'win32' ? 'x64' : process.arch,
        name, url: `${base}/${name}`, sha256: options.checksum === 'missing' ? undefined : hash,
      }],
    });
    if (url.endsWith(name)) return new Response(data);
    throw new Error(`Unexpected request: ${url}`);
  });
  const installUpdate = vi.fn(async (quitAndInstall: () => void) => { quitAndInstall(); return true; });
  const updater = new DesktopUpdater({
    currentVersion: options.currentVersion ?? CURRENT_VERSION,
    repository: 'Setsuna-Agent/setsuna-desktop',
    enabled: options.enabled ?? true,
    allowManualChecks: options.allowManualChecks,
    downloadsDir: root, sourceConfigPath: path.join(root, 'sources.json'), fetch, installUpdate,
  });
  updaters.push(updater);
  await updater.initialize();
  return { updater, fetch, name, base, installUpdate, downloadsDir: root };
}

describe('development update checks', () => {
  it.each(['darwin', 'win32'])('checks releases manually on %s without starting a download or installer', async (targetPlatform) => {
    Object.defineProperty(process, 'platform', { value: targetPlatform });
    const { updater, fetch, installUpdate } = await fixture({ enabled: false, allowManualChecks: true });
    vi.useFakeTimers();
    updater.start();
    await vi.advanceTimersByTimeAsync(4 * 60 * 60 * 1000);
    expect(fetch).not.toHaveBeenCalled();

    const checking = updater.checkAndDownload();
    expect(updater.checkAndDownload()).toBe(checking);
    const state = await checking;
    expect(state).toMatchObject({
      status: 'available',
      canCheckForUpdates: true,
      canUpdate: false,
      availableVersion: RELEASE_TAG,
      releaseUrl: `https://github.com/Setsuna-Agent/setsuna-desktop/releases/tag/${RELEASE_TAG}`,
    });
    expect(state.downloadedFilePath).toBeUndefined();
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([MANIFEST_URL]);
    expect(await updater.installReady()).toMatchObject({ ok: false, action: 'none' });
    expect(installUpdate).not.toHaveBeenCalled();
    expect(native.prepare).not.toHaveBeenCalled();
  });

  it('rechecks the release directly after a failed manual check', async () => {
    const { updater, fetch } = await fixture({
      enabled: false,
      allowManualChecks: true,
      currentVersion: AVAILABLE_VERSION,
    });
    fetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
    expect(await updater.checkAndDownload()).toMatchObject({ status: 'error', error: expect.stringContaining('HTTP 403') });
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([MANIFEST_URL]);
    expect(await updater.checkAndDownload()).toMatchObject({ status: 'not-available', availableVersion: undefined });
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([MANIFEST_URL, MANIFEST_URL]);
  });

  it('makes no network requests when both updates and manual checks are disabled', async () => {
    const { updater, fetch } = await fixture({ enabled: false });
    expect(await updater.checkAndDownload()).toMatchObject({ status: 'unsupported', canCheckForUpdates: false });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('desktop update installation', () => {
  it.each([['win32', 'exe'], ['darwin', 'zip']])('restores the verified %s installer after restart without a second transfer', async (targetPlatform, extension) => {
    Object.defineProperty(process, 'platform', { value: targetPlatform });
    const first = await fixture({ extension });
    const ready = await first.updater.checkAndDownload();
    expect(ready.status).toBe('downloaded');
    first.updater.stop();

    const next = await fixture({ extension, downloadsDir: first.downloadsDir });
    publishState.mockClear();
    expect(await next.updater.checkAndDownload()).toMatchObject({
      status: 'downloaded', downloadedVersion: RELEASE_TAG, downloadedFilePath: ready.downloadedFilePath,
    });
    expect(next.fetch.mock.calls.map(([url]) => String(url))).toEqual([MANIFEST_URL]);
    expect(publishState.mock.calls.map(([, state]) => state.status)).not.toContain('downloading');
  });

  it('replaces a modified installer on restart before making it available again', async () => {
    const first = await fixture();
    const ready = await first.updater.checkAndDownload();
    first.updater.stop();
    await writeFile(ready.downloadedFilePath!, 'broken update fixture');

    const next = await fixture({ downloadsDir: first.downloadsDir });
    const repaired = await next.updater.checkAndDownload();
    expect(repaired.status).toBe('downloaded');
    expect(next.fetch.mock.calls.map(([url]) => String(url))).toEqual([MANIFEST_URL, `${next.base}/${next.name}`]);
    expect(await readFile(repaired.downloadedFilePath!, 'utf8')).toBe('signed update fixture');
  });

  it.each([true, false])('uses an official API digest when only the mirror can reach assets (valid digest: %s)', async (valid) => {
    const { updater, fetch, name, base } = await fixture();
    await updater.addDownloadSource({ name: 'mirror', urlTemplate: 'https://mirror.example/{url}' });
    const digest = createHash('sha256').update(valid ? 'signed update fixture' : 'different installer').digest('hex');
    fetch.mockRejectedValueOnce(new Error('Release CDN unavailable')).mockResolvedValueOnce(Response.json({
      tag_name: RELEASE_TAG, assets: [{ name, browser_download_url: `${base}/${name}`, digest: `sha256:${digest}` }],
    }));
    const state = await updater.checkAndDownload();
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      MANIFEST_URL, 'https://api.github.com/repos/Setsuna-Agent/setsuna-desktop/releases/latest', `https://mirror.example/${base}/${name}`,
    ]);
    if (valid) expect(await readFile(state.downloadedFilePath!, 'utf8')).toBe('signed update fixture');
    else {
      expect(state.status).toBe('error');
      expect((await updater.installReady()).ok).toBe(false);
    }
  });

  it.each(['valid', 'wrong'] as const)('verifies a mirrored Windows installer against the release manifest (checksum: %s)', async (checksum) => {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    const { updater, fetch, name, base } = await fixture({ extension: 'exe', checksum });
    await updater.addDownloadSource({ name: 'mirror', urlTemplate: 'https://mirror.example/{url}' });
    const state = await updater.checkAndDownload();
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      MANIFEST_URL, `https://mirror.example/${base}/${name}`,
    ]);
    if (checksum === 'wrong') {
      expect(state).toMatchObject({ status: 'error', error: expect.stringContaining('checksum mismatch') });
      expect(await updater.installReady()).toMatchObject({ ok: false });
    } else {
      expect(state).toMatchObject({ status: 'downloaded', downloadedVersion: RELEASE_TAG, assetName: name });
      expect(await readFile(state.downloadedFilePath!, 'utf8')).toBe('signed update fixture');
    }
  });

  it('downloads through the selected source, then stages once and delegates shutdown before restarting', async () => {
    const { updater, fetch, name, base, installUpdate } = await fixture();
    await updater.addDownloadSource({ name: 'mirror', urlTemplate: 'https://mirror.example/{url}' });
    const state = await updater.checkAndDownload();
    expect(state).toMatchObject({ status: 'downloaded', installMode: 'native-mac', manualInstall: false });
    expect(await readFile(state.downloadedFilePath!, 'utf8')).toBe('signed update fixture');
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      MANIFEST_URL,
      `https://mirror.example/${base}/${name}`,
    ]);
    expect(native.prepare).not.toHaveBeenCalled();
    const installing = updater.installReady();
    expect(updater.installReady()).toBe(installing);
    expect(await installing).toMatchObject({ ok: true, action: 'restarting', state: { status: 'installing' } });
    expect(native.prepare).toHaveBeenCalledExactlyOnceWith(state.downloadedFilePath, RELEASE_TAG);
    expect(installUpdate).toHaveBeenCalledOnce();
    expect(native.prepare.mock.invocationCallOrder[0]).toBeLessThan(installUpdate.mock.invocationCallOrder[0]);
    expect(installUpdate.mock.invocationCallOrder[0]).toBeLessThan(native.quitAndInstall.mock.invocationCallOrder[0]);
    expect(shell.showItemInFolder).not.toHaveBeenCalled();
  });

  it.each(['missing', 'wrong'] as const)('rejects %s ZIP checksums before an update can become ready', async (checksum) => {
    const { updater, installUpdate } = await fixture({ checksum });
    expect(await updater.checkAndDownload()).toMatchObject({ status: 'error' });
    expect(await updater.installReady()).toMatchObject({ ok: false });
    expect(native.prepare).not.toHaveBeenCalled();
    expect(installUpdate).not.toHaveBeenCalled();
  });

  it.each([['win32', 'exe'], ['darwin', 'zip']])('rejects a modified %s installer before handing it off', async (targetPlatform, extension) => {
    Object.defineProperty(process, 'platform', { value: targetPlatform });
    const { updater, installUpdate } = await fixture({ extension });
    const state = await updater.checkAndDownload();
    await writeFile(state.downloadedFilePath!, 'changed after download');
    expect(await updater.installReady()).toMatchObject({ ok: false, error: expect.stringContaining('has changed') });
    expect(shell.openPath).not.toHaveBeenCalled();
    expect(native.prepare).not.toHaveBeenCalled();
    expect(installUpdate).not.toHaveBeenCalled();
  });

  it('keeps the app running on a native signature error and allows another install attempt', async () => {
    const { updater, installUpdate } = await fixture();
    await updater.checkAndDownload();
    native.prepare.mockRejectedValueOnce(new Error('Signature mismatch'));
    expect(await updater.installReady()).toMatchObject({ ok: false, state: { status: 'error', error: 'Signature mismatch' } });
    expect(installUpdate).not.toHaveBeenCalled();
    expect(native.quitAndInstall).not.toHaveBeenCalled();
    expect(await updater.checkAndDownload()).toMatchObject({ status: 'downloaded' });
    expect(await updater.installReady()).toMatchObject({ ok: true });
  });

  it('does not restart if the runtime cannot flush and stop', async () => {
    const { updater, installUpdate } = await fixture();
    await updater.checkAndDownload();
    installUpdate.mockRejectedValueOnce(new Error('Runtime shutdown failed'));
    expect(await updater.installReady()).toMatchObject({ ok: false, error: 'Runtime shutdown failed' });
    expect(native.quitAndInstall).not.toHaveBeenCalled();
  });

  it('returns to ready after a cancelled close and reuses the download on retry', async () => {
    const { updater, installUpdate, fetch } = await fixture();
    const ready = await updater.checkAndDownload();
    installUpdate.mockResolvedValueOnce(false);
    expect(await updater.installReady()).toMatchObject({ ok: true, action: 'none', state: ready });
    expect(native.quitAndInstall).not.toHaveBeenCalled();
    const downloads = fetch.mock.calls.length;
    expect(await updater.installReady()).toMatchObject({ ok: true, action: 'restarting' });
    expect(native.quitAndInstall).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledTimes(downloads);
  });

  it('keeps DMG-only releases available for manual installation', async () => {
    const { updater } = await fixture({ extension: 'dmg' });
    expect(await updater.checkAndDownload()).toMatchObject({ status: 'downloaded', manualInstall: true, installMode: 'open-finder' });
    expect(await updater.installReady()).toMatchObject({ ok: true, action: 'opened-folder' });
    expect(shell.showItemInFolder).toHaveBeenCalledOnce();
    expect(native.prepare).not.toHaveBeenCalled();
  });

  it('continues launching the Windows installer and quitting after handoff', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    const { updater } = await fixture({ extension: 'exe' });
    expect(await updater.checkAndDownload()).toMatchObject({ status: 'downloaded', installMode: 'run-installer' });
    vi.useFakeTimers();
    expect(await updater.installReady()).toMatchObject({ ok: true, action: 'opened-installer' });
    expect(shell.openPath).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(800);
    expect(app.quit).toHaveBeenCalledOnce();
    expect(native.prepare).not.toHaveBeenCalled();
  });
});
