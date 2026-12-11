import {
  DESKTOP_THEME_STORAGE_KEY,
  STARTUP_SPLASH_THEME_CHANNEL,
  isDesktopThemeMode,
  type DesktopThemeMode,
} from '@setsuna-desktop/contracts';
import { ipcRenderer, webFrame } from 'electron';

let mode: DesktopThemeMode = 'system';
try {
  const saved = localStorage.getItem(DESKTOP_THEME_STORAGE_KEY);
  if (isDesktopThemeMode(saved)) mode = saved;
} catch {
  // Fall back to native appearance when Chromium storage is unavailable.
}

ipcRenderer.send(STARTUP_SPLASH_THEME_CHANNEL, mode);
// Paint the saved choice immediately, even before Chromium receives the updated native theme.
if (mode !== 'system') webFrame.insertCSS(`:root { color-scheme: ${mode}; }`);
