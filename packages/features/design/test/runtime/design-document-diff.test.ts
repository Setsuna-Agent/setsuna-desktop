import { expect, it, vi } from 'vitest';
import { designDocumentVersion } from '../../src/contracts/document.js';
import { DesignDocumentService } from '../../src/runtime/design-document-service.js';
import { historyDepth } from '../../src/runtime/design-history.js';

function inMemoryDocument(original: object) {
  let content = JSON.stringify(original);
  let version = 0;
  const write = (next: string) => { content = next; return String(++version); };
  const service = new DesignDocumentService({ create: vi.fn(), withDocument: (_ref, _signal, use) => use({
    key: 'history', read: async () => ({ content, revision: String(version) }),
    replace: async (next) => write(next),
  }) });
  const ref = { projectId: 'project', path: 'history.design.json' };
  return { service, ref, signal: new AbortController().signal, write };
}

it('undoes a long turn from its original baseline even after stepping back once on the canvas', async () => {
  const layer = { kind: 'rectangle' as const, width: 30, height: 20, x: 0, y: 0, cornerRadius: 0 };
  const { service, ref, signal } = inMemoryDocument({
    schemaVersion: designDocumentVersion, documentId: 'draft', rootIds: ['card'], nodes: { card: layer },
  });
  const turn = { threadId: 'thread', turnId: 'layout' };
  let saved = await service.read(ref, signal);
  for (let x = 1; x <= historyDepth + 2; x++) {
    saved = await service.commit({ ref, expectedRevision: saved.revision,
      edits: [{ kind: 'update', nodeId: 'card', node: { ...layer, x, name: String(x) } }] }, signal, { turn });
  }
  expect(saved.turnHistory).toMatchObject([{ updated: 1 }]);
  const previous = await service.navigate({ ref, direction: 'undo', expectedRevision: saved.revision }, signal);
  expect(previous.document.nodes.card.x).toBe(historyDepth + 1);
  const reverted = await service.navigate({ ref, turn, direction: 'undo', expectedRevision: previous.revision }, signal);
  expect(reverted.document.nodes.card.x).toBe(0);
  expect(reverted.canUndo).toBe(false);
  const restored = await service.navigate({ ref, turn, direction: 'redo', expectedRevision: reverted.revision }, signal);
  expect(restored.document).toEqual(saved.document);
  expect(restored.canRedo).toBe(false);
});

it('compares the actual saved branches across undo and discards stale history on an external replacement', async () => {
  const node = { kind: 'rectangle', width: 30, height: 20, x: 0, y: 0, cornerRadius: 0 };
  const original = { schemaVersion: designDocumentVersion, documentId: 'history', rootIds: ['a', 'b', 'section'],
    nodes: { a: node, b: node, section: { kind: 'frame', x: 90, y: 0, width: 200, height: 200, childIds: [] } } };
  const { service, ref, signal, write } = inMemoryDocument(original);
  const diff = (baseRevision: string) => service.diff(ref, 'history', { baseRevision }, signal);
  const reordered = await service.commit({ ref, expectedRevision: '0', edits: [{ kind: 'reorder', nodeId: 'b', beforeId: 'a' }] }, signal);
  expect((await diff('0')).entries).toEqual([expect.objectContaining({ kind: 'reordered', field: 'rootIds', after: ['b', 'a', 'section'] })]);
  const undone = await service.navigate({ ref, expectedRevision: reordered.revision, direction: 'undo' }, signal);
  expect((await diff('0')).count).toBe(0);
  const moved = await service.commit({ ref, expectedRevision: undone.revision, edits: [{ kind: 'reparent', nodeId: 'a', parentId: 'section', beforeId: null }] }, signal);
  expect((await diff(reordered.revision)).entries).toEqual([expect.objectContaining({ kind: 'moved', id: 'a', before: null, after: 'section', beforeIndex: 1, afterIndex: 0 })]);
  const inserted = await service.commit({ ref, expectedRevision: moved.revision, edits: [
    { kind: 'insert', nodeId: 'c', parentId: null, node: { ...node, kind: 'rectangle' } }, { kind: 'reorder', nodeId: 'c', beforeId: 'section' },
  ] }, signal);
  expect((await diff(moved.revision)).entries).toEqual([expect.objectContaining({ kind: 'added', id: 'c', afterIndex: 1 })]);
  await service.navigate({ ref, expectedRevision: inserted.revision, direction: 'undo' }, signal);
  expect((await diff(inserted.revision)).entries).toEqual([expect.objectContaining({ kind: 'removed', id: 'c', beforeIndex: 1 })]);
  write(JSON.stringify({ ...original, nodes: { ...original.nodes, b: { ...node, name: 'external edit' } } }));
  await expect(diff(reordered.revision)).rejects.toThrow('BASE_REVISION_UNAVAILABLE');
});
