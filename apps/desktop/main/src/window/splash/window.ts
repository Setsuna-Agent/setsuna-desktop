import { STARTUP_SPLASH_THEME_CHANNEL, isDesktopThemeMode } from '@setsuna-desktop/contracts';
import { nativeTheme, type BrowserWindow, type IpcMainEvent, type NativeImage, type WebContentsView } from 'electron';
import { toggleWindowMaximized } from '../frame.js';
import { applyDesktopWindowTheme, windowBackgroundColors } from '../surface.js';
import {
  createStartupSplashPageUrl,
  startupSplashWindowActionFromUrl,
} from './page.js';

const rendererFirstPaintTimeoutMs = 5_000;
const splashTeardownDelayMs = 50;

export interface StartupSplashLayer {
  dispose(): void;
  reveal(): void;
}

export interface StartupSplashOptions {
  icon?: NativeImage;
  maximized?: boolean;
  rendererBaseUrl: string;
  windowControls?: boolean;
}

export async function showStartupSplash(
  window: BrowserWindow,
  view: WebContentsView,
  options: StartupSplashOptions,
): Promise<StartupSplashLayer> {
  let disposed = false;
  let teardownTimer: ReturnType<typeof setTimeout> | null = null;
  const splashIpc = view.webContents.ipc;
  const restoreTheme = (event: IpcMainEvent, mode: unknown) => {
    if (window.isDestroyed() || event.senderFrame !== view.webContents.mainFrame || !isDesktopThemeMode(mode)) return;
    const resolved = applyDesktopWindowTheme(window, mode);
    view.setBackgroundColor(windowBackgroundColors[resolved]);
  };
  const updateBounds = () => {
    if (window.isDestroyed()) return;
    const [width, height] = window.getContentSize();
    view.setBounds({ x: 0, y: 0, width, height });
  };
  const handleNavigation = (details: { preventDefault(): void; url: string }) => {
    const action = startupSplashWindowActionFromUrl(details.url);
    if (!action) return;
    details.preventDefault();
    if (window.isDestroyed()) return;
    if (action === 'minimize') window.minimize();
    else if (action === 'toggle-maximize') toggleWindowMaximized(window);
    else window.close();
  };
  const detachListeners = () => {
    splashIpc.off(STARTUP_SPLASH_THEME_CHANNEL, restoreTheme);
    window.off('resize', updateBounds);
    window.off('closed', dispose);
    if (options.windowControls) view.webContents.off('will-navigate', handleNavigation);
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (teardownTimer) clearTimeout(teardownTimer);
    teardownTimer = null;
    detachListeners();
    if (!window.isDestroyed()) window.contentView.removeChildView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close({ waitForBeforeUnload: false });
  };
  const reveal = () => {
    if (disposed || teardownTimer) return;
    detachListeners();
    if (!view.webContents.isDestroyed()) view.setVisible(false);
    // Let Chromium present the already-painted renderer before destroying the old surface.
    teardownTimer = setTimeout(() => {
      teardownTimer = null;
      dispose();
    }, splashTeardownDelayMs);
  };

  view.setBackgroundColor(windowBackgroundColors[nativeTheme.shouldUseDarkColors ? 'dark' : 'light']);
  splashIpc.once(STARTUP_SPLASH_THEME_CHANNEL, restoreTheme);
  updateBounds();
  window.contentView.addChildView(view);
  window.on('resize', updateBounds);
  window.once('closed', dispose);
  if (options.windowControls) view.webContents.on('will-navigate', handleNavigation);

  try {
    // A small in-memory image keeps the splash independent of packaged asset paths.
    const logoDataUrl = options.icon?.resize({ width: 108, height: 108, quality: 'best' }).toDataURL();
    // Use the workbench's storage origin without loading its document or waiting for services.
    await view.webContents.loadURL(createStartupSplashPageUrl(logoDataUrl, {
      windowControls: options.windowControls,
    }), { baseURLForDataURL: options.rendererBaseUrl });
  } catch (error) {
    dispose();
    throw error;
  }

  if (window.isDestroyed()) {
    dispose();
    throw new Error('Desktop window was closed before the startup splash became ready.');
  }
  // Maximizing a hidden BrowserWindow does not make it visible on Windows.
  // Restore the state first so showing it never flashes at the normal bounds.
  if (options.maximized) window.maximize();
  window.show();
  await restartStartupSplashAnimation(view);
  return { dispose, reveal };
}

async function restartStartupSplashAnimation(view: WebContentsView): Promise<void> {
  if (view.webContents.isDestroyed()) return;
  try {
    // The page loads while its native window is hidden. Restart after show() so the first
    // sweep is visible instead of spending its active frames on an off-screen surface.
    await view.webContents.executeJavaScript(`
      (() => {
        const root = document.documentElement;
        root.classList.remove('startup-splash-running');
        void root.offsetWidth;
        root.classList.add('startup-splash-running');
      })();
    `);
  } catch {
    // The initial CSS animation remains a safe fallback if the view closed during startup.
  }
}

export async function waitForRendererFirstPaint(window: BrowserWindow): Promise<void> {
  if (window.isDestroyed() || window.webContents.isDestroyed()) return;

  // loadURL/loadFile resolves at page load, but React can commit its shell just after that.
  // Keep the splash above the renderer until the real shell has crossed two paint frames.
  const rendererPaint = window.webContents.executeJavaScript(`
    new Promise((resolve) => {
      let settled = false;
      let observer;
      let fallbackTimer;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(fallbackTimer);
        observer?.disconnect();
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      };
      const shell = document.querySelector('.app-shell');
      if (shell) {
        finish();
        return;
      }
      observer = new MutationObserver(() => {
        if (document.querySelector('.app-shell')) finish();
      });
      observer.observe(document.documentElement, { childList: true, subtree: true });
      fallbackTimer = setTimeout(finish, ${rendererFirstPaintTimeoutMs - 250});
    });
  `);
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timeoutId = setTimeout(resolve, rendererFirstPaintTimeoutMs);
  });
  try {
    await Promise.race([rendererPaint, timeout]);
  } catch {
    // If the renderer navigated during the probe, retain the splash for the fallback interval.
    await timeout;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}
