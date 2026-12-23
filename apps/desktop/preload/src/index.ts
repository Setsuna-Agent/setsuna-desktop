import type {
  DesktopRuntimeBridge,
  DesktopRuntimeEventPayload,
  RuntimeRequestInput,
  SetsunaDesktopBridge,
} from '@setsuna-desktop/contracts';
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { PLUGIN_UI_DOCUMENT_CHANNELS } from '@setsuna-desktop/contracts';
import { composeBuiltinPreloadBridge } from './composition/builtin-preload-features.js';
import { watchWorkspaceEntries } from './workspace-entry-watch.js';
import { onThreadDeletionCheck } from './thread-deletion.js';

const runtime: DesktopRuntimeBridge = {
  onThreadDeletionCheck,
  request: <T = unknown>(input: RuntimeRequestInput): Promise<T> => ipcRenderer.invoke('runtime:request', input),
  cancelRequest: (requestId) => ipcRenderer.invoke('runtime:cancel-request', { requestId }),
  linkAttachment: (file) => {
    const filePath = webUtils.getPathForFile(file);
    return filePath
      ? ipcRenderer.invoke('runtime:link-attachment', { path: filePath, type: file.type })
      : Promise.resolve(null);
  },
  uploadAttachment: (input) => ipcRenderer.invoke('runtime:upload-attachment', input),
  readAttachmentImage: (threadId, assetId) =>
    ipcRenderer.invoke('runtime:read-attachment-image', { threadId, assetId }),
  startSse(threadId, sinceSeq, onBatch) {
    let cancelled = false;
    let subscriptionId: string | null = null;
    const queuedPayloads: DesktopRuntimeEventPayload[] = [];
    const deliver = (payload: DesktopRuntimeEventPayload) => {
      if (payload.subscriptionId !== subscriptionId) return;
      // Resync snapshots have no events, but must reach the renderer before later deltas.
      if (payload.batch) onBatch(payload.batch);
      if (payload.error) console.error(payload.error);
    };
    const listener = (_event: Electron.IpcRendererEvent, payload: DesktopRuntimeEventPayload) => {
      if (subscriptionId === null) {
        queuedPayloads.push(payload);
        return;
      }
      deliver(payload);
    };
    ipcRenderer.on('runtime:event', listener);
    void ipcRenderer.invoke('runtime:subscribe', { threadId, sinceSeq }).then((id) => {
      const resolvedSubscriptionId = String(id);
      if (cancelled) {
        void ipcRenderer.invoke('runtime:unsubscribe', resolvedSubscriptionId);
        return;
      }
      subscriptionId = resolvedSubscriptionId;
      for (const payload of queuedPayloads.splice(0, queuedPayloads.length)) deliver(payload);
    }).catch((error: unknown) => {
      if (!cancelled) console.error(error);
    });
    return () => {
      cancelled = true;
      ipcRenderer.off('runtime:event', listener);
      if (subscriptionId) void ipcRenderer.invoke('runtime:unsubscribe', subscriptionId);
    };
  },
};

const desktop: SetsunaDesktopBridge['desktop'] = {
  createPluginUiDocument: (input) => ipcRenderer.invoke(PLUGIN_UI_DOCUMENT_CHANNELS.create, input),
  releasePluginUiDocument: (id) => ipcRenderer.invoke(PLUGIN_UI_DOCUMENT_CHANNELS.release, id),
  createSandboxDialogSession: (title) => ipcRenderer.invoke('desktop:create-sandbox-dialog-session', title),
  updateSandboxDialogSession: (id, title) => ipcRenderer.invoke('desktop:update-sandbox-dialog-session', id, title),
  releaseSandboxDialogSession: (id) => ipcRenderer.invoke('desktop:release-sandbox-dialog-session', id),
  platform: process.platform,
  whenReady: () => ipcRenderer.invoke('desktop:when-ready'),
  watchWorkspaceEntries,
  setInterfaceLanguage: (locale) => ipcRenderer.invoke('desktop:set-interface-language', locale),
  setActiveKeyboardShortcutBindings: (bindings) =>
    ipcRenderer.invoke('desktop:set-active-keyboard-shortcut-bindings', bindings),
  setKeyboardShortcutRecording: (recording) =>
    ipcRenderer.invoke('desktop:set-keyboard-shortcut-recording', recording),
  setScreenshotShortcuts: (shortcuts) => ipcRenderer.invoke('desktop:set-screenshot-shortcuts', shortcuts),
  onScreenshotShortcut(callback) {
    const listener = (_event: Electron.IpcRendererEvent, request: Parameters<typeof callback>[0]) => callback(request);
    ipcRenderer.on('desktop:screenshot-shortcut', listener);
    return () => ipcRenderer.off('desktop:screenshot-shortcut', listener);
  },
  onKeyboardShortcutInput(callback) {
    const listener = (
      _event: Electron.IpcRendererEvent,
      input: Parameters<typeof callback>[0],
    ) => callback(input);
    ipcRenderer.on('desktop:keyboard-shortcut-input', listener);
    return () => ipcRenderer.off('desktop:keyboard-shortcut-input', listener);
  },
  chooseDesignDirectory: () => ipcRenderer.invoke('desktop:choose-design-directory'),
  selectDirectory: (options) => ipcRenderer.invoke('desktop:select-directory', options ?? {}),
  captureScreenshot: (hideWindow) => ipcRenderer.invoke('desktop:capture-screenshot', hideWindow),
  getUserProfile: () => ipcRenderer.invoke('desktop:get-user-profile'),
  copyImageToClipboard: (input) => ipcRenderer.invoke('desktop:copy-image-to-clipboard', input),
  readImageAsset: (assetId) => ipcRenderer.invoke('desktop:read-image-asset', assetId),
  revealImageInFolder: (input) => ipcRenderer.invoke('desktop:reveal-image-in-folder', input),
  saveImageAs: (input) => ipcRenderer.invoke('desktop:save-image-as', input),
  saveDesignHtml: (input) => ipcRenderer.invoke('desktop:save-design-html', input),
  saveDesignSvg: (input) => ipcRenderer.invoke('desktop:save-design-svg', input),
  copyDesignText: (content) => ipcRenderer.invoke('desktop:copy-design-text', content),
  copyDesignLayers: (content) => ipcRenderer.invoke('desktop:copy-design-layers', content),
  readDesignLayers: () => ipcRenderer.invoke('desktop:read-design-layers'),
  pasteDesign: (acceptSvg) => ipcRenderer.invoke('desktop:paste-design', acceptSvg),
  saveConversationExport: (input) => ipcRenderer.invoke('desktop:save-conversation-export', input),
  prepareConversationExport: (input) => ipcRenderer.invoke('desktop:prepare-conversation-export', input),
  savePreparedConversationExport: (exportId) => ipcRenderer.invoke('desktop:save-prepared-conversation-export', exportId),
  openPath: (targetPath) => ipcRenderer.invoke('desktop:open-path', targetPath),
  revealPath: (targetPath) => ipcRenderer.invoke('desktop:reveal-path', targetPath),
  openWorkspaceDirectory: (workspaceRoot, directoryPath) =>
    ipcRenderer.invoke('desktop:open-workspace-directory', { workspaceRoot, directoryPath }),
  openWorkspaceFile: (workspaceRoot, filePath) =>
    ipcRenderer.invoke('desktop:open-workspace-file', { workspaceRoot, filePath }),
  startFileDrag: (input) => ipcRenderer.invoke('desktop:start-file-drag', input),
  resolveWorkspaceFileDrop: (workspaceRoot, file) => {
    const filePath = webUtils.getPathForFile(file);
    return filePath
      ? ipcRenderer.invoke('desktop:resolve-workspace-file-drop', { workspaceRoot, filePath })
      : Promise.resolve(null);
  },
  copyWorkspaceFilePath: (workspaceRoot, filePath) =>
    ipcRenderer.invoke('desktop:copy-workspace-file-path', { workspaceRoot, filePath }),
  copyWorkspaceFile: (file) => ipcRenderer.invoke('desktop:copy-workspace-file', file),
  revealWorkspaceFile: (workspaceRoot, filePath) =>
    ipcRenderer.invoke('desktop:reveal-workspace-file', { workspaceRoot, filePath }),
  createWorkspaceFilePreview: (workspaceRoot, filePath, options) =>
    ipcRenderer.invoke('desktop:create-workspace-file-preview', { workspaceRoot, filePath, htmlContent: options?.htmlContent, sandbox: options?.sandbox }),
  releaseWorkspaceFilePreview: (previewId) =>
    ipcRenderer.invoke('desktop:release-workspace-file-preview', previewId),
  readWorkspaceDocument: (workspaceRoot, filePath) =>
    ipcRenderer.invoke('desktop:read-workspace-document', { workspaceRoot, filePath }),
};

const dataRoot: SetsunaDesktopBridge['dataRoot'] = {
  getState: () => ipcRenderer.invoke('desktop-data-root:get-state'),
  getStorageUsage: (options) => ipcRenderer.invoke('desktop-data-root:storage-usage', options),
  clearStorage: (categories) => ipcRenderer.invoke('desktop-data-root:clear-storage', categories),
  scanTarget: (targetRoot) => ipcRenderer.invoke('desktop-data-root:scan-target', targetRoot),
  beginMigration: (planId) => ipcRenderer.invoke('desktop-data-root:begin-migration', planId),
  runMigration: () => ipcRenderer.invoke('desktop-data-root:run-migration'),
  cancelMigration: () => ipcRenderer.invoke('desktop-data-root:cancel-migration'),
  retryStartup: () => ipcRenderer.invoke('desktop-data-root:retry-startup'),
  restorePreviousRoot: () => ipcRenderer.invoke('desktop-data-root:restore-previous'),
  inspectRetainedBackup: (backupId) =>
    ipcRenderer.invoke('desktop-data-root:inspect-retained-backup', backupId),
  deleteRetainedBackup: (backupId) =>
    ipcRenderer.invoke('desktop-data-root:delete-retained-backup', backupId),
  dismissRetainedBackups: (backupIds) =>
    ipcRenderer.invoke('desktop-data-root:dismiss-retained-backups', backupIds),
  onStateChange(callback) {
    const listener = (
      _event: Electron.IpcRendererEvent,
      state: Parameters<typeof callback>[0],
    ) => callback(state);
    ipcRenderer.on('desktop-data-root:state-change', listener);
    return () => ipcRenderer.off('desktop-data-root:state-change', listener);
  },
};

const windowControls: SetsunaDesktopBridge['windowControls'] = {
  executeTextEdit: (command) => ipcRenderer.invoke('window-control:execute-text-edit', command),
  openThread: (threadId) => ipcRenderer.invoke('window-control:open-thread', threadId),
  getSessionContext: () => ipcRenderer.invoke('window-control:get-session-context'),
  minimize: () => ipcRenderer.invoke('window-control:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('window-control:toggle-maximize'),
  close: () => ipcRenderer.invoke('window-control:close'),
  getActivityPreferences: () => ipcRenderer.invoke('window-control:get-activity-preferences'),
  setActivityPreferences: (value) => ipcRenderer.invoke('window-control:set-activity-preferences', value),
  onNewChat: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('window-control:new-chat', listener);
    return () => ipcRenderer.off('window-control:new-chat', listener);
  },
  getCloseBehavior: () => ipcRenderer.invoke('window-control:get-close-behavior'),
  setCloseBehavior: (behavior) => ipcRenderer.invoke('window-control:set-close-behavior', behavior),
  setThemeMode: (mode) => ipcRenderer.invoke('window-control:set-theme-mode', mode),
  getState: () => ipcRenderer.invoke('window-control:get-state'),
  onStateChange(callback): () => void {
    const listener = (_event: Electron.IpcRendererEvent, state: Parameters<typeof callback>[0]) => callback(state);
    ipcRenderer.on('window-control:state-change', listener);
    return () => ipcRenderer.off('window-control:state-change', listener);
  },
  setTitlebarScale: (scale) => ipcRenderer.invoke('window-control:set-titlebar-scale', { scale }),
};

const links: SetsunaDesktopBridge['links'] = {
  openExternal: (url) => ipcRenderer.invoke('desktop:open-external', url),
};

const hostBridge: SetsunaDesktopBridge = {
  dataRoot,
  desktop,
  links,
  runtime,
  windowControls,
};
const bridge = composeBuiltinPreloadBridge(hostBridge);
contextBridge.exposeInMainWorld('setsunaDesktop', bridge);
