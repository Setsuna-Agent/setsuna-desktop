// @vitest-environment happy-dom

import { act, waitFor } from '@testing-library/react';
import { Util } from 'konva/lib/Util.js';
import { expect, it, vi } from 'vitest';
import { designDocumentCodec, type DesignFrame } from '../../../src/contracts/document.js';
import type { DesignChatBinding } from '../../../src/renderer/agent/DesignChatBridge.js';
import { DesignTasks } from '../../../src/runtime/design-tasks.js';
import type { DesignDocumentService } from '../../../src/runtime/design-document-service.js';
import { mountEditor } from '../support/mount-design-editor.js';

async function openIllustration(source: Parameters<typeof mountEditor>[0]) {
  vi.spyOn(Util, 'isCanvasFarblingActive').mockReturnValue(false);
  let chat!: DesignChatBinding;
  let tasks!: DesignTasks;
  let documents!: DesignDocumentService;
  const editor = await mountEditor(source, undefined, {
    renderChat: (binding) => { chat = binding; return null; },
    tasks(service) {
      documents = service;
      return tasks = new DesignTasks({ resolveOwnedRoot: async () => '/project', cancel: vi.fn() }, service);
    },
  });
  const signal = new AbortController().signal;
  const call = async (name: 'design_inspect' | 'design_edit', args: Record<string, unknown>) =>
    JSON.parse((await tasks.execute(source.documentId, name, args, signal)).content);
  await waitFor(() => expect(chat).toBeDefined());
  await act(() => chat.bind(source.documentId, source.rootIds));
  return { ...editor, call, documents, signal, chat };
}

it('inserts ordered SVG artwork atomically and redraws in its original coordinate space without losing manual edits', async () => {
  const { read, documentRef, replace, call, documents, signal, chat } = await openIllustration({
    schemaVersion: 14, documentId: 'illustration', rootIds: ['board'], nodes: {
      board: { kind: 'frame', x: 100, y: 50, width: 900, height: 1200, childIds: ['head'] },
      head: { kind: 'ellipse', x: 350, y: 100, width: 200, height: 200 },
    },
  });
  const markup = '<svg viewBox="0 0 900 1200"><rect id="cloth" x="300" y="250" width="300" height="700"/></svg>';
  const group = markup.replace('</svg>', '<rect id="belt" x="280" y="500" width="340" height="40" fill="red"/></svg>');
  try {
    await act(async () => {
      const { revision } = await read();
      const insert = { revision, action: 'insertSvg', ids: ['board'] };
      const cloth = { name: 'kimono', markup, bounds: 'content', x: 0, y: 0 };
      await expect(call('design_edit', { ...insert, fields: { svgs: [cloth, { markup: '<svg/>' }] } })).rejects.toThrow('fields.svgs[1]');
      expect(replace).not.toHaveBeenCalled();
      const backdrop = await call('design_edit', { revision, action: 'insert', ids: ['board'], fields: { beforeId: 'head',
        layers: [{ kind: 'rectangle', name: 'backdrop' }, { kind: 'ellipse', name: 'shadow' }] } });
      const added = await call('design_edit', { ...insert, revision: backdrop.revision, fields: { beforeId: 'head', svgs: [cloth, { name: 'snow', markup: group }] } });
      const [id, snow] = added.ids;
      expect(added.inserted[0].svgPlacement).toMatchObject({
        viewport: { x: -300, y: -250, width: 900, height: 1200 }, content: { x: 300, y: 250, width: 300, height: 700 },
      });
      const original = await read();
      expect(original.document.nodes.board).toMatchObject({ childIds: [...backdrop.ids, id, snow, 'head'] });
      expect(original.document.nodes[id]).toMatchObject({ kind: 'vector', x: 300, y: 250, width: 300, height: 700 });
      const redraw = { action: 'replaceSvg', ids: [id], revision: added.revision, fields: { markup: group } };
      const trial = await call('design_edit', { ...redraw, dryRun: true });
      expect(trial.layout.layers[0]).toMatchObject({ id, bounds: { x: 380, y: 300, width: 340, height: 700 } });
      expect((await read()).revision).toBe(added.revision);
      const saved = await call('design_edit', redraw);
      expect(saved.ids).toEqual([id]);
      expect(saved.updated).toMatchObject([{ id, bounds: trial.layout.layers[0].bounds, svgSource: { modified: false } }]);
      const persisted = designDocumentCodec.parse(JSON.parse(replace.mock.calls.at(-1)![0]));
      expect(persisted.nodes.board).toEqual(original.document.nodes.board);
      expect(persisted.nodes[id]).toMatchObject({ name: 'kimono', kind: 'frame', x: 280, y: 250, svgSource: { markup: group } });
      const [fabric, belt] = (persisted.nodes[id] as DesignFrame).childIds;
      expect(persisted.nodes[fabric]).toMatchObject({ name: 'cloth', x: 20, y: 0 });
      const target = { ids: [id], name: ['cloth', 'belt'] };
      expect((await call('design_inspect', { ...target, mode: 'index' })).layers.map((layer: { id: string }) => layer.id)).toEqual([fabric, belt]);
      const edit = await call('design_edit', { action: 'update', revision: saved.revision, ids: [id], where: { name: target.name }, fields: { opacity: 0.6 } });
      expect(edit.updated).toMatchObject([{ id: fabric, name: 'cloth' }, { id: belt, name: 'belt' }]);
      const modified = await read();
      expect(modified.document.nodes[belt].opacity).toBe(0.6);
      expect(modified.document.nodes[(persisted.nodes[snow] as DesignFrame).childIds[1]].opacity).toBeUndefined();
      expect(await call('design_inspect', { mode: 'svg', ids: [id] })).toMatchObject({ modified: true, markup: group });
      await expect(call('design_edit', { ...redraw, revision: edit.revision })).rejects.toThrow('SVG_MODIFIED');
      expect((await read()).revision).toBe(edit.revision);
      const overwritten = await call('design_edit', { ...redraw, revision: edit.revision, fields: { markup, allowModified: true } });
      expect((await read()).document.nodes[belt]).toBeUndefined();
      const undone = await documents.navigate({ ref: documentRef, expectedRevision: overwritten.revision, direction: 'undo' }, signal);
      expect(undone.document).toEqual(modified.document);
      const batch = await call('design_edit', { action: 'batch', revision: undone.revision, fields: { operations: [
        { action: 'replaceSvg', ids: [id], fields: { markup: group, allowModified: true } },
        { action: 'update', ids: [id], where: { name: 'belt' }, fields: { fills: [{ color: '#00ff00' }] } },
      ] } });
      await expect(call('design_edit', { ...redraw, revision: batch.revision })).rejects.toThrow('SVG_MODIFIED');
      expect((await read()).revision).toBe(batch.revision);
    });
  } finally { await act(() => chat.release()); }
});

it('redraws legacy SVG groups and retrieves long source exactly across bounded inspection pages', async () => {
  const box = { x: 0, y: 0, width: 32, height: 32 };
  const { call, chat } = await openIllustration({ schemaVersion: 14, documentId: 'legacy', rootIds: ['art'], nodes: {
    art: { ...box, kind: 'frame', childIds: ['path'], group: true, fills: [] },
    path: { ...box, kind: 'vector', geometry: { kind: 'svg', viewBox: box, paths: [{ data: 'M0 0H32V32Z' }] } },
  } });
  const ids = ['art'];
  const markup = '<svg viewBox="0 0 32 32"><desc>' + '雪🌨"\n'.repeat(8000) + '</desc><circle cx="16" cy="16" r="8"/></svg>';
  try {
    await act(async () => {
      const original = await call('design_inspect', { ids });
      await expect(call('design_inspect', { mode: 'svg', ids })).rejects.toThrow('No saved SVG source');
      const { revision, diff } = await call('design_edit', { action: 'replaceSvg', revision: original.revision, ids, fields: { markup }, includeDiff: true });
      expect(diff.entries).toContainEqual(expect.objectContaining({ field: 'svgSource', after: { length: markup.length, modified: false, bounds: 'viewport' } }));
      expect(JSON.stringify(await call('design_inspect', { ids }))).not.toContain('<desc>');
      let restored = '';
      do {
        const page = await call('design_inspect', { mode: 'svg', ids, revision, offset: restored.length });
        expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThan(40_000);
        restored += page.markup;
        if (page.nextOffset === undefined) break;
        expect(page.nextOffset).toBe(restored.length);
      } while (restored.length < markup.length);
      expect(restored).toBe(markup);
    });
  } finally { await act(() => chat.release()); }
});
