import { MAX_DESKTOP_IMAGE_BYTES, runtimeText, type RuntimeInterfaceLanguage, type ScreenshotOutput } from '@setsuna-desktop/contracts';
import { app, BrowserWindow, type BrowserWindowConstructorOptions, type Rectangle, type WebContents } from 'electron';
import path from 'node:path';
import { isArrayBuffer } from 'node:util/types';
import { registerWindowKeyboardShortcuts } from '../window/keyboard-shortcuts.js';

export type ScreenshotSelection = { action: ScreenshotOutput; png: Uint8Array };
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
export const screenshotPage = () => path.join(app.getAppPath(), 'dist', 'electron', 'screenshot', 'index.html');

export function createScreenshotWindow(options: BrowserWindowConstructorOptions) {
  const window = new BrowserWindow({
    ...options, show: false, frame: false, skipTaskbar: true, autoHideMenuBar: true, roundedCorners: false,
    webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'screenshot-editor',
      preload: path.join(app.getAppPath(), 'dist', 'electron', 'preload', 'screenshot-editor.cjs'),
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  return window;
}

export function createScreenshotPanel(bounds: Rectangle) {
  const panel = createScreenshotWindow({
    ...bounds, hasShadow: false, acceptFirstMouse: true, enableLargerThanScreen: true,
    resizable: false, fullscreenable: false, transparent: true, backgroundColor: '#00000000',
    // The standard Windows frame animates even a transparent, frameless window across the desktop.
    ...(process.platform === 'darwin' ? { type: 'panel' } : { thickFrame: false }),
  });
  // Both phases wait for painted frames. An inactive picker must receive them at interactive speed.
  panel.webContents.backgroundThrottling = false;
  if (process.platform === 'darwin') {
    panel.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  }
  // The translucent mask can shade the Dock or taskbar without switching Spaces or hiding system UI.
  panel.setAlwaysOnTop(true, 'pop-up-menu');
  return panel;
}

export function enableEditorShortcuts(contents: WebContents) {
  registerWindowKeyboardShortcuts(contents).setActiveBindings([
    'Control+KeyZ', 'Control+Shift+KeyZ', 'Control+KeyY', 'Control+KeyC', 'Control+KeyS',
    'Meta+KeyZ', 'Shift+Meta+KeyZ', 'Meta+KeyY', 'Meta+KeyC', 'Meta+KeyS',
  ]);
}

export function screenshotResult(action: unknown, png: unknown, language: RuntimeInterfaceLanguage): ScreenshotSelection {
  const t = runtimeText(language);
  const bytes = isArrayBuffer(png) ? Buffer.from(png) : null;
  if ((action !== 'attach' && action !== 'copy' && action !== 'pin' && action !== 'save') ||
      !bytes || !bytes.subarray(0, pngSignature.length).equals(pngSignature)) {
    throw new Error(t('Could not export screenshot.', '无法导出截图。'));
  }
  if (action === 'attach' && bytes.length > MAX_DESKTOP_IMAGE_BYTES) {
    throw new Error(t('Screenshot is too large to attach. Select a smaller area.', '截图超过附件大小限制，请缩小选区。'));
  }
  return { action, png: bytes };
}
