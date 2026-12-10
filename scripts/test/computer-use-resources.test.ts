import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { Arch } from 'electron-builder';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error Build helpers are native ESM scripts.
import { verifyComputerUseResources } from '../computer-use-resources.mjs';

const beforePack = createRequire(import.meta.url)('../before-pack.cjs').default;
const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });
describe('computer-use packaged resources', () => {
  it('requires an x64 Windows helper in the Windows x64 package', async () => {
    const resourcesDir = await mkdtemp(path.join(os.tmpdir(), 'computer-resources-')); roots.push(resourcesDir);
    const directory = path.join(resourcesDir, 'computer-use'); await mkdir(directory);
    const binary = path.join(directory, 'setsuna-computer-win.exe');
    const target = { resourcesDir, platform: 'win32', arch: 'x64' };
    const bytes = Buffer.alloc(128); bytes.writeUInt16LE(0x5a4d, 0); bytes.writeUInt32LE(64, 60);
    bytes.writeUInt32LE(0x4550, 64); bytes.writeUInt16LE(0xaa64, 68);
    await writeFile(binary, bytes);
    await expect(verifyComputerUseResources(target)).rejects.toThrow('architecture');
    bytes.writeUInt16LE(0x8664, 68);
    await writeFile(binary, bytes);
    await verifyComputerUseResources(target);
  });
  it.each(['arm64', 'x64'])('requires the macOS window helper for the package architecture %s and its license', async (arch) => {
    const resourcesDir = await mkdtemp(path.join(os.tmpdir(), 'window-resources-')); roots.push(resourcesDir);
    const directory = path.join(resourcesDir, 'computer-use'); await mkdir(directory);
    const binary = path.join(directory, 'setsuna-computer');
    const license = path.join(directory, 'LICENSE-background-computer-use');
    const bytes = Buffer.alloc(8); bytes.writeUInt32LE(0xfeedfacf, 0); bytes.writeUInt32LE(arch === 'arm64' ? 0x0100000c : 0x01000007, 4);
    await writeFile(binary, bytes);
    await expect(verifyComputerUseResources({ resourcesDir, platform: 'darwin', arch })).rejects.toMatchObject({ code: 'ENOENT', path: license });
    await writeFile(license, 'MIT');
    await verifyComputerUseResources({ resourcesDir, platform: 'darwin', arch });
    await expect(verifyComputerUseResources({ resourcesDir, platform: 'darwin', arch: arch === 'arm64' ? 'x64' : 'arm64' })).rejects.toThrow('architecture');
  });
  it('rejects unsupported platforms and architectures during package preparation', async () => {
    const projectDir = await mkdtemp(path.join(os.tmpdir(), 'pack-target-'));
    roots.push(projectDir);
    const packager = { projectDir };
    await expect(beforePack({ electronPlatformName: 'linux', arch: Arch.x64, packager }))
      .rejects.toThrow('Unsupported packaging target: linux');
    await expect(beforePack({ electronPlatformName: 'win32', arch: Arch.ia32, packager }))
      .rejects.toThrow('No pinned ripgrep package for win32-ia32');
  });
});
