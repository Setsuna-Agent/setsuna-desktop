// @vitest-environment happy-dom

import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { loadYoga } from 'yoga-layout/load';
import { designDocumentVersion, type DesignDocument } from '../../src/contracts/index.js';
import { runDesignSelectionTask } from '../../src/renderer/agent/design-selection-task.js';
import { useDesignAgentActivity } from '../../src/renderer/agent/use-design-agent-activity.js';
import { emptyDesignLibraryResources } from '../../src/renderer/components/design-library-resources.js';
import { defaultDesignCanvasSettings } from '../../src/renderer/context/design-canvas-settings.js';
import { resolveDesignScene } from '../../src/renderer/design-layout.js';
import { DesignTrialStore } from '../../src/runtime/design-trial-store.js';
import { DesignTasks } from '../../src/runtime/design-tasks.js';
import { createEditorFixture } from './support/mount-design-editor.js';

async function openFocusTask(source: DesignDocument | ReturnType<typeof createEditorFixture>, dataDir?: string, selection: string[] = [], threadId = 'chat') {
  const { service: documents, client: editorClient, documentRef: ref } = 'service' in source ? source : createEditorFixture(source);
  const client = new DesignTasks({ resolveOwnedRoot: async () => '/project', cancel: async () => undefined }, documents,
    dataDir ? new DesignTrialStore(dataDir) : undefined);
  const controller = new AbortController();
  const { signal } = controller;
  const layoutEngine = await loadYoga();
  let snapshot = await documents.read(ref, signal);
  const { result, unmount, rerender } = renderHook((version: string) => useDesignAgentActivity(undefined, version),
    { initialProps: snapshot.revision });
  act(() => result.current.setRunning(true));
  const ready = Promise.withResolvers<void>();
  const sessionId = crypto.randomUUID();
  const exchange = runDesignSelectionTask({ client, ref, selection, threadId, sessionId, signal,
    onReady: ready.resolve,
    synchronize: async (signal) => {
      const next = await documents.read(ref, signal);
      if (snapshot.revision !== next.revision) rerender(next.revision);
      snapshot = next;
      return snapshot;
    },
    view() {
      const { document } = snapshot;
      const scene = resolveDesignScene(layoutEngine, document, () => ({ width: 0, height: 0 }));
      return { document, projected: document, scene, layoutEngine, resources: emptyDesignLibraryResources,
        showFocus: result.current.showFocus, onAgentChange: result.current.onAgentChange,
        editor: { client: editorClient, ref, translate: (key) => key, scripts: new Map(), settings: defaultDesignCanvasSettings,
          canvas: () => null, select: vi.fn(), toggleSetting: vi.fn(), deliver: vi.fn() },
        preview: async ([id], _signal, _network, _rect, _scale, _grid, trial) => ({ image: 'data:image/png;base64,AA==', bounds: (trial?.scene ?? scene)[id].paintBounds }) };
    },
  }).catch((error: unknown) => { if (!signal.aborted) throw error; });

  await Promise.race([ready.promise, exchange]);
  const close = async () => {
    controller.abort();
    await exchange;
    unmount();
  };
  const call = (name: Parameters<typeof client.execute>[1], args: Record<string, unknown>) =>
    act(async () => JSON.parse((await client.execute(threadId, name, args, signal)).content));
  return { client, sessionId, signal, call, result, close, documents, ref, snapshot: () => snapshot };
}

it('tracks a child before its first command and releases a tool-free turn without displacing the parent trial', async () => {
  const { client, call, result, close, snapshot } = await openFocusTask({
    schemaVersion: designDocumentVersion, documentId: 'team', rootIds: [], nodes: {},
  });
  const child = { threadId: 'child', turnId: 'first', name: 'Navigation', colorIndex: 0 };
  try {
    await call('design_edit', { revision: snapshot().revision, action: 'insert', dryRun: true, ids: [],
      fields: { kind: 'frame', width: 160, height: 100 } });
    const trial = result.current.trial;
    expect(trial).toBeDefined();
    client.join('chat', child);
    await waitFor(() => expect(result.current.agents).toEqual([child]));
    expect(result.current.trial).toBe(trial);
    await act(() => client.leave(child.threadId, child.turnId));
    expect(result.current.agents).toEqual([]);

    const resumed = { ...child, turnId: 'second' };
    client.join('chat', resumed);
    await waitFor(() => expect(result.current.agents).toEqual([resumed]));
    await act(() => client.leave(child.threadId, child.turnId));
    expect(result.current.agents).toEqual([resumed]);
    expect(result.current.trial).toBe(trial);
    act(() => result.current.setRunning(false));
    expect(result.current.agents).toBeUndefined();
  } finally { await close(); }
});

it('tracks a cross-board preview, then retains the deleted target until the next focus takes over', async () => {
  const source: DesignDocument = { schemaVersion: designDocumentVersion, documentId: 'focus', rootIds: ['chart', 'nav'], nodes: {
    chart: { kind: 'frame', x: 0, y: 0, width: 160, height: 100, childIds: ['plot'] },
    plot: { kind: 'frame', x: 10, y: 10, width: 90, height: 60, childIds: ['line', 'label'] },
    line: { kind: 'rectangle', x: 4, y: 3, width: 45, height: 2, cornerRadius: 0 },
    label: { kind: 'rectangle', x: 6, y: 8, width: 20, height: 8, cornerRadius: 0 },
    nav: { kind: 'frame', x: 240, y: 0, width: 100, height: 120, childIds: ['indicator'] },
    indicator: { kind: 'rectangle', name: 'Navigation indicator', x: 4, y: 8, width: 2, height: 16, cornerRadius: 0 },
  } };
  const { client, signal, result, close, snapshot } = await openFocusTask(source);
  try {
    const indicator = { boardId: 'nav', ids: ['indicator'], point: { x: 246, y: 24 } };
    await act(async () => { await client.execute('chat', 'design_preview', { ids: ['indicator', 'line', 'label'] }, signal); });
    expect(result.current.focus).toEqual([indicator, { boardId: 'chart', ids: ['line', 'label'], point: { x: 59, y: 26 } }]);
    await act(async () => { await client.execute('chat', 'design_inspect', { name: 'Navigation indicator' }, signal); });
    expect(result.current.focus).toEqual([indicator]);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await act(async () => {
      await client.execute('chat', 'design_edit', { action: 'delete', ids: ['indicator'], revision: snapshot().revision }, signal);
      await client.execute('chat', 'design_preview', { ids: ['chart'] }, signal);
    });
    expect(snapshot().document.nodes.indicator).toBeUndefined();
    expect(result.current.focus).toEqual([indicator]);

    act(() => vi.advanceTimersByTime(650));
    expect(result.current.focus).toEqual([{ boardId: 'chart', ids: ['chart'], point: { x: 160, y: 100 } }]);
    await act(async () => { await client.execute('chat', 'design_inspect', { name: 'Navigation indicator' }, signal); });
    expect(result.current.focus).toBeUndefined();
  } finally {
    vi.useRealTimers();
    await close();
  }
});

it('follows the temporary board and its new children without exposing a trial to saved reads or other revisions', async () => {
  const { client, sessionId, signal, call, result, close, documents, ref, snapshot } = await openFocusTask({
    schemaVersion: designDocumentVersion, documentId: 'draft', rootIds: [], nodes: {},
  });
  const { revision } = snapshot();
  const board = { revision, action: 'insert', dryRun: true, ids: [], fields: { kind: 'frame', width: 420, height: 320 } };
  try {
    const first = await call('design_edit', board);
    const id = first.feedback[0].id;
    expect(result.current.trial?.projected.rootIds).toEqual([id]);
    expect(result.current.focus?.[0].boardId).toBe(id);

    const second = await call('design_edit', { ...board, trialId: first.trialId, ids: [id],
      fields: { kind: 'rectangle', name: 'content', width: 36, height: 28 } });
    const child = second.feedback[0].id;
    expect(result.current.trial?.scene[child].parentId).toBe(id);
    expect(result.current.focus?.[0].ids).toEqual([child]);
    expect((await call('design_inspect', { mode: 'index', scope: 'document' })).rootCount).toBe(0);
    expect(result.current.trial?.projected.rootIds).toEqual([id]);

    // A clarification can be sampled between planning and preview. Its first tool may have no target.
    const clientId = 'clarification';
    await client.bindInput({ sessionId, clientId, selection: [] });
    client.scope('chat', 'turn', clientId);
    await act(async () => {
      const receipt = await client.execute('chat', 'design_inspect', { mode: 'index', ids: [] }, signal,
        'turn', { inputClientId: clientId, networkAccess: false });
      expect(JSON.parse(receipt.content).activeTrial.trialId).toBe(second.trialId);
    });
    expect(result.current.trial?.scene[child].parentId).toBe(id);
    const { trialId } = second;
    await call('design_preview', { trialId, ids: [id] });
    expect(result.current.focus?.[0].ids).toEqual([id]);
    await call('design_inspect', { trialId, mode: 'index', name: 'content' });
    expect(result.current.focus?.[0].ids).toEqual([child]);
    await call('design_edit', { action: 'discardTrial', revision, trialId });
    expect(result.current.trial).toBeUndefined();
    expect(result.current.focus).toBeUndefined();
    expect(await documents.read(ref, signal)).toMatchObject({ revision, document: { rootIds: [] } });

    const restarted = await call('design_edit', board);
    expect(result.current.trial).toBeDefined();
    const changed = await documents.commit({ ref, expectedRevision: revision, edits: [
      { kind: 'insert', nodeId: 'other', parentId: null, node: { kind: 'frame', childIds: [], x: 0, y: 0, width: 200, height: 200 } },
    ] }, signal);
    await act(async () => {
      await expect(client.execute('chat', 'design_edit', { action: 'commitTrial', trialId: restarted.trialId, revision }, signal))
        .rejects.toThrow('REVISION_CONFLICT');
    });
    expect(result.current.trial).toBeUndefined();
    expect(result.current.focus).toBeUndefined();
    expect(snapshot().revision).toBe(changed.revision);
  } finally { await close(); }
});

it('shows only approved trials, keeps focus on commit, and clears unsaved activity on stop', async () => {
  const { client, signal, call, result, close, documents, ref, snapshot } = await openFocusTask({
    schemaVersion: designDocumentVersion, documentId: 'draft', rootIds: ['board'], nodes: {
      board: { kind: 'frame', name: 'Original', x: 0, y: 0, width: 160, height: 100, childIds: [] },
    },
  });
  const { revision } = snapshot();
  const edit = { revision, action: 'update', dryRun: true, ids: ['board'], fields: { name: 'Candidate' } };
  try {
    const { trialId } = await call('design_edit', edit);
    const denied = { ...edit, fields: { name: 'Denied' } };
    await act(async () => {
      await expect(client.execute('chat', 'design_edit', denied, signal, undefined, { readOnly: true, networkAccess: false })).rejects.toThrow('not allowed');
    });
    expect(result.current.trial?.projected.nodes.board.name).toBe('Candidate');
    expect(snapshot().document.nodes.board.name).toBe('Original');
    const saved = await call('design_edit', { revision, action: 'commitTrial', trialId });
    expect(saved.applied).toBe(true);
    expect(result.current.trial).toBeUndefined();
    expect(result.current.focus?.[0].ids).toEqual(['board']);
    expect(snapshot().document.nodes.board.name).toBe('Candidate');

    await call('design_edit', { ...edit, revision: saved.revision, fields: { name: 'Unfinished' } });
    expect(result.current.trial?.projected.nodes.board.name).toBe('Unfinished');
    act(() => result.current.setRunning(false));
    expect(result.current.trial).toBeUndefined();
    expect(result.current.focus).toBeUndefined();
    expect(await documents.read(ref, signal)).toMatchObject({ revision: saved.revision, document: snapshot().document });
  } finally { await close(); }
});

it.each(['a', 'b'])('respects a follow-up on board %s after the agent changes the selection from a to b', async target => {
  const frame = { kind: 'frame', childIds: [], x: 0, y: 0, width: 180, height: 120 } as const;
  const task = await openFocusTask({ schemaVersion: designDocumentVersion, documentId: 'selection', rootIds: ['a', 'b'],
    nodes: { a: frame, b: { ...frame, x: 200 } } }, undefined, ['a']);
  const { client, sessionId, signal, call } = task;
  try {
    const { revision } = task.snapshot();
    await call('design_view', { action: 'select', ids: ['b'] });
    const { trialId } = await call('design_edit', { revision, action: 'update', dryRun: true, fields: { name: 'B trial' } });
    await expect(client.execute('chat', 'design_view', { action: 'select' }, signal)).rejects.toThrow('ids');
    expect((await call('design_inspect', { mode: 'index', trialId })).layers[0].name).toBe('B trial');
    await client.bindInput({ sessionId, clientId: 'followup', selection: [target] });
    await act(async () => {
      const saved = await client.execute('chat', 'design_inspect', { mode: 'index' }, signal, 'turn',
        { networkAccess: false, inputClientId: 'followup' });
      expect(JSON.parse(saved.content).layers[0].id).toBe(target);
    });
    const commit = { revision, action: 'commitTrial', trialId };
    if (target === 'b') {
      expect(task.result.current.trial?.projected.nodes.b.name).toBe('B trial');
      await call('design_edit', commit);
      expect(task.snapshot().document.nodes.b.name).toBe('B trial');
      expect(task.snapshot().document.nodes.a.name).toBeUndefined();
      return;
    }
    expect(task.result.current.trial).toBeUndefined();
    await expect(client.execute('chat', 'design_edit', commit, signal)).rejects.toThrow('expired');
    await call('design_edit', { revision, action: 'update', fields: { name: 'A saved' } });
    expect(task.snapshot().document.nodes.a.name).toBe('A saved');
    expect(task.snapshot().document.nodes.b.name).toBeUndefined();
  } finally { await task.close(); }
});

it('recovers a checked plan after a restart only for its owner and scope, then commits the original layer IDs once', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'design-trial-'));
  const source: DesignDocument = { schemaVersion: designDocumentVersion, documentId: 'recovery', rootIds: ['a', 'b'], nodes: {
    a: { kind: 'frame', childIds: [], x: 0, y: 0, width: 180, height: 120 },
    b: { kind: 'frame', childIds: [], x: 240, y: 0, width: 180, height: 120 },
  } };
  const index = { mode: 'index', ids: [] };
  const draft = createEditorFixture(source);
  let task = await openFocusTask(draft, directory, ['a']);
  try {
    // Saving a sibling temporarily extends the tool's reach. The user still selected only A.
    const { revision } = await task.call('design_edit', { revision: task.snapshot().revision, action: 'duplicate', ids: ['a'] });
    const insert = await task.call('design_edit', { revision, dryRun: true, action: 'insert', ids: ['a'],
      fields: { name: 'Original', ref: 'mark', kind: 'rectangle', width: 22, height: 16 } });
    const layerId = insert.feedback[0].id;
    const latest = await task.call('design_edit', { revision, dryRun: true, trialId: insert.trialId,
      action: 'update', ids: [layerId], fields: { name: 'Checked' } });
    expect(latest.checkpointed).toBe(true);
    const restore = { revision, action: 'restoreTrial', trialId: latest.trialId };
    await task.client.bindInput({ sessionId: task.sessionId, selection: ['b'], clientId: 'retarget' });
    await act(async () => {
      await task.client.execute('chat', 'design_inspect', index, task.signal, 'turn', { networkAccess: false, inputClientId: 'retarget' });
    });
    expect(task.result.current.trial).toBeUndefined();
    await expect(task.call('design_edit', restore)).rejects.toThrow('expired');
    await task.close();

    task = await openFocusTask(draft, directory, ['a'], 'other-chat');
    expect((await task.call('design_inspect', index)).recoverableTrial).toBeUndefined();
    await expect(task.call('design_edit', restore)).rejects.toThrow('expired');
    await task.close();

    task = await openFocusTask(draft, directory, ['a']);
    expect(await task.call('design_inspect', index)).toMatchObject({ revision, recoverableTrial: {
      trialId: latest.trialId, trialOperations: 2,
    } });
    expect(task.result.current.trial).toBeUndefined();
    await expect(task.call('design_edit', { ...restore, action: 'commitTrial' })).rejects.toThrow('expired');
    const recovered = await task.call('design_edit', { ...restore, responseMode: 'compact' });
    expect(recovered).toMatchObject({ applied: false, validated: true, trialOperations: 2, refs: { mark: layerId } });
    expect(task.result.current.trial?.projected.nodes[layerId].name).toBe('Checked');
    expect(task.snapshot().document.nodes[layerId]).toBeUndefined();
    const continued = await task.call('design_edit', { revision, action: 'update', ids: [layerId], dryRun: true,
      trialId: recovered.trialId, fields: { name: 'Final' } });
    expect(continued.trialOperations).toBe(3);
    const saved = await task.call('design_edit', { revision, action: 'commitTrial', trialId: continued.trialId });
    expect(saved.refs).toEqual({ mark: layerId });
    expect(task.snapshot().document.nodes[layerId].name).toBe('Final');
    const undo = await task.documents.navigate({ ref: task.ref, expectedRevision: saved.revision, direction: 'undo' }, task.signal);
    expect(undo.document.nodes[layerId]).toBeUndefined();
    expect(await readdir(path.join(directory, 'features', 'design', 'trials'))).toEqual([]);
  } finally {
    await task.close();
    await rm(directory, { recursive: true, force: true });
  }
});
