import { app, screen, type Display, type Rectangle } from 'electron';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { readWindowsWindowList } from './windows-snapshot.js';

export type VisibleWindow = Rectangle & { id: string };
const run = promisify(execFile);

export async function readWindowBounds(signal: AbortSignal): Promise<VisibleWindow[]> {
  const stdout = process.platform === 'win32' ? (await readWindowsWindowList(signal)).toString('utf8') : await readMacWindowList(signal);
  const entries: VisibleWindow[] = JSON.parse(stdout.trim());
  return entries.filter(w => /^\d+$/u.test(w.id) && [w.x, w.y, w.width, w.height].every(Number.isFinite) && w.width > 1 && w.height > 1);
}

async function readMacWindowList(signal: AbortSignal) {
  const script = await readFile(path.join(app.getAppPath(), 'dist', 'electron', 'screenshot', 'macos.jxa'), { signal, encoding: 'utf8' });
  const { stdout } = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], { signal, timeout: 5000, encoding: 'utf8' });
  return stdout;
}

export const displayPixelBounds = (display: Display) =>
  process.platform === 'win32' ? screen.dipToScreenRect(null, display.bounds) : display.bounds;

/** Project native window bounds into each display's local DIP coordinate system before hit-testing. */
export function windowsOnDisplay(windows: VisibleWindow[], display: Display): VisibleWindow[] {
  const native = displayPixelBounds(display);
  const sx = display.bounds.width / native.width;
  const sy = display.bounds.height / native.height;
  return windows.filter(w => w.x < native.x + native.width && w.y < native.y + native.height &&
    w.x + w.width > native.x && w.y + w.height > native.y).map(w => ({
    id: w.id, x: Math.round((w.x - native.x) * sx), y: Math.round((w.y - native.y) * sy),
    width: Math.max(1, Math.round(w.width * sx)), height: Math.max(1, Math.round(w.height * sy)),
  }));
}
