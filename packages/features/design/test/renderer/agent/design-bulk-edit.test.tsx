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
  const rows = Array.from({ length: 71 }, (_, i) => ['cell' + i, { ...cell, y: i * 20, locked: i === 70 }] as const);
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
      const index = await call('design_inspect', { mode: 'index', scope: 'document', maxDepth: 0 });
      expect(index).toMatchObject({ rootCount: 2, scope: 'document', taskScope: 'selection', canEditSharedResources: false });
      const { revision } = index;
      const target = { revision, ids: ['response'], retarget: true, where: { namePrefix: 'required.', minY: 40, maxY: 1400 } };
      const wholeBoardDelete = { revision, ids: ['response'], retarget: true, action: 'delete' };
      for (const misplaced of [{ namePrefix: 'required.' }, { fields: { where: target.where } }, { dryrun: true }, { ids: null, retarget: false }]) {
        await expect(call('design_edit', { ...wholeBoardDelete, ...misplaced })).rejects.toThrow();
      }
      expect((await read()).document.nodes.response).toMatchObject({ childIds: rows.map(([id]) => id) });
      const command = { ...target, action: 'update', fields: { opacity: 0.5 } };
      await expect(call('design_edit', { ...target, action: 'delete', where: { minY: 40, namPrefix: 'missing' } })).rejects.toThrow('predicate');
      const allRows = { namePrefix: 'required.', minY: 40 };
      const blocked = await call('design_edit', { ...target, action: 'delete', dryRun: true, where: allRows });
      expect(blocked).toMatchObject({ validated: false, matchedCount: 69, editableCount: 68, lockedCount: 1, lockedIds: ['cell70'] });
      expect(blocked.matchedIds).not.toContain('cell70');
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
      const deleted = await call('design_edit', { ...target, revision: saved.revision, action: 'delete', where: { ...allRows, locked: false }, includeDiff: true });
      expect(deleted).toMatchObject({ matchedCount: 68, removedCount: 68 });
      expect(deleted.diff.summary).toMatchObject({ removed: 68, reordered: 0 });
      expect((await read()).document.nodes.response).toMatchObject({ childIds: ['cell0', 'cell1', 'cell70'] });
      await expect(call('design_diff', { baseRevision: revision, revision: saved.revision, offset: 64 })).rejects.toThrow('changed');
      const empty = await call('design_edit', { ...target, action: 'delete', revision: deleted.revision });
      expect(empty).toMatchObject({ applied: false, revision: deleted.revision, matchedCount: 0, removedCount: 0 });
      const removeBoard = { action: 'delete', revision: deleted.revision, ids: ['request'] };
      const trial = await call('design_edit', { ...removeBoard, ids: ['request', 'other'], dryRun: true });
      expect(trial).toMatchObject({ applied: false, matchedCount: 2, matchedIds: ['request', 'other'], changes: 1 });
      const removed = await call('design_edit', removeBoard);
      expect(removed).toMatchObject({ applied: true, matchedCount: 1, changes: 1, removedCount: 2 });
      expect(removed).not.toHaveProperty('count');
      expect((await read()).document.rootIds).toEqual(['response']);
      await call('design_view', { action: 'select', ids: [] });
      expect(await call('design_inspect', { scope: 'document' })).toMatchObject({ taskScope: 'selection', canEditSharedResources: false });
      await expect(call('design_edit', { action: 'setStyle', revision: removed.revision, dryRun: true,
        fields: { styleId: 'accent', style: { name: 'Accent', kind: 'color', color: '#abcdef' } } })).rejects.toThrow('whole-document');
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
      const title = { text: '核对订单', fontSize: 20, fontWeight: 600 };
      const { items, revision } = await call('design_measure_text', { items: [fields, { ...fields, maxWidth: 24 },
        { ...title, lineHeight: { value: 28, unit: 'px' } }, { ...title, lineHeight: 1.4 }, { ...title, lineHeight: 28 }] });
      expect(items[2]).toEqual(items[3]);
      expect(items[2]).toMatchObject({ lineHeightPx: 28, natural: { height: 28 } });
      expect(items[4]).toMatchObject({ lineHeightPx: 560, warning: expect.stringContaining('multiplier') });
      const inserted = await call('design_edit', { action: 'insert', revision, ids: [], dryRun: true,
        fields: { kind: 'frame', children: [{ kind: 'text', ...title, lineHeight: 28 }] } });
      expect(inserted.warnings).toEqual([expect.stringContaining(items[4].warning)]);
      expect((await read()).document.rootIds).toEqual([]);
      expect(items[1].constrained.height).toBeGreaterThan(items[0].natural.height);
      const saved = await call('design_edit', { action: 'insert', revision, ids: [], fields: { kind: 'frame', width: 240, height: 100,
        children: [{ kind: 'text', ...fields }] } });
      expect(saved.inserted[1].bounds.width).toBeCloseTo(items[0].natural.width, 4);
      expect(saved.inserted[1].bounds.height).toBeCloseTo(items[0].natural.height, 4);
      const layerId = saved.inserted[1].id;
      const update = { action: 'update', revision: saved.revision, ids: [layerId], fields: { fontSize: 20, lineHeight: 28 } };
      const trial = await call('design_edit', { ...update, dryRun: true });
      expect(trial.warnings).toEqual([expect.stringContaining(items[4].warning)]);
      const inherited = await call('design_measure_text', { items: [{ layerId, maxWidth: 24 }, { layerId, text: 'data: 你好世界' },
        { ...fields, text: 'data: 你好世界' }] });
      expect(inherited.items[0]).toEqual(items[1]);
      expect(inherited.items[1]).toEqual(inherited.items[2]);
      const applied = await call('design_edit', update);
      expect(applied.warnings).toEqual(trial.warnings);
      expect((await read()).document.nodes[layerId]).toMatchObject(update.fields);
      await expect(call('design_measure_text', { items: [{ layerId: saved.ids[0] }] })).rejects.toThrow('items[0]');
    });
  } finally { await act(() => chat?.release()); }
});
