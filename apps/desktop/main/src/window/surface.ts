import type { DesktopThemeMode } from '@setsuna-desktop/contracts';
import { nativeTheme, type BrowserWindow } from 'electron';

export const windowBackgroundColors = { light: '#f7f6fa', dark: '#1b1b1b' } as const;

export interface MainWindowSurfaceOptions {
  transparent: boolean;
  backgroundColor: string;
}

export function resolveMainWindowSurfaceOptions(
  platform: NodeJS.Platform = process.platform,
  dark = nativeTheme.shouldUseDarkColors,
): MainWindowSurfaceOptions {
  if (platform === 'win32') {
    // Keep the HWND opaque and match its backing color to the renderer's translucent shell.
    return {
      transparent: false,
      backgroundColor: windowBackgroundColors[dark ? 'dark' : 'light'],
    };
  }

  return {
    transparent: false,
    backgroundColor: '#00000000',
  };
}

export function applyDesktopWindowTheme(window: BrowserWindow, mode: DesktopThemeMode): 'light' | 'dark' {
  // macOS vibrancy follows native appearance; Windows needs an opaque backing in the same color.
  if (nativeTheme.themeSource !== mode) nativeTheme.themeSource = mode;
  const resolved = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
  if (process.platform === 'win32') window.setBackgroundColor(windowBackgroundColors[resolved]);
  return resolved;
}
