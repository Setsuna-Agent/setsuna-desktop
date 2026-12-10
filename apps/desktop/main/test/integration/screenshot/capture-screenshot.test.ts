import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import electron from 'electron';
import { build } from 'esbuild';
import { expect, it } from 'vitest';
import { createScreenshotEditorBuildOptions } from '../../../../../../scripts/build-electron.js';

it.skipIf(!['darwin', 'win32'].includes(process.platform)).each(['darwin', 'win32'])('selects windows and regions through the sandboxed editor on %s with synthetic displays', async (platform) => {
  const root = await mkdtemp(path.join(tmpdir(), 'setsuna-screenshot-'));
  try {
    await Promise.all([
      build({ ...createScreenshotEditorBuildOptions(process.cwd()), outdir: path.join(root, 'dist/electron/screenshot') }),
      build({
        entryPoints: {
          main: 'apps/desktop/main/test/fixtures/screenshot.ts',
          'dist/electron/preload/screenshot-editor': 'apps/desktop/preload/src/screenshot-editor.ts',
        },
        outdir: root, outExtension: { '.js': '.cjs' }, bundle: true, platform: 'node',
        format: 'cjs', external: ['electron'], define: { 'process.platform': JSON.stringify(platform) }, alias: {
          '@setsuna-desktop/contracts': path.resolve('packages/contracts/src/index.ts'),
          'node:child_process': path.resolve('apps/desktop/main/test/fixtures/screenshot-window-list.ts'),
        },
      }),
    ]);
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const { stdout, stderr } = await promisify(execFile)(electron as unknown as string, [path.join(root, 'main.cjs'), root], {
      env, windowsHide: true, timeout: 35_000,
    });
    expect(stdout, stderr).toContain('SCREENSHOT_OK');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 45_000);
