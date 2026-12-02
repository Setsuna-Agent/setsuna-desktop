export interface MainWindowSurfaceOptions {
  transparent: boolean;
  backgroundColor: string;
}

export function resolveMainWindowSurfaceOptions(
  platform: NodeJS.Platform = process.platform,
  dark = false,
): MainWindowSurfaceOptions {
  if (platform === 'win32' || platform === 'linux') {
    // Keep the window opaque with a concrete backing color; neither platform has macOS vibrancy.
    return {
      transparent: false,
      backgroundColor: dark ? '#1b1b1b' : '#f7f6fa',
    };
  }

  return {
    transparent: false,
    backgroundColor: '#00000000',
  };
}
