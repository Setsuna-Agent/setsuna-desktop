import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { zipSync } from 'fflate';
import { localEnvironment } from '../../../src/loop/context/runtime-environment-resolver.js';
import { expect, it, vi } from 'vitest';
import { resolveDesignImageSource } from '../../../src/adapters/tool/design-image-source.js';
import { DesignToolHost } from '../../../src/adapters/tool/design-tool-host.js';
import { FileWorkspaceProjectStore } from '../../../src/adapters/workspace/file-workspace-project-store.js';
import { systemClock } from '../../../src/ports/clock.js';

it('imports project artwork only inside the registered root, including through directory links', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'setsuna-design-source-'));
  try {
    const dir = path.join(root, 'project');
    const outside = path.join(root, 'private');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><circle r="4"/></svg>';
    await mkdir(dir);
    await mkdir(outside);
    await writeFile(path.join(dir, 'logo.svg'), svg);
    await writeFile(path.join(outside, 'logo.svg'), svg);
    await symlink(outside, path.join(dir, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
    const store = new FileWorkspaceProjectStore(path.join(root, 'data'), systemClock);
    const project = await store.addProject({ path: dir });
    const images = { threads: { getThread: vi.fn() }, attachments: { resolveForThread: vi.fn() } };
    const host = new DesignToolHost(images, store);
    const imported: unknown[] = [];
    host.bind({
      definitions: [{ name: 'design_asset', description: 'Import', inputSchema: { type: 'object' } }],
      chatCanvasRole: () => 'owner', scope: () => undefined, join: vi.fn(), leave: vi.fn(),
      captureSelection: vi.fn(), restoreSelection: vi.fn(),
      async execute(_threadId, _tool, args) {
        imported.push(args);
        return { content: JSON.stringify('design-assets/logo.svg'), containsExternalContext: true };
      },
    });
    const load = (sourcePath: string, readOnly = false) => host.runTool('design_asset', { action: 'image', sourcePath },
      { threadId: 'thread', projectId: project.id, signal: new AbortController().signal, readOnly });
    await expect(load('logo.svg', true)).rejects.toThrow();
    const result = await load('logo.svg');
    expect(JSON.parse(result.content)).toBe('design-assets/logo.svg');
    await expect(load('../private/logo.svg')).rejects.toThrow();
    await expect(load('link/logo.svg')).rejects.toThrow();
    expect(imported).toEqual([{ action: 'image', name: 'logo.svg', base64: Buffer.from(svg).toString('base64') }]);
  } finally { await rm(root, { force: true, recursive: true }); }
});

it('creates a PowerPoint deliverable only in the active workspace and never overwrites an existing file', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'setsuna-deck-'));
  try {
    const dir = path.join(root, 'project');
    await mkdir(dir);
    const store = new FileWorkspaceProjectStore(path.join(root, 'data'), systemClock);
    const project = await store.addProject({ path: dir });
    const host = new DesignToolHost({ threads: { getThread: vi.fn() }, attachments: { resolveForThread: vi.fn() } }, store);
    const pptx = zipSync(Object.fromEntries(['[Content_Types].xml', '_rels/.rels', 'ppt/presentation.xml', 'ppt/slides/slide1.xml']
      .map(name => [name, new Uint8Array([1, 2, 3])])));
    host.bind({
      definitions: [{ name: 'design_export', description: 'Export', inputSchema: { type: 'object' } }],
      chatCanvasRole: () => 'owner', scope: () => undefined, join: vi.fn(), leave: vi.fn(),
      captureSelection: vi.fn(), restoreSelection: vi.fn(),
      execute: async () => ({ content: 'private editor data', pptx, containsExternalContext: true }),
    });
    const save = (name: string, readOnly = false) => host.runTool('design_export',
      { action: 'artifact', format: 'pptx', path: name },
      { mainConversation: true, threadId: 'main', projectId: project.id, signal: new AbortController().signal,
        environment: localEnvironment(project.id, dir), permissionProfile: 'workspace-write', readOnly });
    await expect(save('../escape.pptx')).rejects.toThrow('filename');
    await expect(save('draft.pptx', true)).rejects.toThrow('unavailable');
    const result = await save('draft.pptx');
    expect(JSON.parse(result.content)).toEqual({ exported: true, path: 'draft.pptx', pages: 1, size: pptx.byteLength });
    expect(result).not.toHaveProperty('pptx');
    expect(await readFile(path.join(dir, 'draft.pptx'))).toEqual(Buffer.from(pptx));
    await writeFile(path.join(dir, 'draft.pptx'), 'user revision');
    await expect(save('draft.pptx')).rejects.toMatchObject({ code: 'EEXIST' });
    expect(await readFile(path.join(dir, 'draft.pptx'), 'utf8')).toEqual('user revision');
  } finally { await rm(root, { recursive: true, force: true }); }
});

it('only crops visible attachments from this thread and rejects out-of-bounds pixel coordinates', async () => {
  const png = await sharp(Buffer.from([255, 0, 0, 0, 255, 0]), { raw: { width: 2, height: 1, channels: 3 } }).png().toBuffer();
  const image = { id: 'visible', name: 'photo.png', type: 'image/png', source: 'inline', size: png.length,
    url: 'data:image/png;base64,' + png.toString('base64') };
  const images = {
    threads: { getThread: vi.fn().mockImplementation(async (id: string) => id === 'thread'
      ? { messages: [{ role: 'user', attachments: [image, { ...image, id: 'hidden', modelVisible: false }] }] } : null) },
    attachments: { resolveForThread: vi.fn() },
  };
  const load = (threadId: string, attachmentId: string, x = 1) => resolveDesignImageSource({
    action: 'image', attachmentId, crop: { x, y: 0, width: 1, height: 1 },
  }, { threadId }, images);
  const crop = await load('thread', 'visible');
  expect([...await sharp(Buffer.from(crop.base64, 'base64')).raw().toBuffer()]).toEqual([0, 255, 0]);
  await expect(load('thread', 'visible', 2)).rejects.toThrow();
  await expect(load('thread', 'hidden')).rejects.toThrow();
  await expect(load('other', 'visible')).rejects.toThrow();
});
