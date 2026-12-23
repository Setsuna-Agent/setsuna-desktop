import { runtimeText, type DesktopImageDataResult, type RuntimeInterfaceLanguage } from '@setsuna-desktop/contracts';
import { clipboard, dialog, nativeImage, type BrowserWindow } from 'electron';
import { writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { pinScreenshot } from './pinned-screenshot.js';
import { pickScreenshot } from './screenshot-picker.js';
import { writeImageToClipboard } from '../workspace/image-clipboard.js';
import { revealDesktopWindow } from '../window/tray.js';

let capturing = false;

export async function captureScreenshot(
  owner: BrowserWindow | null, hideWindow: boolean, language: RuntimeInterfaceLanguage,
): Promise<DesktopImageDataResult | null> {
  // All chat windows share the desktop. A second command must not capture an open editor.
  if (capturing || owner?.isDestroyed()) return null;
  capturing = true;
  try {
    const foreground = owner?.isFocused();
    const selection = await selectScreenshot(owner, hideWindow, language);
    if (!selection || owner?.isDestroyed()) return null;
    if (selection.action === 'attach') {
      if (owner && !foreground) revealDesktopWindow(owner);
      return { ok: true, type: 'image/png', data: selection.png };
    }
    if (selection.action === 'pin') {
      await pinScreenshot(owner, selection.png, language);
      return null;
    }
    if (selection.action === 'copy') {
      await writeImageToClipboard(nativeImage.createFromBuffer(Buffer.from(selection.png)), clipboard);
      return null;
    }
    const options = {
      defaultPath: `Screenshot-${Date.now()}.png`, filters: [{ name: 'PNG', extensions: ['png'] }],
    };
    const destination = owner && foreground
      ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options);
    if (!destination.canceled && destination.filePath) await writeFile(destination.filePath, selection.png);
    return null;
  } catch (error) {
    const t = runtimeText(language);
    return { ok: false, error: error instanceof Error ? error.message : t('Screenshot failed.', '截图失败。') };
  } finally {
    capturing = false;
  }
}

async function selectScreenshot(owner: BrowserWindow | null, hideWindow: boolean, language: RuntimeInterfaceLanguage) {
  const requester = owner?.webContents;
  const controller = new AbortController();
  const { signal } = controller;
  const abort = () => controller.abort();
  owner?.once('closed', abort);
  requester?.once('render-process-gone', abort);
  // Restore only the window we hid, and preserve background focus for non-draft actions.
  const hidden = hideWindow && owner?.isVisible() && !owner.isMinimized() ? owner : null;
  const focused = hidden?.isFocused();
  try {
    if (hidden) {
      hidden.hide();
      // The Windows sampler waits for DWM to compose the hide before it reads any pixels.
      if (process.platform !== 'win32') await delay(250, undefined, { signal });
    }
    return await pickScreenshot(language, signal);
  } catch (error) {
    if (signal.aborted) return null;
    throw error;
  } finally {
    owner?.off('closed', abort);
    requester?.off('render-process-gone', abort);
    controller.abort();
    if (hidden && !hidden.isDestroyed()) {
      if (focused) hidden.show();
      else hidden.showInactive();
    }
  }
}
