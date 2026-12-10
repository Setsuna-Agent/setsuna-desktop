import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import type { VisibleWindow } from '../../src/screenshot/window-bounds.js';

export const windowList = { read: (): VisibleWindow[] => [] };

// The test bundle resolves node:child_process here, so neither platform can query the user's desktop.
export const execFile = Object.assign(() => { throw new Error('Unexpected native command'); }, {
  [promisify.custom]: async (command: string) => {
    if (process.platform === 'darwin') assert.equal(command, '/usr/bin/osascript');
    else assert.match(command, /\\WindowsPowerShell\\v1\.0\\powershell\.exe$/iu);
    return { stdout: JSON.stringify(windowList.read()), stderr: '' };
  },
});
