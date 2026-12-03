// @vitest-environment happy-dom

import { act, waitFor } from '@testing-library/react';
import { Util } from 'konva/lib/Util.js';
import { expect, it, vi } from 'vitest';
import { designDocumentVersion } from '../../../src/contracts/document.js';
import type { DesignChatBinding } from '../../../src/renderer/agent/DesignChatBridge.js';
import { DesignTasks } from '../../../src/runtime/design-tasks.js';
import { mountEditor } from '../support/mount-design-editor.js';

it('preflights and commits a filtered batch in another board with a paged diff and preserves the original editing scope', async () => {
  const frame = { kind: 'frame', x: 0, y: 0, width: 300, height: 2000 } as const;
  const cell = { kind: 'rectangle', x: 0, y: 0, width: 20, height: 10, cornerRadius: 0, name: 'required.header' } as const;
  const rows = Array.from({ length: 71 }, (_, i) => ['cell' + i, { ...cell, y: i * 20 }] as const);
  let chat!: DesignChatBinding;
  let tasks!: DesignTasks;
  const { read } = await mountEditor({ schemaVersion: designDocumentVersion, documentId: 'tables', rootIds: ['request', 'response'], nodes: {
    request: { ...frame, x: -400, childIds: ['other'] }, other: cell, response: { ...frame, childIds: rows.map(([id]) => id) },
    ...Object.fromEntries(rows),
  } }, undefined, {
    renderChat: (binding) => { chat = binding; return null; },
    tasks: (service) => (tasks = new DesignTasks({ resolveOwnedRoot: async () => '/project', cancel: vi.fn() }, service)),
  });
  const signal = new AbortController().signal;
  const call = async (name: Parameters<typeof tasks.execute>[1], args: Record<string, unknown>) =>
    JSON.parse((await tasks.execute('tables', name, args, signal)).content);
  try {
    await waitFor(() => expect(chat).toBeDefined());
    await act(() => chat.bind('tables', ['request']));
    await act(async () => {
      const { revision, rootCount } = await call('design_inspect', { mode: 'index', ids: [] });
      expect(rootCount).toBe(2);
      const target = { revision, ids: ['response'], retarget: true, where: { namePrefix: 'required.', minY: 40, maxY: 1400 } };
      const wholeBoardDelete = { revision, ids: ['response'], retarget: true, action: 'delete' };
      for (const misplaced of [{ namePrefix: 'required.' }, { fields: { where: target.where } }, { dryrun: true }, { ids: null, retarget: false }]) {
        await expect(call('design_edit', { ...wholeBoardDelete, ...misplaced })).rejects.toThrow();
      }
      expect((await read()).document.nodes.response).toMatchObject({ childIds: rows.map(([id]) => id) });
      const command = { ...target, action: 'update', fields: { opacity: 0.5 } };
      await expect(call('design_edit', { ...target, action: 'delete', where: { minY: 40, namPrefix: 'missing' } })).rejects.toThrow('predicate');
      expect(await call('design_edit', { ...command, dryRun: true })).toMatchObject({ applied: false, matchedCount: 68 });
      expect((await read()).revision).toBe(revision);
      const saved = await call('design_edit', { ...command, includeDiff: true });
      expect(saved.diff).toMatchObject({ baseRevision: revision, revision: saved.revision, count: 68, summary: { updated: 68 } });
      expect(saved.diff.entries[0]).toMatchObject({ id: 'cell2', field: 'opacity', after: 0.5 });
      expect(await call('design_diff', {})).toEqual(saved.diff);
      const page = await call('design_diff', { baseRevision: revision, revision: saved.revision, offset: saved.diff.nextOffset });
      expect(page.entries.map((entry: { id: string }) => entry.id)).toEqual(['cell66', 'cell67', 'cell68', 'cell69']);
      const { document } = await read();
      expect(document.nodes.cell69.opacity).toBe(0.5);
      for (const id of ['other', 'cell1', 'cell70']) expect(document.nodes[id].opacity).toBeUndefined();
      await expect(call('design_edit', { action: 'delete', ids: ['response'], revision: saved.revision })).rejects.toThrow('Select the target');
      const deleted = await call('design_edit', { ...target, revision: saved.revision, action: 'delete', includeDiff: true });
      expect(deleted.diff.summary).toMatchObject({ removed: 68, reordered: 0 });
      expect((await read()).document.nodes.response).toMatchObject({ childIds: ['cell0', 'cell1', 'cell70'] });
      await expect(call('design_diff', { baseRevision: revision, revision: saved.revision, offset: 64 })).rejects.toThrow('changed');
      const empty = await call('design_edit', { ...target, action: 'delete', revision: deleted.revision });
      expect(empty).toMatchObject({ applied: false, revision: deleted.revision, matchedCount: 0 });
    });
  } finally { await act(() => chat?.release()); }
});

it('uses the same rich-text metrics before a write and in its solved insertion receipt', async () => {
  const metrics = { save() {}, restore() {}, measureText: (text: string) => ({ width: text.length * 8 }) };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(metrics as unknown as CanvasRenderingContext2D);
  vi.spyOn(Util, 'isCanvasFarblingActive').mockReturnValue(false);
  let chat!: DesignChatBinding;
  let tasks!: DesignTasks;
  const { read } = await mountEditor({ schemaVersion: designDocumentVersion, documentId: 'metrics', rootIds: [], nodes: {} }, undefined, {
    renderChat: (binding) => { chat = binding; return null; },
    tasks: (service) => (tasks = new DesignTasks({ resolveOwnedRoot: async () => '/project', cancel: vi.fn() }, service)),
  });
  const call = async (name: Parameters<typeof tasks.execute>[1], args: Record<string, unknown>) =>
    JSON.parse((await tasks.execute('metrics', name, args, new AbortController().signal)).content);
  try {
    await waitFor(() => expect(chat).toBeDefined());
    await act(() => chat.bind('metrics'));
    await act(async () => {
      const fields = { text: 'data: 你好', fontSize: 14, runs: [{ start: 6, end: 8, fontSize: 22, color: '#abcdef' }] };
      const { items, revision } = await call('design_measure_text', { items: [fields, { ...fields, maxWidth: 24 }] });
      expect((await read()).document.rootIds).toEqual([]);
      expect(items[1].constrained.height).toBeGreaterThan(items[0].natural.height);
      const saved = await call('design_edit', { action: 'insert', revision, ids: [], fields: { kind: 'frame', width: 240, height: 100,
        children: [{ kind: 'text', ...fields }] } });
      expect(saved.inserted[1].bounds.width).toBeCloseTo(items[0].natural.width, 4);
      expect(saved.inserted[1].bounds.height).toBeCloseTo(items[0].natural.height, 4);
    });
  } finally { await act(() => chat?.release()); }
});
