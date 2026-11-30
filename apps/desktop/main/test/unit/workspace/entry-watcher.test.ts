import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { watchWorkspaceEntries } from '../../../src/workspace/entry-watcher.js';

it('limits every watched directory to the workspace, including symlink resolution', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'setsuna-tree-watch-'));
  const workspace = path.join(root, 'workspace');
  const outside = path.join(root, 'outside');
  try {
    await mkdir(workspace);
    await mkdir(outside);
    await symlink(outside, path.join(workspace, 'link'), 'junction');
    for (const directoryPath of ['../outside', '..\\outside', outside, 'link']) {
      await expect(watchWorkspaceEntries(workspace, [directoryPath], vi.fn())).rejects.toThrow();
    }
    const dispose = await watchWorkspaceEntries(workspace, ['', 'already-deleted'], vi.fn());
    dispose();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
