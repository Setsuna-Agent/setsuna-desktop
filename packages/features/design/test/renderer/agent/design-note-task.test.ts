import { expect, it, vi } from 'vitest';
import { loadYoga } from 'yoga-layout/load';
import { designDocumentVersion, type DesignDocument } from '../../../src/contracts/document.js';
import { runDesignSelectionTask } from '../../../src/renderer/agent/design-selection-task.js';
import { emptyDesignLibraryResources } from '../../../src/renderer/components/design-library-resources.js';
import { resolveDesignScene } from '../../../src/renderer/design-layout.js';
import { DesignDocumentService } from '../../../src/runtime/design-document-service.js';
import { DesignTasks } from '../../../src/runtime/design-tasks.js';

it('saves an undoable note from a selected layer and keeps arrow targets in its bound scope', async () => {
  const board = { kind: 'frame' as const, x: 100, y: 200, width: 320, height: 160, childIds: ['button'] };
  const document: DesignDocument = { schemaVersion: designDocumentVersion, documentId: 'review', rootIds: ['checkout', 'other'], nodes: {
    checkout: board, other: { ...board, x: 500, childIds: [] },
    button: { kind: 'rectangle', x: 12, y: 9, width: 50, height: 18, cornerRadius: 4 },
  } };
  let content = JSON.stringify(document);
  let revision = 0;
  const documents = new DesignDocumentService({ create: vi.fn(), withDocument: (_ref, _signal, use) => use({
    key: document.documentId, read: async () => ({ content, revision: String(revision) }),
    replace: async (next) => { content = next; return String(++revision); },
  }) });
  const tasks = new DesignTasks({ resolveOwnedRoot: async () => '/project', cancel: async () => undefined }, documents);
  const ref = { projectId: 'project', path: 'review.design.json' };
  const controller = new AbortController();
  const { signal } = controller;
  const layoutEngine = await loadYoga();
  let snapshot = await documents.read(ref, signal);
  const ready = Promise.withResolvers<void>();
  const exchange = runDesignSelectionTask({ client: tasks, ref, selection: ['button'], threadId: 'review-chat', signal,
    onReady: ready.resolve, approve: async () => true,
    synchronize: async (signal) => snapshot = await documents.read(ref, signal),
    view() {
      const { document } = snapshot;
      const scene = resolveDesignScene(layoutEngine, document, () => ({ width: 0, height: 0 }));
      return { document, projected: document, scene, layoutEngine, resources: emptyDesignLibraryResources,
        preview: async () => { throw new Error('Unexpected preview request.'); } };
    },
  }).catch((error: unknown) => { if (!signal.aborted) throw error; });

  const addNote = async (fields: Record<string, unknown>) => {
    const result = await tasks.execute('review-chat', 'design_edit', { action: 'addNote', revision: snapshot.revision, fields }, signal);
    return JSON.parse(result.content);
  };
  try {
    await Promise.race([ready.promise, exchange]);
    const first = await addNote({ text: 'Check the empty state.' });
    expect(first).toMatchObject({ applied: true, refreshed: true, annotationId: expect.any(String) });
    const note = { id: first.annotationId, kind: 'note', text: 'Check the empty state.', anchor: { frameId: 'checkout', x: 86, y: 9 } };
    expect(JSON.parse(content).annotations).toEqual([note]);

    const anchor = { frameId: 'checkout', x: 32, y: 50 };
    const target = { frameId: 'checkout', x: 37, y: 18 };
    await expect(addNote({ text: 'Out of scope', anchor, target: { ...target, frameId: 'other' } })).rejects.toThrow('outside the bound selection');
    await expect(addNote({ text: 'Another board', anchor, target: { x: 537, y: 218 } })).rejects.toThrow('outside the bound selection');
    const callout = await addNote({ text: 'Confirm the label.', anchor: { x: 132, y: 250 }, target: { x: 137, y: 218 } });
    expect(JSON.parse(content).annotations).toEqual([note, { id: callout.annotationId, kind: 'note', text: 'Confirm the label.', anchor, target }]);
    const undone = await documents.navigate({ ref, direction: 'undo', expectedRevision: callout.revision }, signal);
    expect(undone.document.annotations).toMatchObject([note]);
  } finally {
    controller.abort();
    await exchange;
  }
});
