// @vitest-environment happy-dom

import { ToastProvider, UiProvider } from '@setsuna-desktop/renderer-ui';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { designDocumentVersion } from '../../../src/contracts/index.js';
import type { DesignChatBinding } from '../../../src/renderer/agent/DesignChatBridge.js';
import DesignWorkspace, { type DesignWorkspaceLocation } from '../../../src/renderer/DesignWorkspace.js';
import { DesignTasks } from '../../../src/runtime/design-tasks.js';
import { createEditorFixture } from '../support/mount-design-editor.js';

function mountDraftWorkspace() {
  const board = { kind: 'frame', x: 0, y: 0, width: 200, height: 100, childIds: [] } as const;
  const original = createEditorFixture({ schemaVersion: designDocumentVersion, documentId: 'overview', rootIds: ['board'],
    nodes: { board: { ...board, name: 'Overview' } } }, undefined, { documentPath: 'overview.design.json' });
  const other = createEditorFixture({ schemaVersion: designDocumentVersion, documentId: 'details', rootIds: ['board'],
    nodes: { board: { ...board, name: 'Details' } } }, undefined, { documentPath: 'details.design.json' });
  const drafts = new Map([original, other].map((draft) => [draft.documentRef.path, draft]));
  const read: typeof original.client.read = (ref, signal) => drafts.get(ref.path)!.client.read(ref, signal);
  const cancel = vi.fn(async () => undefined);
  const tasks = new DesignTasks({ resolveOwnedRoot: async () => '/project', cancel }, {
    read,
    withSnapshot: (ref, signal, use) => drafts.get(ref.path)!.service.withSnapshot(ref, signal, use),
    revisionPair: (ref, ...args) => drafts.get(ref.path)!.service.revisionPair(ref, ...args),
    diff: (ref, ...args) => drafts.get(ref.path)!.service.diff(ref, ...args),
    commit: (input, ...args) => drafts.get(input.ref.path)!.service.commit(input, ...args),
  });
  const client = { ...original.client, read, tasks, listEntries: async () => [...drafts.keys()].map((path) => ({ path })) };
  const projects = [{ id: 'project', name: 'Project', roots: [{ id: 'root', path: '/project' }], createdAt: '', updatedAt: '' }];
  const bindings = new Map<string, DesignChatBinding>();
  const onBusyChange = vi.fn();
  const translate = (key: string) => key;
  const watchDirectories = () => () => undefined;
  function Workspace() {
    const [location, setLocation] = useState<DesignWorkspaceLocation | null>(original.documentRef);
    return <DesignWorkspace client={client} projects={projects} location={location} onLocationChange={setLocation}
      onBusyChange={onBusyChange} watchDirectories={watchDirectories} translate={translate} renderChat={(binding) => {
        bindings.set(binding.documentId, binding);
        return <textarea aria-label={`Chat ${binding.documentId}`} />;
      }} />;
  }
  const view = render(<UiProvider locale="en-US"><ToastProvider><Workspace /></ToastProvider></UiProvider>);
  async function openDraft(path: string) {
    fireEvent.click(screen.getByRole('button', { name: 'feature.design.backToDocuments' }));
    fireEvent.click(await screen.findByRole('button', { name: `Project / ${path}` }));
  }
  async function startChat(documentId: string, threadId: string) {
    const binding = bindings.get(documentId)!;
    await act(async () => { binding.onBusyChange!(true); await binding.bind(threadId); });
    return binding;
  }
  return { original, other, tasks, openDraft, startChat, cancel, onBusyChange, view };
}

it('keeps each draft bound to its own running task when opening another draft', async () => {
  const { tasks, original, other, openDraft, startChat, cancel, onBusyChange, view } = mountDraftWorkspace();
  try {
    fireEvent.click(await screen.findByRole('button', { name: 'feature.design.expandSidebar' }));
    const overviewChat = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Chat overview' });
    fireEvent.change(overviewChat, { target: { value: 'Outline the next step' } });
    const overviewTask = await startChat('overview', 'overview-thread');
    await openDraft(other.documentRef.path);
    fireEvent.click(await screen.findByRole('button', { name: 'feature.design.expandSidebar' }));
    await screen.findByRole('textbox', { name: 'Chat details' });
    const detailsTask = await startChat('details', 'details-thread');
    const signal = new AbortController().signal;
    await act(async () => {
      // An old model can still send a retired tool name even when it is absent from the schema.
      await expect(tasks.execute('overview-thread', 'design_document' as Parameters<typeof tasks.execute>[1],
        { action: 'delete', path: other.documentRef.path }, signal)).rejects.toThrow('Design tool unavailable');
      const edit = await tasks.execute('overview-thread', 'design_edit', { action: 'update', revision: (await original.read()).revision,
        fields: { name: 'Updated overview' } }, signal);
      expect(JSON.parse(edit.content)).toMatchObject({ applied: true, refreshed: true });
    });
    expect((await original.read()).document.nodes.board.name).toBe('Updated overview');
    expect((await other.read()).document.nodes.board.name).toBe('Details');

    await openDraft(original.documentRef.path);
    expect((await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Chat overview' })).value).toBe('Outline the next step');
    expect(cancel).not.toHaveBeenCalled();
    await act(async () => { await overviewTask.release(); overviewTask.onBusyChange!(false); });
    expect(onBusyChange.mock.calls).toEqual([[true]]);
    await act(async () => {
      const edit = await tasks.execute('details-thread', 'design_edit', { action: 'update', revision: (await other.read()).revision,
        fields: { name: 'Updated details' } }, signal);
      expect(JSON.parse(edit.content)).toMatchObject({ applied: true });
    });
    expect((await other.read()).document.nodes.board.name).toBe('Updated details');
    await act(async () => { await detailsTask.release(); detailsTask.onBusyChange!(false); });
    expect(onBusyChange.mock.calls).toEqual([[true], [false]]);
  } finally {
    view.unmount();
    await tasks.dispose();
  }
});
