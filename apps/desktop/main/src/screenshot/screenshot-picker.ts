import { runtimeText, type RuntimeInterfaceLanguage, type ScreenshotPick } from '@setsuna-desktop/contracts';
import { clipboard, globalShortcut, screen, type BrowserWindow, type Rectangle } from 'electron';
import { createScreenshotPanel, enableEditorShortcuts, screenshotPage, screenshotResult, type ScreenshotSelection } from './screenshot-editor.js';
import { captureDisplays, captureWindow } from './screenshot-source.js';
import { readWindowBounds, windowsOnDisplay, type VisibleWindow } from './window-bounds.js';

function resolvePick(pick: ScreenshotPick, targets: VisibleWindow[], bounds: Rectangle, view: Rectangle) {
  if (!pick || typeof pick !== 'object') return;
  if ('windowIndex' in pick) {
    const index = pick.windowIndex;
    const target = Number.isInteger(index) && targets[index];
    if (!target) return;
    const fits = target.x >= 0 && target.y >= 0 && target.x + target.width <= bounds.width && target.y + target.height <= bounds.height;
    const overlaps = targets.slice(0, index).some(w => w.x < target.x + target.width && target.x < w.x + w.width &&
      w.y < target.y + target.height && target.y < w.y + w.height);
    // A fully visible window is already in the frozen display at native resolution.
    return { area: target, windowId: fits && !overlaps ? undefined : target.id };
  } else if (pick.area) {
    const { width, height } = pick.area;
    const x = pick.area.x + view.x - bounds.x, y = pick.area.y + view.y - bounds.y;
    if ([x, y, width, height].every(Number.isInteger) && x >= 0 && y >= 0 && width > 0 && height > 0 &&
        x + width <= bounds.width && y + height <= bounds.height) return { area: { x, y, width, height }, windowId: undefined };
  }
}

// Keep the capture at its desktop position. A window straddling monitors can be fitted onto the selected display.
function imagePosition(area: Rectangle, bounds: Rectangle, view: Rectangle): Rectangle {
  const scale = Math.min(1, view.width / area.width, view.height / area.height);
  const width = Math.max(1, Math.round(area.width * scale)), height = Math.max(1, Math.round(area.height * scale));
  return { width, height,
    x: Math.max(0, Math.min(area.x + bounds.x - view.x, view.width - width)),
    y: Math.max(0, Math.min(area.y + bounds.y - view.y, view.height - height)),
  };
}

function visibleArea(area: Rectangle, display: Rectangle): Rectangle {
  const x = Math.max(0, area.x), y = Math.max(0, area.y);
  return { x, y, width: Math.min(display.width, area.x + area.width) - x,
    height: Math.min(display.height, area.y + area.height) - y };
}

export async function pickScreenshot(language: RuntimeInterfaceLanguage, signal: AbortSignal): Promise<ScreenshotSelection | null> {
  const t = runtimeText(language);
  const displays = screen.getAllDisplays();
  signal.throwIfAborted();
  // Load the hidden panels while sampling. Every display must be clean before any panel is revealed.
  const desktop = Promise.all([
    captureDisplays(displays, language, signal),
    readWindowBounds(signal).catch((error: unknown) => {
      signal.throwIfAborted();
      console.warn('[screenshot] Window bounds unavailable, using area selection.', error instanceof Error ? error.name : 'Error');
      return [];
    }),
  ]);
  const panels = new Map<number, BrowserWindow>();
  const keys = new Set<string>();
  const releaseKeys = () => { for (const key of keys) globalShortcut.unregister(key); keys.clear(); };
  let active: BrowserWindow | undefined;
  let timer: NodeJS.Timeout | undefined;
  let cancel = () => {};
  // Windows also sends empty metric updates and taskbar work-area changes when a panel opens.
  const displayChanged = (_event: Electron.Event, _display: Electron.Display, metrics: string[]) => {
    if (metrics.some(metric => metric === 'bounds' || metric === 'scaleFactor' || metric === 'rotation')) cancel();
  };
  let reveal = () => {};
  const shown = new Promise<void>(resolve => { reveal = resolve; });
  let finished = false;
  try {
    return await new Promise<ScreenshotSelection | null>((resolve, reject) => {
      cancel = () => resolve(null);
      const register = (key: string, action: () => void) => {
        if (!globalShortcut.isRegistered(key) && globalShortcut.register(key, action)) keys.add(key);
      };
      const copyUnderCursor = () => {
        if (active) return;
        const p = screen.getCursorScreenPoint();
        const panel = panels.get(screen.getDisplayNearestPoint(p).id);
        if (!panel || panel.isDestroyed()) return;
        const view = panel.getContentBounds();
        panel.webContents.send('screenshot-picker:copy', { x: p.x - view.x, y: p.y - view.y });
      };
      signal.addEventListener('abort', cancel, { once: true });
      screen.on('display-removed', cancel);
      screen.on('display-metrics-changed', displayChanged);
      const timedOut = () => reject(new Error(t('Screenshot timed out.', '启动截图超时。')));
      void desktop.then(() => { if (!finished) timer = setTimeout(timedOut, 15_000); }, reject);
      let ready = 0;
      for (const display of displays) {
        const { bounds } = display;
        let targets: VisibleWindow[] = [];
        const panel = createScreenshotPanel(bounds);
        panels.set(display.id, panel);
        const contents = panel.webContents;
        panel.once('closed', cancel);
        contents.once('render-process-gone', cancel);
        contents.ipc.handleOnce('screenshot-picker:load', async (event) => {
          if (event.senderFrame !== contents.mainFrame) return null;
          const [, windows] = await desktop;
          if (signal.aborted || panel.isDestroyed()) return null;
          targets = windowsOnDisplay(windows, display);
          const view = panel.getContentBounds(), cursor = screen.getCursorScreenPoint();
          const x = bounds.x - view.x, y = bounds.y - view.y;
          return { language, display: { ...bounds, x, y },
            windows: targets.map(w => ({ x: w.x + x, y: w.y + y, width: w.width, height: w.height })),
            cursor: { x: cursor.x - view.x, y: cursor.y - view.y } };
        });
        contents.ipc.handleOnce('screenshot-picker:image', async (event) => {
          if (event.senderFrame !== contents.mainFrame) return null;
          const [images] = await desktop;
          if (signal.aborted || panel.isDestroyed()) return null;
          const image = images.get(display.id)!();
          images.delete(display.id);
          return image;
        });
        contents.ipc.handleOnce('screenshot-picker:ready', (event) => {
          if (event.senderFrame !== contents.mainFrame) return;
          if (++ready !== displays.length) return shown;
          clearTimeout(timer);
          register('Escape', cancel);
          register('C', copyUnderCursor);
          const current = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id;
          for (const [id, picker] of panels) {
            if (keys.size === 2) picker.setFocusable(false);
            if (keys.size === 2 || id !== current) picker.showInactive();
            else picker.show();
          }
          reveal();
        });
        contents.ipc.handle('screenshot-picker:copy-color', (event, hex: unknown) => {
          if (active || event.senderFrame !== contents.mainFrame || typeof hex !== 'string' || !/^#[0-9A-F]{6}$/u.test(hex)) return false;
          clipboard.writeText(hex);
          return clipboard.readText() === hex;
        });
        contents.ipc.handle('screenshot-picker:choose', async (event, pick: ScreenshotPick) => {
          if (active || signal.aborted || event.senderFrame !== contents.mainFrame) return null;
          const view = panel.getContentBounds();
          const target = resolvePick(pick, targets, bounds, view);
          if (!target) return null;
          active = panel;
          for (const other of panels.values()) if (other !== panel) other.webContents.send('screenshot-picker:lock');
          try {
            const png = target.windowId && await captureWindow(display, target.area, target.windowId, language, signal);
            if (signal.aborted || panel.isDestroyed()) return null;
            timer = setTimeout(timedOut, 15_000);
            return png ? { png, imageBounds: imagePosition(target.area, bounds, view) } : { area: visibleArea(target.area, bounds) };
          } catch (error) { reject(error); return null; }
        });
        contents.ipc.once('screenshot-editor:ready', (event) => {
          if (active !== panel || event.senderFrame !== contents.mainFrame) return;
          clearTimeout(timer);
          releaseKeys();
          enableEditorShortcuts(contents);
          panel.setFocusable(true);
          if (process.platform === 'win32') panel.focus();
          else panel.show();
        });
        contents.ipc.on('screenshot-editor:finish', (event, action: unknown, png: unknown) => {
          if (event.senderFrame !== contents.mainFrame) return;
          if (action === 'cancel') { cancel(); return; }
          if (active !== panel && action !== 'error') return;
          try { resolve(screenshotResult(action, png, language)); } catch (error) { reject(error); }
        });
        void panel.loadFile(screenshotPage(), { hash: 'pick' }).catch(reject);
      }
    });
  } finally {
    finished = true;
    reveal();
    clearTimeout(timer);
    releaseKeys();
    signal.removeEventListener('abort', cancel);
    screen.off('display-removed', cancel);
    screen.off('display-metrics-changed', displayChanged);
    for (const panel of panels.values()) if (!panel.isDestroyed()) panel.destroy();
  }
}
