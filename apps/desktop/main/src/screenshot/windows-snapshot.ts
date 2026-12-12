import { app, type Rectangle, type Size } from 'electron';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

async function readSnapshot(args: string[], signal: AbortSignal, maxBuffer: number) {
  const root = app.isPackaged ? path.join(process.resourcesPath, 'app.asar.unpacked') : app.getAppPath();
  const helper = path.join(root, 'dist', 'electron', 'screenshot', 'windows-snapshot.exe');
  const { stdout } = await run(helper, args, { encoding: 'buffer', signal, windowsHide: true, timeout: 5000, maxBuffer });
  return stdout;
}

// A bitmap row may have padding. Allow four bytes per physical pixel plus the image header.
const imageBudget = ({ width, height }: Size) => width * height * 4 + 65536;

export const readWindowsWindowList = (signal: AbortSignal) => readSnapshot(['windows'], signal, 1024 * 1024);
export const readWindowsDisplay = (bounds: Rectangle, signal: AbortSignal) =>
  readSnapshot(['display', ...[bounds.x, bounds.y, bounds.width, bounds.height].map(String)], signal, imageBudget(bounds));
export const readWindowsWindow = (id: string, size: Size, signal: AbortSignal) =>
  readSnapshot(['window', id], signal, imageBudget(size));
