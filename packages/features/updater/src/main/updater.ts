import type {
  DesktopUpdateActionResult,
  DesktopUpdateDownloadSource,
  DesktopUpdateDownloadSourceInput,
  DesktopUpdateInfo,
  DesktopUpdateInstallMode,
  DesktopUpdateProgress,
  DesktopUpdateState,
} from '../contracts/index.js';
import { UPDATER_IPC_CHANNELS } from '../contracts/index.js';
import { app, autoUpdater, BrowserWindow, shell } from 'electron';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, open, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { MacUpdateInstaller } from './mac-update-installer.js';
import {
  GITHUB_DIRECT_DOWNLOAD_SOURCE,
  resolveUpdateDownloadUrl,
  UpdateDownloadSourceStore,
} from './download-sources.js';
import {
  isNewerVersion,
  parseGitHubRelease,
  parseReleaseManifest,
  selectUpdateAsset,
  type ReleaseAsset,
  type ReleaseInfo,
} from './metadata.js';

type DesktopUpdaterOptions = {
  currentVersion: string;
  repository: string;
  downloadsDir: string;
  sourceConfigPath: string;
  enabled: boolean;
  allowManualChecks?: boolean;
  installUpdate: (quitAndInstall: () => void) => Promise<boolean>;
  fetch?: typeof globalThis.fetch;
  checkIntervalMs?: number;
};

const DEFAULT_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
const MANIFEST_TIMEOUT_MS = 10 * 1000;
const DOWNLOAD_STALL_TIMEOUT_MS = 45 * 1000;
const PROGRESS_EMIT_INTERVAL_MS = 250;

export class DesktopUpdater {
  private state: DesktopUpdateState;
  private readonly checkIntervalMs: number;
  private readonly downloadsDir: string;
  private readonly enabled: boolean;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly repository: string;
  private readonly manifestUrl: string;
  private readonly sourceStore: UpdateDownloadSourceStore;
  private activeTransferController: AbortController | null = null;
  private checkTimer: NodeJS.Timeout | null = null;
  private restartRequested = false;
  private runningCheck: Promise<DesktopUpdateState> | null = null;
  private sourceRevision = 0;
  private readonly macInstaller: MacUpdateInstaller | null;
  private readonly installUpdate: DesktopUpdaterOptions['installUpdate'];
  private downloadedSha256: string | null = null;
  private runningInstall: Promise<DesktopUpdateActionResult> | null = null;

  constructor(options: DesktopUpdaterOptions) {
    this.downloadsDir = options.downloadsDir;
    this.enabled = options.enabled;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.checkIntervalMs = options.checkIntervalMs ?? DEFAULT_CHECK_INTERVAL_MS;
    this.repository = options.repository;
    const feedUrl = `https://github.com/${this.repository}/releases/latest`;
    this.manifestUrl = `${feedUrl}/download/update.json`;
    this.sourceStore = new UpdateDownloadSourceStore(options.sourceConfigPath);
    this.installUpdate = options.installUpdate;
    this.macInstaller = process.platform === 'darwin'
      ? new MacUpdateInstaller(autoUpdater, (error) => this.setState({ status: 'error', error: error.message }))
      : null;
    this.state = {
      status: 'idle',
      currentVersion: options.currentVersion,
      platform: process.platform,
      arch: process.arch,
      installMode: updateInstallMode(process.platform),
      canCheckForUpdates: options.enabled || options.allowManualChecks === true,
      canUpdate: options.enabled,
      feedUrl,
      activeDownloadSourceId: GITHUB_DIRECT_DOWNLOAD_SOURCE.id,
      downloadSources: [{ ...GITHUB_DIRECT_DOWNLOAD_SOURCE }],
      manualInstall: process.platform === 'darwin',
      progress: null,
      updateInfo: null,
    };
  }

  async initialize(): Promise<void> {
    await this.sourceStore.load();
    this.applySourceConfig(this.sourceStore.getConfig(), false);
  }

  getState(): DesktopUpdateState {
    return { ...this.state, downloadSources: this.state.downloadSources.map((source) => ({ ...source })) };
  }

  start(): void {
    if (!this.enabled || this.checkTimer) return;
    this.checkTimer = setInterval(() => {
      void this.checkAndDownload();
    }, this.checkIntervalMs);
    void this.checkAndDownload();
  }

  stop(): void {
    if (this.checkTimer) clearInterval(this.checkTimer);
    this.checkTimer = null;
    this.activeTransferController?.abort(new Error('Desktop updater stopped.'));
    this.activeTransferController = null;
    this.macInstaller?.dispose();
  }

  checkAndDownload(): Promise<DesktopUpdateState> {
    if (this.runningCheck) return this.runningCheck;
    if (this.state.status === 'downloaded' || this.state.status === 'installing') return Promise.resolve(this.getState());

    this.runningCheck = this.runChecksUntilStable().finally(() => {
      this.runningCheck = null;
    });

    return this.runningCheck;
  }

  async addDownloadSource(input: DesktopUpdateDownloadSourceInput): Promise<DesktopUpdateState> {
    const config = await this.sourceStore.add(input);
    this.applySourceConfig(config, true);
    return this.getState();
  }

  async selectDownloadSource(sourceId: string): Promise<DesktopUpdateState> {
    const config = await this.sourceStore.select(sourceId);
    this.applySourceConfig(config, true);
    return this.getState();
  }

  async removeDownloadSource(sourceId: string): Promise<DesktopUpdateState> {
    const config = await this.sourceStore.remove(sourceId);
    this.applySourceConfig(config, true);
    return this.getState();
  }

  installReady(): Promise<DesktopUpdateActionResult> {
    if (this.runningInstall) return this.runningInstall;
    if (this.state.status !== 'downloaded' || !this.state.downloadedFilePath) {
      return Promise.resolve({ ok: false, action: 'none', state: this.getState(), error: 'No downloaded update is ready.' });
    }

    this.runningInstall = this.openReadyUpdate().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      this.setState({ status: 'error', error: message });
      return { ok: false, action: 'none' as const, state: this.getState(), error: message };
    }).finally(() => { this.runningInstall = null; });
    return this.runningInstall;
  }

  private async runChecksUntilStable(): Promise<DesktopUpdateState> {
    do {
      this.restartRequested = false;
      await this.runCheckAndDownload();
    } while (this.restartRequested);
    return this.getState();
  }

  private async runCheckAndDownload(): Promise<DesktopUpdateState> {
    if (!this.state.canCheckForUpdates) {
      this.setState({ status: 'unsupported', error: '当前环境不支持在线更新。', progress: null });
      return this.getState();
    }

    const sourceRevision = this.sourceRevision;
    const transferController = new AbortController();
    this.activeTransferController = transferController;
    try {
      this.setState({ status: 'checking', error: undefined, progress: null });
      this.downloadedSha256 = null;
      const release = await this.fetchLatestRelease(transferController.signal);
      this.ensureSourceUnchanged(sourceRevision);
      const availableVersion = release.version;

      if (!isNewerVersion(availableVersion, this.state.currentVersion)) {
        this.setState({
          status: 'not-available',
          availableVersion: undefined,
          downloadedVersion: undefined,
          releaseUrl: release.releaseUrl,
          updateInfo: null,
          progress: null,
        });
        return this.getState();
      }

      // Development builds may inspect releases without downloading or staging a packaged app.
      if (!this.enabled) {
        this.setState({
          status: 'available',
          availableVersion,
          downloadedVersion: undefined,
          releaseUrl: release.releaseUrl,
          updateInfo: updateInfoFromRelease(release),
          progress: null,
        });
        return this.getState();
      }

      const asset = selectUpdateAsset(release.assets, process.platform, process.arch);
      if (!asset) {
        this.setState({
          status: 'error',
          availableVersion,
          releaseUrl: release.releaseUrl,
          updateInfo: updateInfoFromRelease(release),
          progress: null,
          error: `No update asset matched ${process.platform}/${process.arch}.`,
        });
        return this.getState();
      }

      const nativeMacUpdate = process.platform === 'darwin' && asset.name.toLowerCase().endsWith('.zip');
      this.setState({
        status: 'available',
        availableVersion,
        downloadedVersion: undefined,
        releaseUrl: release.releaseUrl,
        updateInfo: updateInfoFromRelease(release),
        assetName: asset.name,
        installMode: nativeMacUpdate ? 'native-mac' : updateInstallMode(process.platform),
        manualInstall: process.platform === 'darwin' && !nativeMacUpdate,
        downloadedFilePath: undefined,
        downloadedAt: undefined,
        progress: null,
      });

      const downloadSource = this.sourceStore.getActiveSource();
      const downloadedFilePath = await this.ensureDownloadedAsset(asset, availableVersion, downloadSource, transferController.signal);
      const { mtime } = await lstat(downloadedFilePath);
      this.ensureSourceUnchanged(sourceRevision);
      transferController.signal.throwIfAborted();
      this.downloadedSha256 = asset.sha256;
      this.setState({
        status: 'downloaded',
        downloadedVersion: availableVersion,
        downloadedFilePath,
        downloadedAt: mtime.toISOString(),
        progress: { percent: 100, transferred: 0, total: 0, bytesPerSecond: 0 },
        error: undefined,
      });
    } catch (error) {
      if (sourceRevision !== this.sourceRevision) return this.getState();
      this.setState({
        status: 'error',
        error: error instanceof Error ? error.message : String(error),
        progress: null,
      });
    } finally {
      this.activeTransferController = null;
    }

    return this.getState();
  }

  private async fetchLatestRelease(signal: AbortSignal): Promise<ReleaseInfo> {
    let manifest: unknown;
    try {
      manifest = await this.fetchReleaseJson(this.manifestUrl, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (this.sourceStore.getActiveSource().builtIn) throw error;
      // The release CDN may be blocked even when the official API and the selected mirror are reachable.
      const apiUrl = `https://api.github.com/repos/${this.repository}/releases/latest`;
      return parseGitHubRelease(await this.fetchReleaseJson(apiUrl, signal), this.repository);
    }
    return parseReleaseManifest(manifest, this.repository);
  }

  private async fetchReleaseJson(url: string, signal: AbortSignal): Promise<unknown> {
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(MANIFEST_TIMEOUT_MS)]);
    const response = await this.fetchImpl(url, {
      ...requestInit(requestSignal, 'application/json'),
      cache: 'no-cache',
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Failed to fetch release metadata: HTTP ${response.status}.`);
    }
    const release: unknown = await response.json();
    requestSignal.throwIfAborted();
    return release;
  }

  private async ensureDownloadedAsset(asset: ReleaseAsset, version: string, source: DesktopUpdateDownloadSource, signal: AbortSignal): Promise<string> {
    const versionDir = path.join(this.downloadsDir, version.replace(/[^\w.-]/gu, '_'));
    const destination = path.join(versionDir, asset.name);
    // A completed installer survives a restart. Trust it only after checking the current release digest.
    if (await matchesReleaseDigest(destination, asset.sha256, signal)) return destination;
    signal.throwIfAborted();
    this.setState({
      status: 'downloading',
      progress: { percent: 0, transferred: 0, total: 0, bytesPerSecond: 0 },
    });
    await mkdir(versionDir, { recursive: true });
    const tempDestination = `${destination}.download`;
    await rm(tempDestination, { force: true });

    try {
      await downloadFile(resolveUpdateDownloadUrl(source, asset.url), tempDestination, {
        assetName: asset.name,
        fetch: this.fetchImpl,
        signal,
        onProgress: (progress) => {
          this.setState({ status: 'downloading', progress });
        },
      });
      if (await sha256File(tempDestination, signal) !== asset.sha256) {
        throw new Error(`Downloaded update checksum mismatch for ${asset.name}.`);
      }
      signal.throwIfAborted();
      await rename(tempDestination, destination);
    } catch (error) {
      await rm(tempDestination, { force: true });
      throw error;
    }

    return destination;
  }

  private applySourceConfig(config: { activeSourceId: string; sources: DesktopUpdateDownloadSource[] }, restartActiveTransfer: boolean): void {
    const sourceChanged = this.state.activeDownloadSourceId !== config.activeSourceId;
    this.setState({
      activeDownloadSourceId: config.activeSourceId,
      downloadSources: config.sources.map((source) => ({ ...source })),
    });
    if (!sourceChanged) return;

    this.sourceRevision += 1;
    if (restartActiveTransfer && this.runningCheck) {
      // 切换更新源必须立即生效，即使启动时的自动下载正在进行也一样。
      this.restartRequested = true;
      this.activeTransferController?.abort(new UpdateDownloadSourceChangedError());
    }
  }

  private ensureSourceUnchanged(revision: number): void {
    if (revision !== this.sourceRevision) throw new UpdateDownloadSourceChangedError();
  }

  private async verifyInstaller(filePath: string): Promise<void> {
    // Downloads is user-writable between the ready notification and the actual install.
    if (!this.downloadedSha256 || !await matchesReleaseDigest(filePath, this.downloadedSha256)) {
      throw new Error('The downloaded update has changed. Check for updates to download it again.');
    }
  }

  private async openReadyUpdate(): Promise<DesktopUpdateActionResult> {
    const downloadedFilePath = this.state.downloadedFilePath;
    if (!downloadedFilePath) return { ok: false, action: 'none', state: this.getState(), error: 'No downloaded update path is available.' };

    if (process.platform === 'win32') {
      await this.verifyInstaller(downloadedFilePath);
      const error = await shell.openPath(downloadedFilePath);
      if (error) return { ok: false, action: 'opened-installer', state: this.getState(), error };
      setTimeout(() => app.quit(), 800);
      return { ok: true, action: 'opened-installer', state: this.getState() };
    }

    if (process.platform === 'darwin') {
      if (this.state.installMode === 'native-mac' && this.macInstaller) {
        this.setState({ status: 'installing', error: undefined });
        await this.verifyInstaller(downloadedFilePath);
        await this.macInstaller.prepare(downloadedFilePath, this.state.downloadedVersion!);
        const installing = await this.installUpdate(() => this.macInstaller!.quitAndInstall());
        if (!installing) {
          this.setState({ status: 'downloaded', error: undefined });
          return { ok: true, action: 'none', state: this.getState() };
        }
        return { ok: true, action: 'restarting', state: this.getState() };
      }
      shell.showItemInFolder(downloadedFilePath);
      return { ok: true, action: 'opened-folder', state: this.getState() };
    }

    return { ok: false, action: 'unsupported', state: this.getState(), error: `Unsupported update platform: ${process.platform}` };
  }

  private setState(patch: Partial<DesktopUpdateState>): void {
    this.state = { ...this.state, ...patch };
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(UPDATER_IPC_CHANNELS.stateChange, this.getState());
    }
  }
}

class UpdateDownloadSourceChangedError extends Error {
  constructor() {
    super('Download source changed.');
    this.name = 'UpdateDownloadSourceChangedError';
  }
}

function updateInstallMode(platform: NodeJS.Platform): DesktopUpdateInstallMode {
  if (platform === 'win32') return 'run-installer';
  if (platform === 'darwin') return 'open-finder';
  return 'unsupported';
}

function updateInfoFromRelease(release: ReleaseInfo): DesktopUpdateInfo {
  return {
    version: release.version,
    releaseName: release.name,
  };
}

function requestInit(signal: AbortSignal, accept = '*/*'): RequestInit {
  return {
    headers: {
      Accept: accept,
      'User-Agent': 'Setsuna-Desktop-Updater',
    },
    signal,
  };
}

async function matchesReleaseDigest(filePath: string, digest: string, signal?: AbortSignal): Promise<boolean> {
  try {
    const file = await lstat(filePath);
    return file.isFile() && await sha256File(filePath, signal) === digest;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function sha256File(filePath: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath, { signal })) hash.update(chunk);
  return hash.digest('hex');
}

type DownloadFileOptions = {
  assetName: string;
  fetch: typeof globalThis.fetch;
  signal?: AbortSignal;
  onProgress: (progress: DesktopUpdateProgress) => void;
};

async function downloadFile(url: string, destination: string, options: DownloadFileOptions): Promise<void> {
  const controller = new AbortController();
  const stallMessage = `Download stalled while fetching ${options.assetName}.`;
  let stalled = false;
  const unlinkExternalSignal = forwardAbortSignal(options.signal, controller);
  const resetStallTimer = createResettableTimeout(() => {
    stalled = true;
    controller.abort(new Error(stallMessage));
  }, DOWNLOAD_STALL_TIMEOUT_MS);

  try {
    resetStallTimer.reset();
    const response = await options.fetch(url, requestInit(controller.signal));
    if (!response.ok) throw new Error(`Failed to download ${options.assetName}: HTTP ${response.status}`);
    if (!response.body) throw new Error(`Failed to download ${options.assetName}: empty response body.`);

    await writeResponseBody(response.body, destination, {
      total: contentLength(response),
      onProgress: options.onProgress,
      resetStallTimer: resetStallTimer.reset,
    });
  } catch (error) {
    if (options.signal?.aborted) throw abortReason(options.signal, error);
    if (stalled) throw new Error(stallMessage, { cause: error });
    throw error;
  } finally {
    resetStallTimer.clear();
    unlinkExternalSignal();
  }
}

type WriteResponseBodyOptions = {
  total: number;
  onProgress: (progress: DesktopUpdateProgress) => void;
  resetStallTimer: () => void;
};

async function writeResponseBody(
  body: NonNullable<Response['body']>,
  destination: string,
  options: WriteResponseBodyOptions,
): Promise<void> {
  const reader = body.getReader();
  const file = await open(destination, 'w');
  const startedAt = Date.now();
  let transferred = 0;
  let lastEmitAt = 0;
  let lastEmitPercent = -1;

  try {
    for (;;) {
      options.resetStallTimer();
      const { done, value } = await reader.read();
      options.resetStallTimer();
      if (done) break;
      if (!value?.byteLength) continue;

      await file.write(value);
      transferred += value.byteLength;

      const progress = buildDownloadProgress(transferred, options.total, startedAt, false);
      const now = Date.now();
      if (shouldEmitProgress(progress, now, lastEmitAt, lastEmitPercent)) {
        options.onProgress(progress);
        lastEmitAt = now;
        lastEmitPercent = Math.floor(progress.percent);
      }
    }

    options.onProgress(buildDownloadProgress(transferred, options.total, startedAt, true));
  } finally {
    reader.releaseLock();
    await file.close();
  }
}

function contentLength(response: Response): number {
  const value = Number.parseInt(response.headers.get('content-length') ?? '', 10);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function buildDownloadProgress(transferred: number, total: number, startedAt: number, complete: boolean): DesktopUpdateProgress {
  const elapsedSeconds = Math.max((Date.now() - startedAt) / 1000, 0.001);
  const rawPercent = total > 0 ? (transferred / total) * 100 : 0;

  return {
    percent: complete ? 100 : Math.min(rawPercent, 99),
    transferred,
    total,
    bytesPerSecond: Math.round(transferred / elapsedSeconds),
  };
}

function shouldEmitProgress(progress: DesktopUpdateProgress, now: number, lastEmitAt: number, lastEmitPercent: number): boolean {
  if (lastEmitAt === 0) return true;
  if (Math.floor(progress.percent) !== lastEmitPercent) return true;
  return now - lastEmitAt >= PROGRESS_EMIT_INTERVAL_MS;
}

function createResettableTimeout(callback: () => void, timeoutMs: number): { reset: () => void; clear: () => void } {
  let timeout: NodeJS.Timeout | null = null;

  const clear = () => {
    if (!timeout) return;
    clearTimeout(timeout);
    timeout = null;
  };

  return {
    reset: () => {
      clear();
      timeout = setTimeout(callback, timeoutMs);
    },
    clear,
  };
}

function forwardAbortSignal(signal: AbortSignal | undefined, controller: AbortController): () => void {
  if (!signal) return () => undefined;
  const abort = () => controller.abort(signal.reason);
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  return () => signal.removeEventListener('abort', abort);
}

function abortReason(signal: AbortSignal, cause: unknown): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('Request aborted.', { cause });
}
