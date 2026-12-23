import type { RuntimeInterfaceLanguage } from '@setsuna-desktop/contracts';
import { nativeImage, screen, type BrowserWindow } from 'electron';
import { createScreenshotWindow, screenshotPage } from './screenshot-editor.js';

const isScreenCoordinate = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= -0x80000000 && value <= 0x7fffffff;

export async function pinScreenshot(owner: BrowserWindow | null, png: Uint8Array, language: RuntimeInterfaceLanguage) {
  const display = owner ? screen.getDisplayMatching(owner.getBounds()) : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const { workArea } = display;
  const size = nativeImage.createFromBuffer(Buffer.from(png)).getSize();
  const scale = Math.min(1 / display.scaleFactor, workArea.width / size.width, workArea.height / size.height);
  const width = Math.max(1, Math.round(size.width * scale));
  const height = Math.max(1, Math.round(size.height * scale));
  const pin = createScreenshotWindow({
    width, height, x: workArea.x + Math.round((workArea.width - width) / 2),
    y: workArea.y + Math.round((workArea.height - height) / 2),
    alwaysOnTop: true, transparent: true, hasShadow: false, resizable: false, useContentSize: true, acceptFirstMouse: true,
  });
  const close = () => { if (!pin.isDestroyed()) pin.destroy(); };
  owner?.once('closed', close);
  pin.once('closed', () => owner?.off('closed', close));
  const contents = pin.webContents;
  contents.once('render-process-gone', close);
  contents.ipc.handleOnce('screenshot-editor:load', (event) =>
    event.senderFrame === contents.mainFrame ? { png: Uint8Array.from(png).buffer, language } : null);
  contents.ipc.on('screenshot-pin:move', (event, x: unknown, y: unknown) => {
    if (event.senderFrame === contents.mainFrame && isScreenCoordinate(x) && isScreenCoordinate(y)) pin.setPosition(x, y);
  });
  contents.ipc.once('screenshot-editor:ready', () => pin.showInactive());
  contents.ipc.once('screenshot-editor:finish', close);
  try {
    await pin.loadFile(screenshotPage(), { hash: 'pin' });
  } catch (error) {
    close();
    if (!owner?.isDestroyed()) throw error;
  }
}
