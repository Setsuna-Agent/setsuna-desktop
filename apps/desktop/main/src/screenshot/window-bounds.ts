import { app, screen, type Display, type Rectangle } from 'electron';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

export type VisibleWindow = Rectangle & { id: string };
const run = promisify(execFile);

export async function readWindowBounds(signal: AbortSignal): Promise<VisibleWindow[]> {
  const mac = process.platform === 'darwin';
  const script = await readFile(path.join(app.getAppPath(), 'dist', 'electron', 'screenshot', mac ? 'macos.jxa' : 'windows.ps1'), { signal, encoding: 'utf8' });
  // Read the source through Electron's filesystem so these commands also work from a packaged ASAR.
  const command = mac ? '/usr/bin/osascript' : path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const args = mac ? ['-l', 'JavaScript', '-e', script] :
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
  const { stdout } = await run(command, args, { signal, windowsHide: true, timeout: 5000, encoding: 'utf8' });
  const entries: VisibleWindow[] = JSON.parse(stdout.trim());
  return entries.filter(w => /^\d+$/u.test(w.id) && [w.x, w.y, w.width, w.height].every(Number.isFinite) && w.width > 1 && w.height > 1);
}

/** Project native window bounds into each display's local DIP coordinate system before hit-testing. */
export function windowsOnDisplay(windows: VisibleWindow[], display: Display): VisibleWindow[] {
  const native = process.platform === 'win32' ? screen.dipToScreenRect(null, display.bounds) : display.bounds;
  const sx = display.bounds.width / native.width;
  const sy = display.bounds.height / native.height;
  return windows.filter(w => w.x < native.x + native.width && w.y < native.y + native.height &&
    w.x + w.width > native.x && w.y + w.height > native.y).map(w => ({
    id: w.id, x: Math.round((w.x - native.x) * sx), y: Math.round((w.y - native.y) * sy),
    width: Math.max(1, Math.round(w.width * sx)), height: Math.max(1, Math.round(w.height * sy)),
  }));
}
