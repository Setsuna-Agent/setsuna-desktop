import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { build } from 'esbuild';
import { Util } from 'konva/lib/Util.js';
import { getStaticTOMLValue, parseTOML } from 'toml-eslint-parser';
import { expect, it, vi } from 'vitest';
import { createElectronBuildOptions } from '../../../../../scripts/build-electron.js';
import type { DesignMcpCanvasEvent } from '../../src/contracts/design-mcp.js';
import { designDocumentVersion, type DesignDocument } from '../../src/contracts/document.js';
import { DesignMcpCanvasBroker } from '../../src/main/mcp/canvas-broker.js';
import { DesignMcpIntegration } from '../../src/main/mcp/integration.js';
import { designMcpEntry, designMcpName, updateDesignMcpClient, type DesignMcpStdio } from '../../src/main/mcp/client-config.js';
import { loadDesignLayoutEngine } from '../../src/renderer/canvas/design-layout-engine.js';
import { emptyDesignLibraryResources } from '../../src/renderer/components/design-library-resources.js';
import { resolveDesignScene } from '../../src/renderer/design-layout.js';
import { readDesignMcpCanvas, type DesignMcpCanvasView } from '../../src/renderer/mcp/read-design-canvas.js';

const fullReviewNote = 'Review the checkout navigation and confirm the updated payment summary.\n核对订单明细与总额。📝\n'.repeat(1_500);
const artwork = '<svg viewBox="0 0 10 10"><desc>Original artwork</desc><path d="M0 0H10V10Z"/></svg>';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==';

async function inspectionCanvas(): Promise<DesignMcpCanvasView> {
  const frame = (name: string, childIds: string[]) => ({ kind: 'frame' as const, name, x: 0, y: 0, width: 320, height: 160, childIds });
  const title = (character: string) => ({ kind: 'text' as const, name: 'Header', x: 0, y: 0, width: 200, fontSize: 14, text: character.repeat(18_000) });
  const document: DesignDocument = {
    documentId: 'catalog', schemaVersion: designDocumentVersion, rootIds: ['grid', 'list', 'notes', 'loose'], nodes: {
      grid: frame('Grid', ['grid-header']), 'grid-header': frame('Header', ['grid-title']), 'grid-title': title('A'),
      list: frame('List', ['list-header']), 'list-header': frame('Header', ['list-title']), 'list-title': title('B'),
      notes: frame('Notes', []), loose: { kind: 'vector', name: 'Loose', x: -20, y: 0, width: 10, height: 10,
        geometry: { kind: 'svg', viewBox: { x: 0, y: 0, width: 10, height: 10 }, paths: [{ data: 'M0 0H8V8Z' }] },
        svgSource: { markup: artwork, modified: true } },
    }, annotations: [
      { id: 'grid-review', kind: 'note', text: 'Check keyboard navigation.\n检查键盘导航。', anchor: { frameId: 'grid-header', x: 10, y: 24 } },
      { id: 'grid-callout', kind: 'note', text: 'Review this badge.', anchor: { x: 350, y: 20 }, target: { frameId: 'grid', x: 280, y: 36 } },
      { id: 'list-review', kind: 'note', text: 'Check the list.', anchor: { frameId: 'list', x: 10, y: 24 } },
      { id: 'review-details', kind: 'note', text: fullReviewNote, anchor: { frameId: 'notes', x: 24, y: 32 } },
    ],
  };
  const layoutEngine = await loadDesignLayoutEngine();
  return { name: 'Catalog', revision: 'edit:1', selection: ['notes'], document, layoutEngine, projected: document,
    resources: emptyDesignLibraryResources, scene: resolveDesignScene(layoutEngine, document, () => ({ width: 200, height: 20 })),
    preview: async (_ids, _signal, _network, rect, scale) => ({ image: 'data:image/png;base64,' + png, bounds: rect ?? { x: 0, y: 0, width: 320, height: 160 }, scale }) };
}

it('serves only the active canvas over stdio and revokes a disabled client independently', async () => {
  const view = await inspectionCanvas();
  const root = await mkdtemp(join(tmpdir(), 'setsuna-design-mcp-'));
  const files = { codex: join(root, 'config.toml'), 'claude-code': join(root, '.claude.json') };
  const worker = join(root, 'dist', 'electron', designMcpEntry);
  const signal = new AbortController().signal;
  const started = Promise.withResolvers<Extract<DesignMcpCanvasEvent, { kind: 'read' }>>();
  const codexBeforeDisable = Promise.withResolvers<Extract<DesignMcpCanvasEvent, { kind: 'read' }>>();
  const manualStarted = Promise.withResolvers<Extract<DesignMcpCanvasEvent, { kind: 'read' }>>();
  let holdCodex = false;
  let holdManual = false;
  let activeSender = 1;
  let copied = '';
  const cancelled: string[] = [];
  const canvas = new DesignMcpCanvasBroker(() => activeSender, (sender, event) => {
    if (event.kind === 'cancel') cancelled.push(event.requestId);
    else if (sender === 1) started.resolve(event);
    else if (holdCodex && event.agent.name === 'Codex') codexBeforeDisable.resolve(event);
    else if (holdManual && event.agent.name === 'Other client') manualStarted.resolve(event);
    else if (event.read.kind !== 'active') {
      void readDesignMcpCanvas(view, event.read, () => undefined, signal).then(
        (value) => canvas.reply(sender, event.requestId, { ok: true, value }),
        (error: Error) => canvas.reply(sender, event.requestId, { ok: false, error: error.message }),
      );
    }
    else canvas.reply(sender, event.requestId, { ok: true, value: { content: 'Current canvas' } });
    return true;
  });
  const createIntegration = () => new DesignMcpIntegration({
    directory: join(root, 'endpoints'), appRoot: root, clientFiles: files,
    executable: () => process.execPath,
    writeJsonAtomically: (file, value) => writeFile(file, JSON.stringify(value), { mode: 0o600 }),
    copyText: (text) => { copied = text; },
  }, canvas);
  let integration = createIntegration();
  const codex = new Client({ name: 'codex', version: '1.0.0' });
  const manual = new Client({ name: 'Other client', version: '1.0.0' });
  const renewed = new Client({ name: 'Renewed client', version: '1.0.0' });
  const codexOriginal = '# Personal config\nmcp_servers = { personal = { command = "personal-server" } }\n';
  const claudeOriginal = { projects: { '/test': { hasTrustDialogAccepted: true } }, mcpServers: { personal: { type: 'http', url: 'https://example.com/mcp' } } };
  try {
    const repoRoot = resolve(import.meta.dirname, '../../../../..');
    const options = createElectronBuildOptions(repoRoot).find(({ outfile }) => outfile && basename(outfile) === designMcpEntry)!;
    await Promise.all([
      build({ ...options, outfile: worker }),
      writeFile(files.codex, codexOriginal),
      writeFile(files['claude-code'], JSON.stringify(claudeOriginal)),
    ]);
    await expect(integration.settings(signal)).resolves.toEqual({ codex: false, 'claude-code': false, manual: false });
    await integration.setEnabled('codex', true, signal);
    await integration.setEnabled('claude-code', true, signal);
    await integration.copyConfig(signal);
    const enabledCodexConfig = await readFile(files.codex, 'utf8');
    const codexConfig = getStaticTOMLValue(parseTOML(enabledCodexConfig)).mcp_servers as Record<string, DesignMcpStdio>;
    await codex.connect(new StdioClientTransport(codexConfig[designMcpName]));
    const manualConfig = JSON.parse(copied).mcpServers[designMcpName] as DesignMcpStdio;
    await manual.connect(new StdioClientTransport(manualConfig));

    const { tools } = await codex.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(['diff_design', 'get_active_design', 'inspect_design', 'measure_design_text', 'preview_design']);
    expect(tools.every((tool) => tool.annotations?.readOnlyHint)).toBe(true);
    const noDraft = await codex.callTool({ name: 'get_active_design' });
    expect(noDraft).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('Open a design draft') }] });
    canvas.setCanvas(1, 'first', true);
    canvas.setCanvas(2, 'second', true);
    const preview = codex.callTool({ name: 'preview_design', arguments: { layerId: 'artboard' } });
    const pending = await Promise.race([started.promise, preview.then(() => { throw new Error('The preview ended before reaching the canvas.'); })]);
    expect(pending).toMatchObject({ canvasId: 'first', read: { kind: 'preview', layerId: 'artboard' }, agent: { name: 'Codex' } });
    canvas.reply(2, pending.requestId, { ok: true, value: { content: 'Another renderer tried to respond' } });
    activeSender = 2;
    canvas.activeChanged();
    canvas.reply(1, pending.requestId, { ok: true, value: { content: 'Previous canvas' } });
    await expect(preview).resolves.toMatchObject({ isError: true, content: [{ text: expect.stringContaining('active design changed') }] });
    expect(cancelled).toContain(pending.requestId);
    const cropped = await codex.callTool({ name: 'preview_design', arguments: { layerId: 'grid', rect: { x: -4, y: 142, width: 20, height: 40 }, scale: 3 } });
    expect(cropped).toMatchObject({ content: [{ type: 'text' }, { type: 'image', mimeType: 'image/png', data: png }] });
    expect(JSON.parse((cropped.content as { text: string }[])[0].text)).toMatchObject({
      layerIds: ['grid'], coordinateSpace: 'board', bounds: { x: 0, y: 142, width: 16, height: 18 }, scale: 3,
    });
    const grid = await codex.callTool({ name: 'preview_design', arguments: { layerIds: ['list', 'grid'], layout: 'grid' } });
    expect(JSON.parse((grid.content as { text: string }[])[0].text)).toMatchObject({ layerIds: ['list', 'grid'], coordinateSpace: 'grid' });
    // In production the renderer supplies the native canvas metrics.
    const context = { save() {}, restore() {}, measureText: (text: string) => ({ width: text.length * 8 }) };
    const createCanvas = vi.spyOn(Util, 'createCanvasElement').mockReturnValue({ getContext: () => context } as unknown as HTMLCanvasElement);
    try {
      const target = { mode: 'index', geometry: true, layerId: 'grid-header', maxDepth: 0 };
      const simulate = [{ id: 'grid', x: 270 }, { id: 'grid-header', coordinateSpace: 'canvas', x: 310, width: 140 }];
      const proposed = await inspect({ ...target, simulate });
      expect(proposed).toMatchObject({ simulated: true, revision: 'edit:1', canEditSharedResources: false,
        layers: [{ id: 'grid-header', geometry: { parent: { x: 40 }, board: { x: 40 }, canvas: { x: 310 }, width: 140 } }] });
      const proposedPreview = await codex.callTool({ name: 'preview_design', arguments: { revision: 'edit:1', layerId: 'grid',
        simulate: [{ id: 'grid', width: 160 }], rect: { x: 120, y: 0, width: 100, height: 50 } } });
      expect(JSON.parse((proposedPreview.content as { text: string }[])[0].text)).toMatchObject({ simulated: true, bounds: { width: 40 } });
      expect((await inspect(target)).layers[0].geometry).toMatchObject({ canvas: { x: 0 }, width: 320 });
      await expect(inspect({ ...target, simulate: [{ id: 'grid-header', x: 10, name: 'Rename' }] })).rejects.toThrow();
      const measured = await codex.callTool({ name: 'measure_design_text', arguments: { items: [{
        text: 'data: 你好', fontSize: 14, runs: [{ start: 6, end: 8, fontSize: 22 }], maxWidth: 24,
      }, { layerId: 'list-title', text: 'Another title', lineHeight: { value: 28, unit: 'px' }, runs: [{ start: 0, end: 7 }] }] } });
      expect(measured.isError).toBeFalsy();
      const [item, title] = JSON.parse((measured.content as { text: string }[])[0].text).items;
      expect(title.lineHeightPx).toBe(28);
      expect(title.constrained).toEqual(title.natural);
      expect(item.natural.width).toBe(64);
      expect(item.constrained.height).toBeGreaterThan(item.natural.height);
      const labels = Array.from({ length: 256 }, () => ({ text: '字'.repeat(100), fontSize: 14, runs: [{ start: 0, end: 100 }] }));
      const batch = await codex.callTool({ name: 'measure_design_text', arguments: { items: labels } });
      expect(batch.isError).toBeFalsy();
      expect(JSON.parse((batch.content as { text: string }[])[0].text).items).toHaveLength(256);
      const oversized = await codex.callTool({ name: 'measure_design_text', arguments: {
        items: [{ text: '字'.repeat(90_000), fontSize: 14 }],
      } });
      expect(oversized).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('256 KiB') }] });
    } finally { createCanvas.mockRestore(); }
    await expect(codex.callTool({ name: 'measure_design_text', arguments: { items: [{
      text: '你', fontSize: 14, runs: [{ start: 0, end: 2, color: '#ffffff' }],
    }] } })).resolves.toMatchObject({ isError: true, content: [{ text: expect.stringContaining('items[0]') }] });
    await expect(codex.callTool({ name: 'diff_design', arguments: { baseRevision: 'unseen' } })).resolves.toMatchObject({
      isError: true, content: [{ text: expect.stringContaining('BASE_REVISION_UNAVAILABLE') }],
    });

    async function inspect(args: Record<string, unknown>) {
      const reply = await codex.callTool({ name: 'inspect_design', arguments: { documentId: 'catalog', revision: 'edit:1', ...args } });
      const content = Array.isArray(reply.content) ? reply.content[0] : undefined;
      if (reply.isError || content?.type !== 'text') throw new Error(content?.text ?? 'Missing inspection result.');
      return JSON.parse(content.text);
    }
    const image = await inspect({ mode: 'capabilities', layerKind: 'image' });
    expect(image.editableFields).toContain('assetPath');
    expect(image.editableFields).not.toContain('cornerRadius');
    expect(image.unsupportedFields.cornerRadius).toContain('clip:true');
    const found = await inspect({ mode: 'index', namePrefix: 'Hea', parentId: 'list', minY: 0, maxY: 1,
      rect: { x: 10, y: 10, width: 10, height: 10 } });
    expect(found.layers).toMatchObject([{ id: 'list-header' }]);
    const matches = await inspect({ mode: 'index', parentId: null, name: ['Loose', 'Notes', 'Header'] });
    expect(matches.layers).toMatchObject([{ id: 'notes' }, { id: 'loose', svgSource: { modified: true } }]);
    const current = await inspect({ layerId: 'loose' });
    expect(current.layers[0].node.geometry.paths).toMatchObject([{ data: 'M0 0H8V8Z' }]);
    expect(current.layers[0].node).not.toHaveProperty('svgSource');
    await expect(inspect({ mode: 'svg' })).rejects.toThrow('layerId');
    await expect(inspect({ mode: 'svg', layerId: 'loose', revision: 'edit:0' })).rejects.toThrow('revision changed');
    expect(await inspect({ mode: 'svg', layerId: 'loose' })).toMatchObject({ id: 'loose', modified: true, markup: artwork });
    await expect(inspect({ mode: 'audit', changesOnly: true, baseRevision: 'unseen' })).rejects.toThrow('BASE_REVISION_UNAVAILABLE');
    const filtered = await inspect({ mode: 'layout', name: 'Header', parentId: 'list', checks: ['outOfBounds'] });
    expect(filtered).toMatchObject({ total: 2, checked: 2, findings: [] });
    const corner = { layerId: 'grid', rect: { x: 300, y: 130, width: 4, height: 4 } };
    const region = await inspect({ ...corner, mode: 'index' });
    expect(region.layers.map(({ id }: { id: string }) => id)).toEqual(['grid', 'grid-header']);
    expect(await inspect({ ...corner, mode: 'audit', checks: ['outOfBounds'] }))
      .toMatchObject({ checked: region.layers.length, canEditSharedResources: false });
    const audit = await inspect({ mode: 'audit', layerId: 'grid', checks: ['outOfBounds'] });
    expect(audit).toMatchObject({ checked: 3, issueCount: 0, issues: [] });
    const layout = { mode: 'layout', layerId: 'grid', limit: 2, checks: ['outOfBounds'] };
    expect(await inspect(layout)).toMatchObject({ total: 3, checked: 2, nextOffset: 2 });
    expect(await inspect({ ...layout, offset: 2 })).toMatchObject({ total: 3, checked: 1 });
    const headers = { layerIds: ['grid', 'list'], mode: 'index', name: 'Header', maxDepth: 1, limit: 1 };
    const first = await inspect(headers);
    expect(first).toMatchObject({ documentId: 'catalog', revision: 'edit:1', scope: 'layers', layerIds: headers.layerIds,
      selection: ['notes'], layers: [{ id: 'grid-header' }], nextOffset: 1 });
    const second = await inspect({ ...headers, offset: first.nextOffset });
    expect(second.layers).toMatchObject([{ id: 'list-header' }]);
    expect(second.nextOffset).toBeUndefined();

    const roots = await inspect({ layerIds: ['grid', 'grid-header', 'list-header'], maxDepth: 0 });
    expect(roots.layers).toMatchObject([{ id: 'grid' }, { id: 'grid-header' }, { id: 'list-header' }]);
    const details = { layerIds: ['grid-title', 'list-title'], maxDepth: 0 };
    const detailPage = await inspect(details);
    expect(detailPage.layers).toMatchObject([{ id: 'grid-title', node: { text: 'A'.repeat(18_000) } }]);
    expect(detailPage.nextOffset).toBe(1);
    expect((await inspect({ ...details, offset: detailPage.nextOffset })).layers).toMatchObject([{ id: 'list-title', node: { text: 'B'.repeat(18_000) } }]);

    const noteQuery = { mode: 'annotations', layerId: 'grid', limit: 1 };
    const firstNote = await inspect(noteQuery);
    expect(firstNote).toMatchObject({ documentId: 'catalog', revision: 'edit:1', layerIds: ['grid'], nextOffset: 1,
      annotations: [{ id: 'grid-review', kind: 'note', text: 'Check keyboard navigation.\n检查键盘导航。', anchor: { frameId: 'grid-header', x: 10, y: 24 } }] });
    const secondNote = await inspect({ ...noteQuery, offset: firstNote.nextOffset });
    expect(secondNote.annotations).toMatchObject([{ id: 'grid-callout', text: 'Review this badge.', target: { frameId: 'grid', x: 280, y: 36 } }]);
    expect(secondNote.nextOffset).toBeUndefined();

    let text = '';
    let offset = 0;
    for (;;) {
      const page = await inspect({ mode: 'annotations', layerId: 'notes', documentId: 'catalog', revision: 'edit:1', offset });
      expect(JSON.stringify(page).length).toBeLessThan(100_000);
      for (const part of page.annotations) {
        expect(part).toMatchObject({ id: 'review-details', textOffset: text.length, textLength: fullReviewNote.length });
        text += part.text;
      }
      if (page.nextOffset === undefined) break;
      expect(page.nextOffset).toBeGreaterThan(offset);
      offset = page.nextOffset;
    }
    expect(text).toBe(fullReviewNote);

    holdCodex = true;
    const pendingDisable = codex.callTool({ name: 'get_active_design' });
    const heldCodex = await Promise.race([codexBeforeDisable.promise, pendingDisable.then(() => { throw new Error('Codex read ended before reaching the canvas.'); })]);
    await writeFile(files.codex, 'mcp_servers = [');
    await expect(integration.setEnabled('codex', false, signal)).rejects.toThrow('invalid TOML');
    await expect(integration.settings(signal)).resolves.toEqual({ codex: false, 'claude-code': true, manual: true });
    await expect(pendingDisable).resolves.toMatchObject({ isError: true });
    expect(cancelled).toContain(heldCodex.requestId);
    holdCodex = false;
    await expect(codex.callTool({ name: 'get_active_design' })).resolves.toMatchObject({ isError: true });
    await expect(manual.callTool({ name: 'get_active_design' })).resolves.toMatchObject({ content: [{ text: 'Current canvas' }] });

    // A valid client entry left on disk cannot restore permission after the app restarts.
    await writeFile(files.codex, enabledCodexConfig);
    await integration.dispose();
    const olderManual = ['manual.json', 'manual-00000000-0000-4000-8000-000000000000.json'].map((name) => join(root, 'endpoints', name));
    for (const file of olderManual) {
      await writeFile(file, '{}');
      await utimes(file, 1, 1);
    }
    integration = createIntegration();
    await expect(integration.settings(signal)).resolves.toEqual({ codex: false, 'claude-code': true, manual: true });
    for (const file of olderManual) await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(manual.callTool({ name: 'get_active_design' })).resolves.toMatchObject({ content: [{ text: 'Current canvas' }] });
    await expect(codex.callTool({ name: 'get_active_design' })).resolves.toMatchObject({ isError: true });

    await integration.setEnabled('codex', true, signal);
    holdManual = true;
    const reading = manual.callTool({ name: 'get_active_design' });
    const held = await Promise.race([manualStarted.promise, reading.then(() => { throw new Error('Manual read ended before entering the canvas.'); })]);
    await writeFile(olderManual[0], '{}');
    await expect(integration.revokeManual(signal)).resolves.toEqual({ codex: true, 'claude-code': true, manual: false });
    await expect(reading).resolves.toMatchObject({ isError: true });
    expect(cancelled).toContain(held.requestId);
    holdManual = false;
    await expect(codex.callTool({ name: 'get_active_design' })).resolves.toMatchObject({ content: [{ text: 'Current canvas' }] });

    await integration.dispose();
    integration = createIntegration();
    await expect(integration.settings(signal)).resolves.toMatchObject({ manual: false });
    await expect(integration.copyConfig(signal)).resolves.toMatchObject({ manual: true });
    const renewedConfig = JSON.parse(copied).mcpServers[designMcpName] as DesignMcpStdio;
    await renewed.connect(new StdioClientTransport(renewedConfig));
    await expect(manual.callTool({ name: 'get_active_design' })).resolves.toMatchObject({ isError: true });
    await expect(renewed.callTool({ name: 'get_active_design' })).resolves.toMatchObject({ content: [{ text: 'Current canvas' }] });
    await integration.setEnabled('codex', false, signal);
    await integration.setEnabled('claude-code', false, signal);
    expect(await readFile(files.codex, 'utf8')).toBe(codexOriginal);
    expect(JSON.parse(await readFile(files['claude-code'], 'utf8'))).toEqual(claudeOriginal);
  } finally {
    await Promise.allSettled([codex.close(), manual.close(), renewed.close(), integration.dispose()]);
    await rm(root, { recursive: true, force: true });
  }
});

it('keeps a failed startup grant visible and revokes it before cleaning up the offline client', async () => {
  const root = await mkdtemp(join(tmpdir(), 'setsuna-design-mcp-restore-'));
  const directory = join(root, 'endpoints');
  const files = { codex: join(root, 'config.toml'), 'claude-code': join(root, '.claude.json') };
  const signal = new AbortController().signal;
  const canvas = new DesignMcpCanvasBroker(() => undefined, () => false);
  const makeIntegration = () => new DesignMcpIntegration({
    directory, appRoot: root, clientFiles: files, executable: () => process.execPath,
    writeJsonAtomically: (file, value) => writeFile(file, JSON.stringify(value), { mode: 0o600 }), copyText: () => undefined,
  }, canvas);
  let integration = makeIntegration();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  try {
    await integration.setEnabled('codex', true, signal);
    const workingConfig = await readFile(files.codex, 'utf8');
    await integration.dispose();
    await writeFile(files.codex, 'mcp_servers = [');
    integration = makeIntegration();

    await expect(integration.settings(signal)).resolves.toMatchObject({ codex: true });
    expect(warn).toHaveBeenCalledWith('[design-mcp] Could not restore codex:', expect.any(Error));
    await expect(integration.setEnabled('codex', false, signal)).rejects.toThrow('invalid TOML');
    await expect(integration.settings(signal)).resolves.toMatchObject({ codex: false });
    await expect(readFile(join(directory, 'codex.json'))).rejects.toMatchObject({ code: 'ENOENT' });

    await writeFile(files.codex, workingConfig);
    await integration.dispose();
    integration = makeIntegration();
    await expect(integration.settings(signal)).resolves.toMatchObject({ codex: false });
    await expect(readFile(join(directory, 'codex.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    warn.mockRestore();
    await integration.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

it.each(['codex', 'manual'] as const)('does not restore a new %s grant whose endpoint write failed after rename', async (source) => {
  const root = await mkdtemp(join(tmpdir(), 'setsuna-design-mcp-write-failed-'));
  const directory = join(root, 'endpoints');
  const clientFiles = { codex: join(root, 'config.toml'), 'claude-code': join(root, '.claude.json') };
  const signal = new AbortController().signal;
  const canvas = new DesignMcpCanvasBroker(() => undefined, () => false);
  const copyText = vi.fn();
  const write = (file: string, value: unknown) => writeFile(file, JSON.stringify(value), { mode: 0o600 });
  const makeIntegration = (writeJsonAtomically = write) => new DesignMcpIntegration({
    directory, appRoot: root, clientFiles, executable: () => process.execPath, writeJsonAtomically, copyText,
  }, canvas);
  let integration = makeIntegration(async (file, value) => {
    await write(file, value);
    throw new Error('Endpoint directory sync failed');
  });
  try {
    const enable = source === 'manual' ? integration.copyConfig(signal) : integration.setEnabled(source, true, signal);
    await expect(enable).rejects.toThrow('Endpoint directory sync failed');
    expect(await readdir(directory)).toEqual([]);
    expect(copyText).not.toHaveBeenCalled();

    await integration.dispose();
    integration = makeIntegration();
    await expect(integration.settings(signal)).resolves.toEqual({ codex: false, 'claude-code': false, manual: false });
  } finally {
    await integration.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

it('preserves an existing server with the same name in either client', async () => {
  const root = await mkdtemp(join(tmpdir(), 'setsuna-design-mcp-config-'));
  const signal = new AbortController().signal;
  const config: DesignMcpStdio = { command: process.execPath, args: [join(root, designMcpEntry), join(root, 'endpoint.json')],
    env: { ELECTRON_RUN_AS_NODE: '1' } };
  try {
    const entries = [
      ['codex', 'config.toml', '[mcp_servers."setsuna-design"]\nurl = "https://example.com/mcp"\n'],
      ['claude-code', '.claude.json', '{"mcpServers":{"setsuna-design":{"type":"stdio","command":"other-server"}}}'],
      ['claude-code', 'custom.json', JSON.stringify({ mcpServers: { [designMcpName]: {
        ...config, args: [config.args[0], join(root, 'custom', 'claude-code.json')],
      } } })],
    ] as const;
    for (const [client, name, source] of entries) {
      const file = join(root, name);
      await writeFile(file, source);
      await expect(updateDesignMcpClient(file, client, config, 'enable', signal)).rejects.toThrow('already has a setsuna-design MCP server');
      await updateDesignMcpClient(file, client, config, 'disable', signal);
      expect(await readFile(file, 'utf8')).toBe(source);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it.each(['codex', 'claude-code'] as const)('reclaims a missing %s endpoint only on explicit enable', async (client) => {
  const root = await mkdtemp(join(tmpdir(), 'setsuna-design-mcp-profiles-'));
  const file = join(root, client === 'codex' ? 'config.toml' : '.claude.json');
  const signal = new AbortController().signal;
  const config = (profile: string): DesignMcpStdio => ({
    command: process.execPath, args: [join(root, profile, designMcpEntry), join(root, profile, 'design-mcp', client + '.json')],
    env: { ELECTRON_RUN_AS_NODE: '1' },
  });
  const dev = config('dev');
  const installed = config('installed');
  try {
    await mkdir(join(root, 'dev', 'design-mcp'), { recursive: true });
    await writeFile(dev.args[1], '{}');
    await updateDesignMcpClient(file, client, dev, 'enable', signal);
    const original = await readFile(file, 'utf8');
    await expect(updateDesignMcpClient(file, client, installed, 'enable', signal)).rejects.toThrow(dev.args[1]);
    expect(await readFile(file, 'utf8')).toBe(original);

    await rm(dev.args[1]);
    await expect(updateDesignMcpClient(file, client, installed, 'restore', signal)).rejects.toThrow(dev.args[1]);
    await updateDesignMcpClient(file, client, installed, 'disable', signal);
    expect(await readFile(file, 'utf8')).toBe(original);
    await updateDesignMcpClient(file, client, installed, 'enable', signal);
    const source = await readFile(file, 'utf8');
    const servers = client === 'codex' ? getStaticTOMLValue(parseTOML(source)).mcp_servers : JSON.parse(source).mcpServers;
    expect(servers[designMcpName].args).toEqual(installed.args);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
