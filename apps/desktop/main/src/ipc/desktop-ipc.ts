import type { DesktopUserProfile, RuntimeInterfaceLanguage } from '@setsuna-desktop/contracts';
import { clipboard, dialog, ipcMain, nativeImage, shell, type OpenDialogOptions } from 'electron';
import { hostname, userInfo } from 'node:os';
import path from 'node:path';
import type { DesktopNativeBridgeServer } from '../runtime/native-bridge-server.js';
import { normalizeNativeInterfaceLanguage } from '../i18n/native-messages.js';
import { registerWindowKeyboardShortcuts } from '../window/keyboard-shortcuts.js';
import type { ScreenshotShortcuts } from '../screenshot/screenshot-shortcuts.js';
import {
  copyWorkspaceFilePath,
  createWorkspaceFilePreviewUrl,
  openWorkspaceDirectoryInFileManager,
  openWorkspaceFileWithDefaultApp,
  revealLocalPathInFolder,
  revealWorkspaceFileInFolder,
} from '../workspace/file-opening.js';
import { copyChatImage, readGeneratedImageAsset, revealChatImage, saveChatImage, type AttachmentImageReader } from '../workspace/generated-image-actions.js';
import { writeImageToClipboard } from '../workspace/image-clipboard.js';
import { copyWorkspaceFile, writeFileToClipboard, type ResolveWorkspaceRoot } from '../workspace/file-clipboard.js';
import { desktopWindows } from '../window/registry.js';
import { isDesktopRendererSender } from './sender.js';
import { registerWorkspaceEntryWatchIpc } from './workspace-entry-watch-ipc.js';
import { registerPluginUiDocumentIpc } from './plugin-ui-document-ipc.js';
import { registerFileDragIpc } from './file-drag-ipc.js';
import { readWorkspaceDocument } from '../workspace/document-preview.js';
import { registerConversationExportIpc } from './conversation-export-ipc.js';
import { desktopDataLayout } from '../data-root/layout.js';
import { registerDesignOutputIpc } from './design-output-ipc.js';

type DesktopIpcOptions = {
  nativeBridge: DesktopNativeBridgeServer;
  screenshotShortcuts?: Promise<ScreenshotShortcuts>;
  readAttachmentImage: AttachmentImageReader;
  resolveWorkspaceRoot: ResolveWorkspaceRoot;
  onActiveKeyboardShortcutBindingsChange: (bindings: readonly string[], senderId: number) => void;
  onInterfaceLanguageChange: (locale: RuntimeInterfaceLanguage) => void;
  interfaceLanguage: () => RuntimeInterfaceLanguage;
  userDataPath: string;
};

export function registerDesktopIpc({
  nativeBridge,
  screenshotShortcuts,
  readAttachmentImage,
  resolveWorkspaceRoot,
  onActiveKeyboardShortcutBindingsChange,
  onInterfaceLanguageChange,
  interfaceLanguage,
  userDataPath,
}: DesktopIpcOptions): void {
  const channels = [
    'desktop:create-sandbox-dialog-session',
    'desktop:update-sandbox-dialog-session',
    'desktop:release-sandbox-dialog-session',
    'desktop:set-active-keyboard-shortcut-bindings',
    'desktop:set-interface-language',
    'desktop:set-keyboard-shortcut-recording',
    'desktop:select-directory',
    'desktop:set-screenshot-shortcuts',
    'desktop:capture-screenshot',
    'desktop:get-user-profile',
    'desktop:open-external',
    'desktop:copy-image-to-clipboard',
    'desktop:read-image-asset',
    'desktop:reveal-image-in-folder',
    'desktop:save-image-as',
    'desktop:open-path',
    'desktop:reveal-path',
    'desktop:open-workspace-directory',
    'desktop:open-workspace-file',
    'desktop:copy-workspace-file-path',
    'desktop:copy-workspace-file',
    'desktop:reveal-workspace-file',
    'desktop:create-workspace-file-preview',
    'desktop:release-workspace-file-preview',
    'desktop:read-workspace-document',
  ];
  for (const channel of channels) ipcMain.removeHandler(channel);
  const keyboards = new Map<number, ReturnType<typeof registerWindowKeyboardShortcuts>>();
  desktopWindows.onWindowAdded((window) => {
    const senderId = window.webContents.id;
    keyboards.set(senderId, registerWindowKeyboardShortcuts(window.webContents));
    return () => keyboards.delete(senderId);
  });
  registerWorkspaceEntryWatchIpc();
  registerConversationExportIpc();
  registerDesignOutputIpc(desktopDataLayout(userDataPath).runtimeRoot);
  registerFileDragIpc(userDataPath, readAttachmentImage);
  registerPluginUiDocumentIpc(interfaceLanguage);

  ipcMain.handle('desktop:create-sandbox-dialog-session', (event, title: unknown) => {
    const owner = desktopWindows.get(event.sender.id);
    if (!owner || event.senderFrame !== event.sender.mainFrame) throw new Error('Desktop renderer is unavailable.');
    if (typeof title !== 'string') throw new Error('Dialog title is required.');
    return nativeBridge.registerSandboxDialogSession(owner, title);
  });
  ipcMain.handle('desktop:release-sandbox-dialog-session', (event, id: unknown) => {
    if (!isDesktopRendererSender(event.sender) || event.senderFrame !== event.sender.mainFrame) return;
    if (typeof id === 'string') nativeBridge.releaseSandboxDialogSession(event.sender.id, id);
  });
  ipcMain.handle('desktop:update-sandbox-dialog-session', (event, id: unknown, title: unknown) => {
    if (!isDesktopRendererSender(event.sender) || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('Desktop renderer is unavailable.');
    }
    if (typeof id !== 'string' || typeof title !== 'string') throw new Error('Dialog session and title are required.');
    nativeBridge.updateSandboxDialogSession(event.sender.id, id, title);
  });

  ipcMain.handle('desktop:set-active-keyboard-shortcut-bindings', (event, value) => {
    if (!isDesktopRendererSender(event.sender)) return false;
    const bindings = Array.isArray(value)
      ? [...new Set(value.filter((item): item is string => typeof item === 'string' && item.length <= 80))].slice(0, 256)
      : [];
    keyboards.get(event.sender.id)?.setActiveBindings(bindings);
    onActiveKeyboardShortcutBindingsChange(bindings, event.sender.id);
    return true;
  });

  ipcMain.handle('desktop:set-interface-language', (event, value) => {
    if (!isDesktopRendererSender(event.sender)) return false;
    const locale = normalizeNativeInterfaceLanguage(value);
    if (!locale) return false;
    onInterfaceLanguageChange(locale);
    return true;
  });
  ipcMain.handle('desktop:set-keyboard-shortcut-recording', (event, value) => {
    if (!isDesktopRendererSender(event.sender)) return false;
    // Native application-menu accelerators (for example Command+Q) must not win
    // while the renderer is inspecting a candidate shortcut.
    keyboards.get(event.sender.id)?.setRecording(Boolean(value));
    return true;
  });
  ipcMain.handle('desktop:select-directory', async (event, input) => {
    if (!isDesktopRendererSender(event.sender)) return null;
    const options: OpenDialogOptions = {
      title: String(input?.title || '选择项目目录'),
      properties: ['openDirectory', 'createDirectory'],
    };
    const result = await dialog.showOpenDialog(desktopWindows.get(event.sender.id)!, options);
    return result.canceled ? null : result.filePaths[0] ?? null;
  });
  ipcMain.handle('desktop:get-user-profile', async () => getDesktopUserProfile());
  ipcMain.handle('desktop:set-screenshot-shortcuts', async (event, value: unknown) => {
    const owner = desktopWindows.get(event.sender.id);
    if (!owner || event.senderFrame !== event.sender.mainFrame || !screenshotShortcuts) {
      throw new Error('Desktop renderer is unavailable.');
    }
    const shortcuts = await screenshotShortcuts;
    if (owner.isDestroyed() || event.senderFrame !== event.sender.mainFrame) return [];
    return shortcuts.update(owner, value);
  });
  ipcMain.handle('desktop:capture-screenshot', async (event, hideWindow: unknown) => {
    const owner = desktopWindows.get(event.sender.id);
    if (!owner || event.senderFrame !== event.sender.mainFrame || typeof hideWindow !== 'boolean') {
      return { ok: false, error: 'Invalid desktop screenshot request.' };
    }
    const { captureScreenshot } = await import('../screenshot/capture-screenshot.js');
    return captureScreenshot(owner, hideWindow, interfaceLanguage());
  });
  ipcMain.handle('desktop:open-external', async (_event, url) => {
    await shell.openExternal(String(url ?? ''));
    return true;
  });
  ipcMain.handle('desktop:copy-image-to-clipboard', async (event, input) => {
    if (!isDesktopRendererSender(event.sender)) return { ok: false, error: 'Desktop renderer is unavailable.' };
    return copyChatImage(
      userDataPath,
      input,
      (value) => nativeImage.createFromDataURL(value),
      (value) => nativeImage.createFromPath(value),
      (image) => writeImageToClipboard(image, clipboard),
      readAttachmentImage,
    );
  });
  ipcMain.handle('desktop:read-image-asset', async (event, assetId) => {
    if (!isDesktopRendererSender(event.sender)) return { ok: false, error: 'Desktop renderer is unavailable.' };
    return readGeneratedImageAsset(userDataPath, assetId);
  });
  ipcMain.handle('desktop:reveal-image-in-folder', async (event, input) => {
    if (!isDesktopRendererSender(event.sender)) return { ok: false, error: 'Desktop renderer is unavailable.' };
    return revealChatImage(userDataPath, input, (targetPath) => shell.showItemInFolder(targetPath), readAttachmentImage);
  });
  ipcMain.handle('desktop:save-image-as', async (event, input) => {
    const owner = desktopWindows.get(event.sender.id);
    if (!owner || event.senderFrame !== event.sender.mainFrame) return { ok: false, error: 'Desktop renderer is unavailable.' };
    return saveChatImage(userDataPath, input, async (name, extension) => {
      const result = await dialog.showSaveDialog(owner, {
        defaultPath: name, filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
      });
      return result.canceled ? null : result.filePath ?? null;
    }, readAttachmentImage);
  });
  ipcMain.handle('desktop:open-path', async (_event, targetPath) => {
    const localPath = String(targetPath ?? '').trim();
    if (!localPath) return { ok: false, error: 'Path is empty.' };
    if (!path.isAbsolute(localPath)) return { ok: false, error: 'Only absolute local paths can be opened.' };
    try {
      const error = await shell.openPath(localPath);
      return error ? { ok: false, error } : { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Failed to open path.' };
    }
  });
  ipcMain.handle('desktop:reveal-path', async (event, targetPath) => {
    if (!isDesktopRendererSender(event.sender) || event.senderFrame !== event.sender.mainFrame) {
      return { ok: false, error: 'Desktop renderer is unavailable.' };
    }
    return revealLocalPathInFolder(targetPath, (localPath) => shell.showItemInFolder(localPath));
  });
  ipcMain.handle('desktop:open-workspace-file', async (_event, input) => openWorkspaceFileWithDefaultApp(
    input?.workspaceRoot,
    input?.filePath,
    (targetPath) => shell.openPath(targetPath),
  ));
  ipcMain.handle('desktop:open-workspace-directory', async (_event, input) => openWorkspaceDirectoryInFileManager(
    input?.workspaceRoot,
    input?.directoryPath,
    (targetPath) => shell.openPath(targetPath),
  ));
  ipcMain.handle('desktop:copy-workspace-file-path', async (event, input) => {
    if (!isDesktopRendererSender(event.sender)) return { ok: false, error: 'Desktop renderer is unavailable.' };
    return copyWorkspaceFilePath(input?.workspaceRoot, input?.filePath, (targetPath) => clipboard.writeText(targetPath));
  });
  ipcMain.handle('desktop:copy-workspace-file', (event, input) => {
    if (!isDesktopRendererSender(event.sender) || event.senderFrame !== event.sender.mainFrame) {
      return { ok: false, error: 'Desktop renderer is unavailable.' };
    }
    return copyWorkspaceFile(input, resolveWorkspaceRoot, (target) => writeFileToClipboard(target, clipboard));
  });
  ipcMain.handle('desktop:reveal-workspace-file', async (event, input) => {
    if (!isDesktopRendererSender(event.sender)) return { ok: false, error: 'Desktop renderer is unavailable.' };
    return revealWorkspaceFileInFolder(input?.workspaceRoot, input?.filePath, (targetPath) => shell.showItemInFolder(targetPath));
  });
  ipcMain.handle('desktop:create-workspace-file-preview', async (event, input) => {
    if (!isDesktopRendererSender(event.sender) || event.senderFrame !== event.sender.mainFrame) {
      return { ok: false, error: 'Desktop renderer is unavailable.' };
    }
    return createWorkspaceFilePreviewUrl(
      input?.workspaceRoot,
      input?.filePath,
      (preview) => nativeBridge.registerManagedFilePreview(preview),
      { htmlContent: input?.htmlContent, sandbox: input?.sandbox },
    );
  });
  ipcMain.handle('desktop:release-workspace-file-preview', (event, previewId: unknown) => {
    if (!isDesktopRendererSender(event.sender) || event.senderFrame !== event.sender.mainFrame
      || typeof previewId !== 'string') return false;
    return nativeBridge.releaseFilePreview(previewId);
  });
  ipcMain.handle('desktop:read-workspace-document', (event, input) => {
    if (!isDesktopRendererSender(event.sender) || event.senderFrame !== event.sender.mainFrame) {
      return { ok: false, error: 'Desktop renderer is unavailable.' };
    }
    return readWorkspaceDocument(input?.workspaceRoot, input?.filePath);
  });
}

function getDesktopUserProfile(): DesktopUserProfile {
  const info = userInfo();
  const username = info.username || 'local';
  return {
    username,
    displayName: username,
    homeDir: info.homedir || null,
    shell: info.shell || null,
    hostName: hostname() || null,
  };
}
