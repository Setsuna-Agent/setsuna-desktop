import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import type { NativeImage, Rectangle } from 'electron';
import type { VisibleWindow } from '../../src/screenshot/window-bounds.js';

export const windowList = {
  read: (): VisibleWindow[] => [],
  display: (_bounds: Rectangle): Buffer => { throw new Error('Unexpected display capture'); },
  window: (_id: string): Buffer => { throw new Error('Unexpected window capture'); },
};

export function bitmapFile(image: NativeImage) {
  const { width, height } = image.getSize();
  const pixels = image.toBitmap();
  const header = Buffer.alloc(54);
  header.write('BM');
  header.writeUInt32LE(header.length + pixels.length, 2);
  header.writeUInt32LE(header.length, 10);
  header.writeUInt32LE(40, 14);
  header.writeInt32LE(width, 18);
  header.writeInt32LE(-height, 22); // The synthetic BGRA rows are top-down.
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(32, 28);
  return Buffer.concat([header, pixels]);
}

// The test bundle resolves node:child_process here, so neither platform can query the user's desktop.
export const execFile = Object.assign(() => { throw new Error('Unexpected native command'); }, {
  [promisify.custom]: async (command: string, args: string[]) => {
    if (process.platform === 'darwin') {
      assert.equal(command, '/usr/bin/osascript');
      return { stdout: JSON.stringify(windowList.read()) };
    }
    assert.match(command, /[/\\]screenshot[/\\]windows-snapshot\.exe$/u);
    const [mode, ...params] = args;
    if (mode === 'windows') return { stdout: Buffer.from(JSON.stringify(windowList.read())) };
    if (mode === 'window') return { stdout: windowList.window(params[0]) };
    assert.equal(mode, 'display');
    const [x, y, width, height] = params.map(Number);
    return { stdout: windowList.display({ x, y, width, height }) };
  },
});
