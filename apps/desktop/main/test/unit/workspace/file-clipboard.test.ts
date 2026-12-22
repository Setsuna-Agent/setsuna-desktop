import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { copyWorkspaceFile } from '../../../src/workspace/file-clipboard.js';

it('copies only regular files under the registered root, even when a caller supplies a different path or a symlink', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'setsuna-file-copy-'));
  try {
    const root = path.join(base, 'project');
    const name = ' 报告 #1 [draft].pdf';
    await mkdir(root);
    await writeFile(path.join(root, name), 'workspace file');
    await writeFile(path.join(root, name.trim()), 'different file');
    await writeFile(path.join(base, name), 'outside file');
    await symlink(base, path.join(root, 'outside'), process.platform === 'win32' ? 'junction' : 'dir');
    const write = vi.fn(async () => undefined);
    const copy = (filePath: string) => copyWorkspaceFile(
      { projectId: 'project', rootId: 'child', workspaceRoot: base, path: filePath }, async () => root, write,
    );
    await expect(copy(`outside/${name}`)).resolves.toMatchObject({ ok: false });
    await expect(copy(path.join(base, name))).resolves.toMatchObject({ ok: false });
    expect(write).not.toHaveBeenCalled();
    await expect(copy(name)).resolves.toEqual({ ok: true });
    expect(write).toHaveBeenCalledExactlyOnceWith(await realpath(path.join(root, name)));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
