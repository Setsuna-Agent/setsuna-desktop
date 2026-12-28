import type {
  DesktopNetworkProxyState,
  DiagnosticReporter,
  RuntimeInterfaceLanguage,
  RuntimeRequestInput,
} from '@setsuna-desktop/contracts';
import { NETWORK_PROXY_IPC_CHANNELS } from '@setsuna-desktop/feature-network-proxy/contracts';
import type { MainFeatureComposition } from '@setsuna-desktop/feature-core/main';
import {
  app,
  autoUpdater,
  BrowserWindow,
  clipboard,
  globalShortcut,
  powerSaveBlocker,
  dialog,
  Menu,
  safeStorage,
  screen,
  session,
  shell,
  Tray,
  WebContentsView,
  type NativeImage,
  type Rectangle,
} from 'electron';
import { mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerDataRootIpc } from './ipc/data-root-ipc.js';
import { registerDesktopIpc } from './ipc/desktop-ipc.js';
import { registerRuntimeIpc } from './ipc/runtime-ipc.js';
import { createThreadDeletionHandler } from './window/thread-deletion.js';
import { showSandboxDialog } from './window/sandbox-dialogs.js';
import { registerWindowIpc } from './ipc/window-ipc.js';
import {
  maintenanceProfileRoot,
  resolveDesktopDataRootBootMode,
} from './data-root/bootstrap.js';
import { DesktopDataRootCoordinator } from './data-root/coordinator.js';
import { writeJsonAtomically } from './data-root/atomic-json.js';
import { acquireBootstrapInstanceLock } from './data-root/instance-lock.js';
import { COMPUTER_USE_LAB_APP_NAME, resolveDesktopInstanceProfile } from './data-root/instance-profile.js';
import { dataRootBootstrapLayout, desktopDataLayout, legacyDesktopPolicyPaths } from './data-root/layout.js';
import { registerDesktopDiagnostics } from './composition/diagnostics-main-binding.js';
import { diagnosticErrorFields, reportDiagnostic } from './diagnostics/report.js';
import {
  DESKTOP_DEV_RELAUNCH_EXIT_CODE_ENV,
  parseDesktopDevRelaunchExitCode,
} from './dev-relaunch-protocol.js';
import {
  installDesktopRipgrepEnvironment,
  resolveDesktopRipgrep,
} from './runtime/bundled-tools.js';
import { hydrateDesktopProcessEnvironment } from './runtime/desktop-environment.js';
import { RuntimeHost } from './runtime/host.js';
import { allowUncleanExitForDevReload } from './runtime/runtime-process-control.js';
import { DesktopNativeBridgeServer } from './runtime/native-bridge-server.js';
import { electronCredentialEncryption } from './security/credential-encryption.js';
import { DesktopCredentialVault } from './security/credential-vault.js';
import {
  activateBuiltinMainFeatures,
  registerBuiltinMainFeatureSchemes,
  type ActivatedBuiltinMainFeatures,
} from './composition/builtin-main-features.js';
import {
  createWindowsSandboxMainHost,
  prepareDesktopWindowsSandbox,
} from './composition/windows-sandbox-feature-host.js';
import { observeWindowControlsState, registerWindowsTitlebarDoubleClick } from './window/frame.js';
import { loadDesktopIcon } from './window/icon.js';
import {
  configureDesktopAppIdentity,
  configureDesktopWindowIdentity,
  prepareDesktopAppIdentity,
} from './app-identity.js';
import { registerMainWindowNavigationGuards } from './window/navigation.js';
import { ScreenshotShortcuts } from './screenshot/screenshot-shortcuts.js';
import { desktopWindows } from './window/registry.js';
import { registerThreadWindowIpc } from './window/thread-windows.js';
import { desktopRendererBaseUrl, loadDesktopRenderer } from './window/renderer-loading.js';
import { DesktopWindowCloseBehaviorController } from './window/close-behavior.js';
import { DesktopActivityPreferencesController } from './window/activity-preferences.js';
import { DesktopWindowPreferencesStore } from './window/preferences.js';
import { showStartupSplash, waitForRendererFirstPaint } from './window/splash/window.js';
import { loadDesktopWindowState, trackDesktopWindowState } from './window/state.js';
import { resolveMainWindowSurfaceOptions } from './window/surface.js';
import { DesktopTrayController, revealDesktopWindow } from './window/tray.js';
import { DesktopUpdateInstallCoordinator, updateInstallUnsavedDialog } from './window/update-install.js';

import { diagnoseBuiltinComputerUse } from './composition/builtin-main-features.js';

// Reject unsupported hosts before acquiring locks or creating the data directory.
if (process.platform !== 'darwin' && process.platform !== 'win32') {
  throw new Error(`Setsuna Desktop supports macOS and Windows only. Unsupported platform: ${process.platform}.`);
}
registerBuiltinMainFeatureSchemes();

configureDesktopAppIdentity();

// Keep diagnostics outside normal startup so they never load user data or the Agent.
if (process.argv.includes('--computer-use-diagnostics')) {
  void diagnoseBuiltinComputerUse().then((result) => {
    console.log(JSON.stringify(result, (_, value) => typeof value === 'bigint' ? value.toString() : value));
    app.exit(0);
  }).catch((error) => { console.error(error); app.exit(1); });
} else {
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mainWindowDefaultWidth = 1320;
const mainWindowDefaultHeight = 860;
const mainWindowMinWidth = 880;
const mainWindowMinHeight = 640;
const macTrafficLightX = 16;
const macTrafficLightSize = 14;
const appTopbarHeight = 42;
let mainWindow: BrowserWindow | null = null;
let runtimeHost: RuntimeHost | null = null;
let diagnostics: ReturnType<typeof registerDesktopDiagnostics> | null = null;
const recordDiagnostic: DiagnosticReporter = (event, fields) => diagnostics?.record(event, fields);
let activityPreferences: DesktopActivityPreferencesController | null = null;
let desktopNativeBridgeServer: DesktopNativeBridgeServer | null = null;
let mainFeatureComposition: MainFeatureComposition | null = null;
let desktopUpdaterLifecycle: ActivatedBuiltinMainFeatures['updater'] | null = null;
let networkProxyMainService: ActivatedBuiltinMainFeatures['networkProxy'] | null = null;
let windowsSandboxMainService: ActivatedBuiltinMainFeatures['windowsSandbox'] | null = null;
let interfaceLanguage: RuntimeInterfaceLanguage = 'zh-CN';
let isAppQuitting = false;
let desktopServicesShutdownPromise: Promise<void> | null = null;
let appQuitAfterShutdown = false;
let appQuitShutdownPending = false;
let desktopRelaunchRequested = false;
const updateInstallCoordinator = new DesktopUpdateInstallCoordinator({
  getWindows: () => desktopWindows.all(),
  confirmDiscard: (window) => dialog.showMessageBoxSync(window, updateInstallUnsavedDialog(interfaceLanguage)) === 1,
  stopRuntime: async () => { await runtimeHost?.stop(); },
  recover: () => {
    isAppQuitting = false;
    if (mainWindow && !mainWindow.isDestroyed()) return;
    // Run after the updater IPC settles: Feature disposal drains active IPC calls.
    setImmediate(() => {
      void shutdownDesktopServices().then(createWindow).catch((error) => {
        console.error('[desktop-updater] failed to restore the app', error);
        dialog.showErrorBox('Setsuna Desktop', String(error));
      });
    });
  },
});
const usesCustomFrame = process.platform === 'win32';
const isComputerUseLab = app.isPackaged && app.getName() === COMPUTER_USE_LAB_APP_NAME;
const desktopInstanceProfile = resolveDesktopInstanceProfile({
  appDataRoot: app.getPath('appData'),
  defaultDataRoot: app.getPath('userData'),
  isPackaged: app.isPackaged,
  appName: app.getName(),
});
const defaultDataRoot = desktopInstanceProfile.defaultDataRoot;
const desktopAppDataRoot = desktopInstanceProfile.appDataRoot;
const bootstrapInstanceLock = acquireBootstrapInstanceLock(desktopAppDataRoot);
const legacyPolicyPaths = legacyDesktopPolicyPaths(os.homedir());
const desktopDataRootBootMode = resolveDesktopDataRootBootMode({
  appDataRoot: desktopAppDataRoot,
  defaultRoot: defaultDataRoot,
  legacyPolicyPaths: isComputerUseLab ? [] : [
    legacyPolicyPaths.execPolicyPath,
    legacyPolicyPaths.shellPolicyPath,
  ],
});
const electronProfileRoot = maintenanceProfileRoot(desktopDataRootBootMode)
  ?? (desktopDataRootBootMode.mode === 'normal'
    ? desktopDataRootBootMode.activeRoot
    : desktopDataRootBootMode.defaultRoot);
if (
  desktopDataRootBootMode.mode !== 'normal'
  || path.resolve(electronProfileRoot) === path.resolve(defaultDataRoot)
) {
  mkdirSync(electronProfileRoot, { recursive: true });
}
app.setPath('userData', electronProfileRoot);
app.setPath('sessionData', electronProfileRoot);
const dataRootCoordinator = new DesktopDataRootCoordinator({
  appDataRoot: desktopAppDataRoot,
  bootMode: desktopDataRootBootMode,
  getRuntimeHost: () => desktopRelaunchRequested ? null : runtimeHost,
  requestRelaunch: requestDesktopRelaunch,
});

const screenshotShortcuts = new ScreenshotShortcuts({
  keys: globalShortcut,
  captureWithoutWindow: async () => {
    if (process.platform !== 'darwin' || isAppQuitting || updateInstallCoordinator.active) return null;
    const { captureScreenshot } = await import('./screenshot/capture-screenshot.js');
    return captureScreenshot(null, false, interfaceLanguage);
  },
  openWindow: async () => {
    if (!isAppQuitting && !updateInstallCoordinator.active && !desktopWindows.all().length) await createWindow();
  },
});

async function createWindow(): Promise<void> {
  await dataRootCoordinator.finalizeStartup();
  if (dataRootCoordinator.getState().mode !== 'normal') {
    await createDataRootMaintenanceWindow();
    return;
  }
  if (desktopServicesShutdownPromise) {
    await desktopServicesShutdownPromise;
    desktopServicesShutdownPromise = null;
  }
  const desktopIcon = loadDesktopIcon();
  if (process.platform === 'darwin' && desktopIcon) {
    app.dock?.setIcon(desktopIcon);
  }

  const dataLayout = desktopDataLayout(app.getPath('userData'));
  const windowStateFilePath = dataLayout.windowStatePath;
  const windowState = loadDesktopWindowState(windowStateFilePath, desktopDisplayWorkAreas(), {
    defaultHeight: mainWindowDefaultHeight,
    defaultWidth: mainWindowDefaultWidth,
    minHeight: mainWindowMinHeight,
    minWidth: mainWindowMinWidth,
  });
  // The splash and app share one native window so the OS never animates a window swap.
  const currentMainWindow = createMainBrowserWindow(desktopIcon, windowState.bounds);
  desktopWindows.add(currentMainWindow);
  registerMainWindowNavigationGuards(currentMainWindow, (url) => shell.openExternal(url));
  const activeKeyboardShortcutBindings = new Map<number, ReadonlySet<string>>();
  trackDesktopWindowState(currentMainWindow, windowStateFilePath);
  let startupClosedBeforeHandoff = false;
  let startupInProgress = true;
  mainWindow = currentMainWindow;
  const currentActivityPreferences = new DesktopActivityPreferencesController({
    filePath: dataLayout.activityPreferencesPath, power: powerSaveBlocker, shortcuts: globalShortcut,
    onSummon: () => { if (mainWindow) revealDesktopWindow(mainWindow); },
  });
  activityPreferences = currentActivityPreferences;
  const currentDesktopTray = new DesktopTrayController({
    buildMenu: (template) => Menu.buildFromTemplate(template),
    createTray: (icon) => new Tray(icon),
    getInterfaceLanguage: () => interfaceLanguage,
    icon: desktopIcon,
    onOpen: () => { if (mainWindow) revealDesktopWindow(mainWindow); },
    canNewChat: () => !startupInProgress,
    onNewChat: () => { if (mainWindow) { revealDesktopWindow(mainWindow); mainWindow.webContents.send('window-control:new-chat'); } },
    onQuit: () => app.quit(),
  });
  const closeBehaviorController = new DesktopWindowCloseBehaviorController(
    new DesktopWindowPreferencesStore(dataLayout.windowPreferencesPath),
    currentDesktopTray,
  );
  if (process.platform === 'win32') await closeBehaviorController.initialize();
  let isSystemSessionEnding = false;
  const installCloseBehavior = (window: BrowserWindow) => {
    // Windows session shutdown must bypass tray hiding even without before-quit.
    window.on('query-session-end', () => { isSystemSessionEnding = true; });
    window.on('close', (event) => {
      if (desktopWindows.all().length > 1 || !closeBehaviorController.shouldHideWindow(isAppQuitting || isSystemSessionEnding)) return;
      event.preventDefault();
      window.hide();
    });
  };
  installCloseBehavior(currentMainWindow);
  const unregisterDataRootState = registerDataRootIpc(dataRootCoordinator);
  registerWindowsTitlebarDoubleClick(currentMainWindow);
  if (usesCustomFrame) currentMainWindow.setMenu(null);
  currentMainWindow.on('closed', () => {
    startupClosedBeforeHandoff = startupInProgress;
    if (mainWindow === currentMainWindow) mainWindow = desktopWindows.all()[0] ?? null;
    if (startupInProgress) {
      currentDesktopTray.dispose();
      unregisterDataRootState();
    }
    if (!isAppQuitting && startupInProgress) {
      startupClosedBeforeHandoff = true;
      app.quit();
    }
  });
  const startupSplashView = new WebContentsView({
    webPreferences: {
      preload: path.resolve(__dirname, '../preload/startup-splash.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // Login-shell setup does not depend on Chromium; overlap it with the splash load.
  const [startupSplashLayer] = await Promise.all([
    showStartupSplash(currentMainWindow, startupSplashView, {
      icon: desktopIcon,
      maximized: windowState.maximized,
      rendererBaseUrl: desktopRendererBaseUrl(desktopRendererLocation()),
      windowControls: usesCustomFrame,
    }),
    hydrateDesktopProcessEnvironment({ loadLoginShell: app.isPackaged }),
  ]);
  if (startupClosedBeforeHandoff) return;
  const ripgrepPath = resolveDesktopRipgrep({
    appRoot: app.getAppPath(),
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
  });
  installDesktopRipgrepEnvironment(process.env, ripgrepPath, { required: app.isPackaged });
  const windowsSandbox = await prepareDesktopWindowsSandbox({
    appRoot: app.getAppPath(),
    dataRoot: dataLayout.root,
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
  });

  const credentialVault = new DesktopCredentialVault(
    dataLayout.credentialVaultPath,
    electronCredentialEncryption(safeStorage),
  );
  let requestRuntime = (_input: RuntimeRequestInput): Promise<unknown> => (
    Promise.reject(new Error('Desktop runtime is still starting.'))
  );
  const deleteThread = createThreadDeletionHandler({
    request: <T>(input: RuntimeRequestInput) => requestRuntime(input) as Promise<T>,
  }, () => interfaceLanguage);
  let activatedMainFeatures: ActivatedBuiltinMainFeatures | null = null;
  const currentDesktopNativeBridgeServer = new DesktopNativeBridgeServer({
    credentialVault,
    reserveWorktreeRemoval: (directory) => {
      if (!activatedMainFeatures) throw new Error('Desktop terminals are still starting.');
      return activatedMainFeatures.terminalWorktrees.reserve(directory);
    },
    showSandboxDialog: (owner, input, options) => showSandboxDialog(owner, input, { ...options, language: interfaceLanguage }),
    deleteThread: (threadId, signal, options) => deleteThread(null, {
      method: 'DELETE', path: `/v1/threads/${encodeURIComponent(threadId)}`, body: options,
    }, signal),
    writeClipboardText: (text) => clipboard.writeText(text),
    deleteNetworkProxy: (proxyServerId) => requireNetworkProxyMainService().deleteServer(proxyServerId),
    openExternal: async (url) => { await shell.openExternal(url); },
    resolveNetworkProxy: (input) => requireNetworkProxyMainService().resolve(input),
    resolveSandboxNetworkEnvironment: () => requireWindowsSandboxMainService().resolveNetworkEnvironment(),
    systemProxyFetch: fetchWithElectronSystemProxy,
    validateNetworkProxyReferences: (proxyServerIds) =>
      requireNetworkProxyMainService().validateServerReferences(proxyServerIds),
  });
  desktopNativeBridgeServer = currentDesktopNativeBridgeServer;

  let nativeBridge: Awaited<ReturnType<typeof currentDesktopNativeBridgeServer.start>>;
  try {
    const bootstrapLayout = dataRootBootstrapLayout(desktopAppDataRoot);
    activatedMainFeatures = await activateBuiltinMainFeatures({
      diagnosticLogDirectory: bootstrapLayout.diagnosticLogsRoot,
      onDiagnostic: recordDiagnostic,
      designMcpDirectory: bootstrapLayout.designMcpRoot,
      designPackageHost: { runtimeDirectory: dataLayout.runtimeRoot,
        prepareDesignPackage: (input, signal) => requireRuntimeHost().prepareDesignPackage(input, signal),
        importDesignPackage: (input, signal) => requireRuntimeHost().importDesignPackage(input, signal) },
      credentialVault,
      activeKeyboardShortcutBindings: (senderId) => activeKeyboardShortcutBindings.get(senderId) ?? new Set<string>(),
      interfaceLanguage: () => interfaceLanguage,
      nativeBridge: currentDesktopNativeBridgeServer,
      networkProxy: requireNetworkProxyMainService,
      networkProxyHost: Object.freeze({
        configPath: dataLayout.networkProxyPath,
        credentialVault,
        publishState: (state: DesktopNetworkProxyState) => desktopWindows.publish(NETWORK_PROXY_IPC_CHANNELS.stateChange, state),
        writeJsonAtomically,
        deleteServerThroughRuntime: async (proxyServerId: string) => (
          await requestRuntime({
            method: 'DELETE',
            path: `/v1/config/network-proxy/${encodeURIComponent(proxyServerId)}`,
          }) as DesktopNetworkProxyState
        ),
        systemFetch: fetchWithElectronSystemProxy,
      }),
      pluginManagementHost: Object.freeze({
        installLocal: (sourcePath: string) => requireRuntimeHost().installLocalPluginBundle(sourcePath),
        interfaceLanguage: () => interfaceLanguage,
        isRendererSender: (senderId: number) => Boolean(desktopWindows.get(senderId)),
        selectLocalBundle: async (title: string) => {
          const selection = await dialog.showOpenDialog(mainWindow ?? currentMainWindow, {
            title,
            properties: ['openDirectory'],
          });
          return selection.canceled ? null : selection.filePaths[0] ?? null;
        },
      }),
      requestRuntime: (input) => requestRuntime(input),
      requestRuntimeProgress: (input, options) => requireRuntimeHost().requestWithProgress(input, options),
      updaterHost: Object.freeze({
        currentVersion: app.getVersion(),
        repository: process.env.SETSUNA_DESKTOP_UPDATE_REPOSITORY ?? 'Setsuna-Agent/setsuna-desktop',
        downloadsDir: path.join(app.getPath('downloads'), 'Setsuna Desktop Updates'),
        sourceConfigPath: dataLayout.updateSourcesPath,
        enabled: !isComputerUseLab && (app.isPackaged || process.env.SETSUNA_DESKTOP_ENABLE_UPDATES === '1'),
        allowManualChecks: !isComputerUseLab,
        installUpdate: (quitAndInstall: () => void) => updateInstallCoordinator.install(quitAndInstall),
        fetch: (
          input: Parameters<typeof globalThis.fetch>[0],
          init?: RequestInit,
        ) => requireNetworkProxyMainService().fetch('updater', input, init),
      }),
      windowsSandboxHost: createWindowsSandboxMainHost({
        executablePath: windowsSandbox.executablePath,
        isRendererSender: (senderId) => Boolean(desktopWindows.get(senderId)),
        resolveUpstreamProxy: async () => {
          const route = await requireNetworkProxyMainService().resolve({ scope: 'runtime' });
          return route.mode === 'proxy' ? route.proxyUrl : undefined;
        },
      }),
    });
    networkProxyMainService = activatedMainFeatures.networkProxy;
    windowsSandboxMainService = activatedMainFeatures.windowsSandbox;
    nativeBridge = await currentDesktopNativeBridgeServer.start();
  } catch (error) {
    await activatedMainFeatures?.composition.dispose().catch(() => undefined);
    if (networkProxyMainService === activatedMainFeatures?.networkProxy) {
      networkProxyMainService = null;
    }
    if (windowsSandboxMainService === activatedMainFeatures?.windowsSandbox) {
      windowsSandboxMainService = null;
    }
    await currentDesktopNativeBridgeServer.stop();
    throw error;
  }
  const currentMainFeatureComposition = activatedMainFeatures.composition;
  mainFeatureComposition = currentMainFeatureComposition;
  const currentDesktopUpdaterLifecycle = activatedMainFeatures.updater;
  desktopUpdaterLifecycle = currentDesktopUpdaterLifecycle;

  const currentRuntimeHost = new RuntimeHost({
    onDiagnostic: recordDiagnostic,
    appRoot: app.getAppPath(),
    appVersion: app.getVersion(),
    browserControl: activatedMainFeatures.browserControl,
    computerControl: activatedMainFeatures.computerControl,
    onActivity: (count) => currentActivityPreferences.setActiveTurns(count),
    onExit: () => { currentActivityPreferences.setActiveTurns(0); return activatedMainFeatures.computerLifecycle.runtimeExited(); },
    nativeBridge,
    dataDir: dataLayout.root,
    ripgrepPath,
    requireBundledRipgrep: app.isPackaged,
    runtimeEntry: process.env.SETSUNA_DESKTOP_RUNTIME_ENTRY,
  });
  requestRuntime = (input) => currentRuntimeHost.request(input);
  runtimeHost = currentRuntimeHost;
  // A renderer can submit bindings on its first commit. Native registration waits for the splash, never the reverse.
  let enableScreenshotShortcuts!: (shortcuts: ScreenshotShortcuts) => void;
  const shortcutsAfterReveal = new Promise<ScreenshotShortcuts>(resolve => { enableScreenshotShortcuts = resolve; });
  await loadDesktopRenderer(currentMainWindow, {
    onDiagnostic: recordDiagnostic,
    ...desktopRendererLocation(),
    canRecover: () => !isAppQuitting && !desktopRelaunchRequested && !updateInstallCoordinator.active,
    prepare: async () => {
      try {
        await currentRuntimeHost.start();
      } catch (error) {
        await currentMainFeatureComposition.dispose().catch(() => undefined);
        if (mainFeatureComposition === currentMainFeatureComposition) mainFeatureComposition = null;
        if (desktopUpdaterLifecycle === currentDesktopUpdaterLifecycle) desktopUpdaterLifecycle = null;
        if (networkProxyMainService === activatedMainFeatures.networkProxy) networkProxyMainService = null;
        if (windowsSandboxMainService === activatedMainFeatures.windowsSandbox) windowsSandboxMainService = null;
        await currentDesktopNativeBridgeServer.stop();
        throw error;
      }
      registerRuntimeIpc(currentRuntimeHost, deleteThread);
      if (startupClosedBeforeHandoff) return;
      await currentDesktopUpdaterLifecycle.initialize();
      registerDesktopIpc({
        screenshotShortcuts: shortcutsAfterReveal,
        interfaceLanguage: () => interfaceLanguage,
        readAttachmentImage: (threadId, assetId) => currentRuntimeHost.readAttachmentImage(threadId, assetId),
        resolveWorkspaceRoot: async (projectId, rootId) => {
          const query = new URLSearchParams({ projectId });
          if (rootId) query.set('rootId', rootId);
          const root = await currentRuntimeHost.request<{ path: string }>({ path: `/v1/workspace/root?${query}` });
          return root.path;
        },
        nativeBridge: currentDesktopNativeBridgeServer,
        onActiveKeyboardShortcutBindingsChange: (bindings, senderId) => {
          activeKeyboardShortcutBindings.set(senderId, new Set(bindings));
        },
        onInterfaceLanguageChange: (locale) => {
          interfaceLanguage = locale;
          currentDesktopTray.refreshMenu();
        },
        userDataPath: dataLayout.root,
      });
      registerWindowIpc({
        macTrafficLightPosition: getMacTrafficLightPosition,
        activityPreferences: currentActivityPreferences,
        getCloseBehavior: () => closeBehaviorController.getCloseBehavior(),
        setCloseBehavior: (behavior) => process.platform === 'win32'
          ? closeBehaviorController.setCloseBehavior(behavior)
          : Promise.resolve('quit'),
      });
      const stopObservingWindows = desktopWindows.onWindowAdded((window) => {
        const stopPublishingState = observeWindowControlsState(window);
        const senderId = window.webContents.id;
        window.once('closed', () => {
          activeKeyboardShortcutBindings.delete(senderId);
          if (mainWindow === window) mainWindow = desktopWindows.all()[0] ?? null;
          if (desktopWindows.all().length) return;
          stopObservingWindows();
          currentDesktopTray.dispose();
          unregisterDataRootState();
          // Only the last desktop window owns service shutdown.
          if (!updateInstallCoordinator.active) void shutdownDesktopServices();
        });
        return stopPublishingState;
      });
      registerThreadWindowIpc({
        onDiagnostic: recordDiagnostic,
        ...desktopRendererLocation(),
        canRecover: () => !isAppQuitting && !desktopRelaunchRequested && !updateInstallCoordinator.active,
        validateThread: (threadId) => currentRuntimeHost.request({ path: `/v1/threads/${encodeURIComponent(threadId)}` }),
        createWindow: (bounds) => {
          const window = createMainBrowserWindow(desktopIcon, bounds);
          registerMainWindowNavigationGuards(window, (url) => shell.openExternal(url));
          registerWindowsTitlebarDoubleClick(window);
          installCloseBehavior(window);
          if (usesCustomFrame) window.setMenu(null);
          return window;
        },
      });
    },
  });
  if (startupClosedBeforeHandoff) return;
  await waitForRendererFirstPaint(currentMainWindow);
  startupInProgress = false;
  startupSplashLayer.reveal();
  enableScreenshotShortcuts(screenshotShortcuts);
  activatedMainFeatures.designMcp.restore();
  currentDesktopTray.refreshMenu();
  void currentActivityPreferences.initialize().catch((error) => console.error('[desktop] preferences initialization failed', error));
  prepareDesktopAppIdentity();
  currentDesktopUpdaterLifecycle.start();
}

async function createDataRootMaintenanceWindow(): Promise<void> {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  const desktopIcon = loadDesktopIcon();
  if (process.platform === 'darwin' && desktopIcon) app.dock?.setIcon(desktopIcon);
  const profileLayout = desktopDataLayout(app.getPath('userData'));
  const windowState = loadDesktopWindowState(
    profileLayout.windowStatePath,
    desktopDisplayWorkAreas(),
    {
      defaultHeight: mainWindowDefaultHeight,
      defaultWidth: mainWindowDefaultWidth,
      minHeight: mainWindowMinHeight,
      minWidth: mainWindowMinWidth,
    },
  );
  const currentMainWindow = createMainBrowserWindow(desktopIcon, windowState.bounds);
  desktopWindows.add(currentMainWindow);
  registerMainWindowNavigationGuards(currentMainWindow, (url) => shell.openExternal(url));
  mainWindow = currentMainWindow;
  trackDesktopWindowState(currentMainWindow, profileLayout.windowStatePath);
  registerWindowsTitlebarDoubleClick(currentMainWindow);
  if (usesCustomFrame) currentMainWindow.setMenu(null);
  registerWindowIpc({
    macTrafficLightPosition: getMacTrafficLightPosition,
  });
  const unregisterDataRootState = registerDataRootIpc(dataRootCoordinator);
  currentMainWindow.on('closed', () => {
    unregisterDataRootState();
    if (mainWindow === currentMainWindow) mainWindow = desktopWindows.all()[0] ?? null;
    app.quit();
  });
  await loadDesktopRenderer(currentMainWindow, {
    onDiagnostic: recordDiagnostic,
    ...desktopRendererLocation(),
    canRecover: () => !isAppQuitting && !desktopRelaunchRequested && !updateInstallCoordinator.active,
  });
  await waitForRendererFirstPaint(currentMainWindow);
  currentMainWindow.show();
  prepareDesktopAppIdentity();
}

type DesktopRelaunchReason = 'data-root' | 'dev-reload';

async function requestDesktopRelaunch(reason: DesktopRelaunchReason = 'data-root'): Promise<void> {
  if (desktopRelaunchRequested) return;
  desktopRelaunchRequested = true;
  try {
    await shutdownDesktopServices(reason);
    const devRelaunchExitCode = parseDesktopDevRelaunchExitCode(
      process.env[DESKTOP_DEV_RELAUNCH_EXIT_CODE_ENV],
    );
    // Keep the Vite process alive in development by asking its Electron
    // supervisor to restart this child instead of spawning outside that tree.
    if (devRelaunchExitCode === null) app.relaunch();
    appQuitAfterShutdown = true;
    setTimeout(() => {
      if (devRelaunchExitCode === null) app.quit();
      else app.exit(devRelaunchExitCode);
    }, 50);
  } catch (error) {
    desktopRelaunchRequested = false;
    desktopServicesShutdownPromise = null;
    throw error;
  }
}

function desktopRendererLocation() {
  return { appRoot: app.getAppPath(), devServerUrl: process.env.SETSUNA_DESKTOP_DEV_SERVER_URL };
}

function createMainBrowserWindow(desktopIcon: NativeImage | undefined, bounds: Rectangle): BrowserWindow {
  const window = new BrowserWindow({
    ...bounds,
    minWidth: mainWindowMinWidth,
    minHeight: mainWindowMinHeight,
    title: 'Setsuna Desktop',
    frame: !usesCustomFrame,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : undefined,
    trafficLightPosition: process.platform === 'darwin' ? getMacTrafficLightPosition(1) : undefined,
    autoHideMenuBar: usesCustomFrame,
    ...resolveMainWindowSurfaceOptions(),
    vibrancy: process.platform === 'darwin' ? 'under-window' : undefined,
    visualEffectState: process.platform === 'darwin' ? 'active' : undefined,
    icon: desktopIcon,
    show: false,
    webPreferences: {
      preload: path.resolve(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      sandbox: false,
      webviewTag: true,
    },
  });
  configureDesktopWindowIdentity(window);
  return window;
}

function desktopDisplayWorkAreas(): Rectangle[] {
  const primaryDisplay = screen.getPrimaryDisplay();
  return [
    primaryDisplay.workArea,
    ...screen.getAllDisplays()
      .filter((display) => display.id !== primaryDisplay.id)
      .map((display) => display.workArea),
  ];
}

function getMacTrafficLightPosition(pageScale: number): { x: number; y: number } {
  const normalizedScale = Number.isFinite(pageScale) ? Math.min(Math.max(pageScale, 0.8), 1.2) : 1;
  return {
    x: macTrafficLightX,
    y: Math.round((appTopbarHeight * normalizedScale - macTrafficLightSize) / 2),
  };
}

/**
 * Keep PAC fallback ordering and platform proxy authentication inside Chromium;
 * reducing resolveProxy() output to one Node proxy loses both behaviors.
 */
function fetchWithElectronSystemProxy(
  input: Parameters<typeof globalThis.fetch>[0],
  init?: Parameters<typeof globalThis.fetch>[1],
): Promise<Response> {
  return session.defaultSession.fetch(input instanceof URL ? input.href : input, init);
}

function requireRuntimeHost(): RuntimeHost {
  if (!runtimeHost) throw new Error('Desktop runtime is not available.');
  return runtimeHost;
}

function requireNetworkProxyMainService(): ActivatedBuiltinMainFeatures['networkProxy'] {
  if (!networkProxyMainService) throw new Error('Desktop network proxy Feature is not available.');
  return networkProxyMainService;
}

function requireWindowsSandboxMainService(): ActivatedBuiltinMainFeatures['windowsSandbox'] {
  if (!windowsSandboxMainService) throw new Error('Desktop Windows sandbox Feature is not available.');
  return windowsSandboxMainService;
}

function shutdownDesktopServices(relaunch?: DesktopRelaunchReason): Promise<void> {
  if (desktopServicesShutdownPromise) return desktopServicesShutdownPromise;

  activityPreferences?.dispose();
  activityPreferences = null;
  const currentRuntimeHost = runtimeHost;
  const currentDesktopNativeBridgeServer = desktopNativeBridgeServer;
  const currentMainFeatureComposition = mainFeatureComposition;
  const currentDesktopUpdaterLifecycle = desktopUpdaterLifecycle;
  const currentNetworkProxyMainService = networkProxyMainService;
  const currentWindowsSandboxMainService = windowsSandboxMainService;

  currentDesktopUpdaterLifecycle?.stop();

  desktopServicesShutdownPromise = (async () => {
    let runtimeStopError: unknown;
    try {
      if (currentRuntimeHost) {
        const stopping = currentRuntimeHost.stop();
        await (relaunch === 'dev-reload' ? allowUncleanExitForDevReload(stopping) : stopping);
      }
    } catch (error) {
      console.error('[runtime] graceful shutdown failed', error);
      runtimeStopError = error;
    }

    // The runtime consumes Browser's loopback provider, so drain the consumer first.
    try {
      await currentMainFeatureComposition?.dispose();
    } catch (error) {
      console.error('[desktop] main Feature shutdown failed', error);
    }

    const bridgeResults = await Promise.allSettled([
      currentDesktopNativeBridgeServer?.stop() ?? Promise.resolve(),
    ]);
    for (const result of bridgeResults) {
      if (result.status === 'rejected') console.error('[desktop] local bridge shutdown failed', result.reason);
    }

    if (!runtimeStopError && runtimeHost === currentRuntimeHost) runtimeHost = null;
    if (desktopNativeBridgeServer === currentDesktopNativeBridgeServer) desktopNativeBridgeServer = null;
    if (mainFeatureComposition === currentMainFeatureComposition) mainFeatureComposition = null;
    if (desktopUpdaterLifecycle === currentDesktopUpdaterLifecycle) desktopUpdaterLifecycle = null;
    if (networkProxyMainService === currentNetworkProxyMainService) networkProxyMainService = null;
    if (windowsSandboxMainService === currentWindowsSandboxMainService) windowsSandboxMainService = null;
    if (runtimeStopError && relaunch) throw runtimeStopError;
  })();
  return desktopServicesShutdownPromise;
}

const ownsDesktopInstance = bootstrapInstanceLock !== null && app.requestSingleInstanceLock();
const releaseBootstrapInstanceLock = () => bootstrapInstanceLock?.release();
app.once('will-quit', releaseBootstrapInstanceLock);
app.once('will-quit', () => screenshotShortcuts.dispose());
process.once('exit', releaseBootstrapInstanceLock);

if (!ownsDesktopInstance) {
  // Exit before createWindow() can spawn a second runtime against the same user-data directory.
  app.quit();
} else {
  diagnostics = registerDesktopDiagnostics(dataRootBootstrapLayout(desktopAppDataRoot).diagnosticLogsRoot);
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    revealDesktopWindow(mainWindow);
  });

  const startup = app.whenReady().then(async () => {
    const startedAt = performance.now();
    reportDiagnostic(recordDiagnostic, 'desktop-startup-started', {});
    await createWindow();
    reportDiagnostic(recordDiagnostic, 'desktop-startup-ready', { elapsedMs: Math.round(performance.now() - startedAt) });
    // Diagnose the same normally running main process and its direct helper,
    // without starting a control session or requesting system permissions.
    if (process.argv.includes('--computer-use-normal-diagnostics')) {
      console.log(JSON.stringify({ context: 'normal-main', ...await diagnoseBuiltinComputerUse() as object }));
    }
  }).catch((error) => {
    reportDiagnostic(recordDiagnostic, 'desktop-startup-failed', diagnosticErrorFields(error));
    console.error(error);
    app.quit();
  });

  if (!app.isPackaged && process.connected && process.env[DESKTOP_DEV_RELAUNCH_EXIT_CODE_ENV]) {
    process.on('message', (message) => {
      if (message !== 'restart-runtime' && message !== 'relaunch-electron') return;
      void startup.then(async () => {
        if (desktopDataRootBootMode.mode !== 'normal') return;
        // Migration must own its clean exit and any rollback before a dev save can replace the process.
        while (dataRootCoordinator.activeMigration) await dataRootCoordinator.activeMigration.catch(() => undefined);
        if (isAppQuitting || desktopRelaunchRequested || updateInstallCoordinator.active) return;
        if (message === 'relaunch-electron') return requestDesktopRelaunch('dev-reload');
        return runtimeHost?.restart();
      }).catch((error) => console.error('[electron-dev] reload failed', error));
    });
  }

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('activate', () => {
    if (!updateInstallCoordinator.active && desktopWindows.all().length === 0) void createWindow();
  });

  app.on('before-quit', (event) => {
    if (updateInstallCoordinator.active && !isAppQuitting) {
      event.preventDefault();
      return;
    }
    isAppQuitting = true;
    if (appQuitAfterShutdown) return;
    event.preventDefault();
    if (appQuitShutdownPending) return;
    appQuitShutdownPending = true;
    // Include service exit records, but never let a stalled disk hold application shutdown indefinitely.
    void shutdownDesktopServices().finally(async () => {
      await diagnostics?.flush(1_000);
      appQuitAfterShutdown = true;
      app.quit();
    });
  });

  autoUpdater.on('before-quit-for-update', () => { isAppQuitting = true; });
  // Native completion can arrive after the Feature has been disposed on quit.
  autoUpdater.on('error', (error) => {
    reportDiagnostic(recordDiagnostic, 'desktop-updater-error', diagnosticErrorFields(error));
    console.error('[desktop-updater]', error);
    updateInstallCoordinator.recover();
  });
}

}
