import { runtimeText, type RuntimeInterfaceLanguage } from '@setsuna-desktop/contracts';
import { desktopCapturer, systemPreferences, type Display, type NativeImage, type Rectangle, type Size } from 'electron';
import { setTimeout as delay } from 'node:timers/promises';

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
    return [display.id, frame.thumbnail] as const;
  }));
  return new Map(images);
}

function pixelSize(area: Size, scaleFactor: number): Size {
  return { width: Math.round(area.width * scaleFactor), height: Math.round(area.height * scaleFactor) };
}

export const pngBytes = (image: NativeImage) => Uint8Array.from(image.toPNG()).buffer;

export async function captureWindow(display: Display, area: Rectangle, windowId: string,
  language: RuntimeInterfaceLanguage, signal: AbortSignal) {
  try {
    const frames = await sources('window', pixelSize(area, display.scaleFactor), language, signal);
    const window = frames.find(s => s.id.split(':')[1] === windowId);
    if (window && !window.thumbnail.isEmpty()) return pngBytes(window.thumbnail);
  } catch {
    signal.throwIfAborted();
  }
  // Some floating panels and recently closed windows only exist in the original display capture.
  return null;
}
