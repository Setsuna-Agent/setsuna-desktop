import { runtimeText, type RuntimeInterfaceLanguage, type ScreenshotDisplayImage } from '@setsuna-desktop/contracts';
import { desktopCapturer, systemPreferences, type Display, type Rectangle, type Size } from 'electron';
import { setTimeout as delay } from 'node:timers/promises';
import { displayPixelBounds } from './window-bounds.js';
import { readWindowsDisplay, readWindowsWindow } from './windows-snapshot.js';

async function sources(type: 'screen' | 'window', thumbnailSize: Size, language: RuntimeInterfaceLanguage, signal: AbortSignal) {
  const t = runtimeText(language);
  const timeout = new AbortController();
  try {
    signal.throwIfAborted();
    const items = await Promise.race([
      desktopCapturer.getSources({ types: [type], thumbnailSize, fetchWindowIcons: false }),
      delay(30_000, undefined, { signal: AbortSignal.any([signal, timeout.signal]) }).then(() => {
        throw new Error(t('Screenshot timed out.', '启动截图超时。'));
      }),
    ]);
    signal.throwIfAborted();
    if (!items.length) throw new Error(t('Could not capture the selection.', '无法截取所选区域。'));
    return items;
  } catch (error) {
    if (!signal.aborted && process.platform === 'darwin' && ['denied', 'restricted'].includes(systemPreferences.getMediaAccessStatus('screen'))) {
      throw new Error(t('Allow screen recording for Setsuna Desktop in System Settings, then try again.',
        '请在系统设置中允许 Setsuna Desktop 录制屏幕，然后重试。'));
    }
    throw error;
  } finally { timeout.abort(); }
}

export async function captureDisplays(displays: Display[], language: RuntimeInterfaceLanguage, signal: AbortSignal) {
  const unavailable = runtimeText(language)('Could not capture this display.', '无法截取当前显示器。');
  if (!displays.length) throw new Error(unavailable);
  // getSources fits every display into one requested size. Only share a capture between displays with the same backing resolution.
  const bySize = new Map<string, ReturnType<typeof sources>>();
  const images = await Promise.all(displays.map(async (display) => {
    if (process.platform === 'win32') {
      try {
        const bitmap = await readWindowsDisplay(displayPixelBounds(display), signal);
        return [display.id, () => ({ type: 'image/bmp' as const, data: imageBytes(bitmap) })] as const;
      } catch {
        signal.throwIfAborted();
        throw new Error(unavailable);
      }
    }
    const size = pixelSize(display.bounds, display.scaleFactor);
    const key = `${size.width}x${size.height}`;
    let capture = bySize.get(key);
    if (!capture) {
      capture = sources('screen', size, language, signal);
      bySize.set(key, capture);
    }
    const frames = await capture;
    const frame = frames.find(s => s.display_id === String(display.id))
      ?? (displays.length === 1 && frames.length === 1 && !frames[0].display_id ? frames[0] : undefined);
    if (!frame || frame.thumbnail.isEmpty()) throw new Error(unavailable);
    return [display.id, () => ({ type: 'image/png' as const, data: imageBytes(frame.thumbnail.toPNG()) })] as const;
  }));
  return new Map<number, () => ScreenshotDisplayImage>(images);
}

function pixelSize(area: Size, scaleFactor: number): Size {
  return { width: Math.round(area.width * scaleFactor), height: Math.round(area.height * scaleFactor) };
}

function imageBytes(bytes: Buffer): ArrayBuffer {
  // Large frames already own a full buffer. Only copy slices so IPC cannot expose adjacent bytes.
  if (bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) return bytes.buffer;
  return Uint8Array.from(bytes).buffer;
}

export async function captureWindow(display: Display, area: Rectangle, windowId: string,
  language: RuntimeInterfaceLanguage, signal: AbortSignal) {
  try {
    const size = pixelSize(area, display.scaleFactor);
    if (process.platform === 'win32') {
      const png = await readWindowsWindow(windowId, size, signal);
      return png.length ? imageBytes(png) : null;
    }
    const frames = await sources('window', size, language, signal);
    const window = frames.find(s => s.id.split(':')[1] === windowId);
    if (window && !window.thumbnail.isEmpty()) return imageBytes(window.thumbnail.toPNG());
  } catch {
    signal.throwIfAborted();
  }
  // Some floating panels and recently closed windows only exist in the original display capture.
  return null;
}
