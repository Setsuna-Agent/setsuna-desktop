// @vitest-environment happy-dom

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Util } from 'konva/lib/Util.js';
import { expect, it, vi } from 'vitest';
import { designDocumentVersion } from '../../../src/contracts/document.js';
import { parseDesignSelectionMentions, resolveDesignInputSelection } from '../../../src/contracts/design-selection-mention.js';
import type { DesignChatBinding } from '../../../src/renderer/agent/DesignChatBridge.js';
import { readComments, sendComments, updateComments, type DesignComment } from '../../../src/renderer/review/design-comments.js';
import { DesignTasks } from '../../../src/runtime/design-tasks.js';
import { drawing, mountEditor } from '../support/mount-design-editor.js';

type Feedback = Parameters<NonNullable<DesignChatBinding['subscribeFeedback']>>[0];

async function start(documentId: string, grouped = false, saveGate?: Promise<void>) {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(960);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(640);
  const metrics = { save() {}, restore() {}, measureText: (text: string) => ({ width: text.length * 8 }) };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(metrics as unknown as CanvasRenderingContext2D);
  vi.spyOn(Util, 'isCanvasFarblingActive').mockReturnValue(false);
  let chat!: DesignChatBinding;
  let tasks!: DesignTasks;
  const frame = { kind: 'frame', width: 320, height: 520, x: 0, y: 0, childIds: [] } as const;
  const editor = await mountEditor({ schemaVersion: designDocumentVersion, documentId,
    rootIds: grouped ? ['a', 'b', 'c'] : ['a', 'b'],
    alternatives: grouped ? [{ boardIds: ['a', 'b', 'c'], adoptedId: 'a' }] : undefined,
    nodes: { a: { ...frame, name: 'First' }, b: { ...frame, name: 'Second', x: 420 },
      ...(grouped && { c: { ...frame, name: 'Third', x: 840, childIds: ['nav'] },
        nav: { ...frame, name: 'Navigation', height: 60, childIds: ['home', 'profile'] },
        home: { kind: 'text', name: 'Link', text: 'Home', x: 0, y: 0, width: 90, fontSize: 14 },
        profile: { kind: 'text', name: 'Link', text: 'My account', x: 100, y: 0, width: 90, fontSize: 14 } }) } }, saveGate, {
    renderChat: (binding) => { chat = binding; return null; },
    tasks: (service) => (tasks = new DesignTasks({ resolveOwnedRoot: async () => '/project', cancel: async () => undefined }, service)),
  });
  const surface = await screen.findByRole('region', { name: 'feature.design.canvas' });
  const signal = new AbortController().signal;
  async function edit(args: Record<string, unknown>) {
    const revision = (await editor.read()).revision;
    return JSON.parse((await tasks.execute(documentId, 'design_edit', { revision, ...args }, signal)).content);
  }
  return { ...editor, tasks, surface, edit, binding: () => chat,
    bind: (ids?: string[]) => act(() => chat.bind(documentId, ids)), release: () => act(() => chat.release()) };
}

const button = (name: string) => screen.getByRole('button', { name: 'feature.design.' + name });

function placeComment(surface: HTMLElement, layerId: string) {
  drawing.hit = layerId;
  fireEvent.pointerDown(surface, { button: 0, pointerId: 1, clientX: layerId === 'a' ? 200 : 700, clientY: 110 });
  return screen.getByRole('textbox', { name: 'feature.design.tool.comment' });
}

function comment(surface: HTMLElement, layerId: string, text: string) {
  const field = placeComment(surface, layerId);
  fireEvent.change(field, { target: { value: text } });
  fireEvent.keyDown(field, { key: 'Enter' });
}

it('creates editable alternatives alongside the original, then routes implicit and explicit edits independently after adoption', async () => {
  const editor = await start('choices');
  try {
    await editor.bind(['a']);
    const layers = ['Gallery', 'List'].map((name) => ({ kind: 'frame', name, width: 320, height: 520,
      children: [{ kind: 'rectangle', width: 160, height: 80 }] }));
    const args = { action: 'alternatives', ids: [], fields: { layers } };
    await act(async () => {
      expect(await editor.edit({ ...args, dryRun: true })).toMatchObject({ validated: true });
      expect((await editor.read()).document.rootIds).toEqual(['a', 'b']);
      expect(await editor.edit(args)).toMatchObject({ applied: true, refreshed: true });
    });
    await editor.release();
    const { nodes, alternatives } = (await editor.read()).document;
    const [gallery, list] = alternatives![0].boardIds;
    expect(nodes[gallery].x).toBeGreaterThan(nodes.b.x + 320);
    expect(nodes[list].x).toBeGreaterThan(nodes[gallery].x + 320);
    expect(nodes[list]).toMatchObject({ kind: 'frame', childIds: [expect.any(String)] });
    const listBoard = nodes[list];
    if (listBoard.kind !== 'frame') throw new Error('Expected an editable board.');
    const pick = vi.fn();
    editor.binding().subscribePicks!(() => pick);
    editor.surface.setPointerCapture = () => undefined;
    fireEvent.keyDown(editor.surface, { key: 'v', code: 'KeyV' });
    drawing.hit = listBoard.childIds[0];
    const point = { button: 0, pointerId: 1, clientX: 600, clientY: 100 };
    fireEvent.pointerDown(editor.surface, point);
    fireEvent.pointerUp(editor.surface, point);
    expect(pick).toHaveBeenLastCalledWith(expect.objectContaining({ boards: [list], ids: [listBoard.childIds[0]] }));
    fireEvent.click(button('review.prev'));
    expect(pick).toHaveBeenLastCalledWith(expect.objectContaining({ ids: [gallery] }));
    fireEvent.click(button('review.next'));
    fireEvent.keyDown(editor.surface, { key: 'Escape' });
    fireEvent.click(button('review.overview'));
    expect(pick).toHaveBeenLastCalledWith(expect.objectContaining({ ids: [list] }));
    fireEvent.pointerDown(editor.surface, point);
    fireEvent.pointerUp(editor.surface, point);
    // Panning over another option must not move its layers or change the adoption target.
    fireEvent.keyDown(editor.surface, { key: 'h', code: 'KeyH' });
    drawing.hit = gallery;
    fireEvent.pointerDown(editor.surface, { ...point, buttons: 1 });
    fireEvent.pointerMove(editor.surface, { ...point, buttons: 1, clientX: 450 });
    fireEvent.pointerUp(editor.surface, { ...point, clientX: 420 });
    expect((await editor.read()).document.alternatives?.[0].adoptedId).toBeUndefined();
    fireEvent.click(button('review.adopt'));
    await waitFor(async () => expect((await editor.read()).document.alternatives?.[0].adoptedId).toBe(list));
    expect((await editor.read()).document.nodes).toEqual(nodes);
    fireEvent.click(button('review.prev'));
    expect(pick).toHaveBeenLastCalledWith(expect.objectContaining({ ids: [gallery] }));
    fireEvent.keyDown(editor.surface, { key: 'Escape' });
    fireEvent.click(button('undo'));
    await waitFor(async () => expect((await editor.read()).document.alternatives?.[0].adoptedId).toBeUndefined());
    fireEvent.click(button('redo'));
    await waitFor(async () => expect((await editor.read()).document.alternatives?.[0].adoptedId).toBe(list));
    await editor.bind();
    await act(async () => { await editor.edit({ action: 'update', fields: { name: 'Chosen' } }); });
    await editor.release();
    await editor.bind(['a']);
    await act(async () => { await editor.edit({ action: 'update', fields: { name: 'Explicit' } }); });
    expect((await editor.read()).document.nodes).toMatchObject({ a: { name: 'Explicit' }, b: { name: 'Second' },
      [list]: { name: 'Chosen' }, [gallery]: { name: 'Gallery' } });
    await editor.release();
    const request = vi.fn(async (_input: string) => true);
    editor.binding().subscribeFeedback!(request);
    fireEvent.click(button('review.implement'));
    await waitFor(() => expect(request).toHaveBeenCalledOnce());
    expect(parseDesignSelectionMentions(request.mock.calls[0][0])[0].reference.ids).toEqual(['a']);
  } finally { await editor.release(); await editor.tasks.dispose(); }
});

it('waits for adoption to save and respects a later pick while the write is pending', async () => {
  const save = Promise.withResolvers<void>();
  const editor = await start('slow-adoption', true, save.promise);
  const send = vi.fn(async (_input: string) => true);
  const disconnect = editor.binding().subscribeFeedback!(send);
  try {
    fireEvent.click(button('review.overview'));
    fireEvent.click(await screen.findByRole('button', { name: 'Second' }));
    fireEvent.click(button('review.adopt'));
    await waitFor(() => expect(editor.replace).toHaveBeenCalledOnce());
    fireEvent.click(button('review.continue'));
    fireEvent.click(button('review.next'));
    await act(async () => { save.resolve(); await editor.commit.mock.results[0].value; });
    expect(send).not.toHaveBeenCalled();
    // Moving back from Third must land on Second, even if its save finished after the move.
    fireEvent.click(button('review.prev'));
    await act(async () => { fireEvent.click(button('review.continue')); });
    expect(resolveDesignInputSelection(send.mock.calls[0][0]).selection?.ids).toEqual(['b']);
  } finally { save.resolve(); disconnect(); await editor.tasks.dispose(); }
});

it('continues the adopted board with only its pending feedback, then allows switching direction from the new screen', async () => {
  const editor = await start('continue', true);
  const accepted = Promise.withResolvers<boolean>();
  const send = vi.fn(async (_input: string) => true).mockResolvedValueOnce(false).mockReturnValueOnce(accepted.promise);
  const disconnect = editor.binding().subscribeFeedback!(send);
  const pickChild = () => act(() => editor.binding().reveal!({
    documentId: 'continue', boards: ['c'], ids: ['nav'], label: 'Navigation',
  }));
  try {
    fireEvent.click(button('tool.comment'));
    comment(editor.surface, 'a', 'Larger title');
    comment(editor.surface, 'nav', 'Compact navigation');
    fireEvent.click(button('review.close'));
    pickChild();
    fireEvent.keyDown(editor.surface, { key: 'h', code: 'KeyH' });
    await act(async () => { fireEvent.click(button('review.adopt')); });
    expect(send).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(button('review.continue')); });
    pickChild();
    fireEvent.click(button('review.continue'));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    // The comment tool replaces the entire option toolbar while the chat is still accepting the turn.
    fireEvent.click(button('tool.comment'));
    fireEvent.click(button('review.close'));
    fireEvent.click(button('review.continue'));
    await act(async () => { accepted.resolve(true); });
    expect(send).toHaveBeenCalledTimes(2);
    const request = send.mock.calls[1][0];
    expect(request).toBe(send.mock.calls[0][0]);
    expect(request).toContain('Compact navigation');
    expect(request).not.toContain('Larger title');
    const target = resolveDesignInputSelection(request);
    expect(target.selection).toEqual({ documentId: 'continue', ids: ['c', 'nav'] });
    await editor.bind([...target.selection!.ids]);
    await act(async () => {
      await editor.edit({ action: 'update', ids: ['nav'], fields: { height: 44 } });
      await editor.edit({ action: 'insert', ids: [], fields: { kind: 'frame', name: 'Detail', width: 320, height: 520, x: 1260 } });
    });
    await editor.release();
    const { document } = await editor.read();
    expect(document.nodes.nav.height).toBe(44);
    expect(document.alternatives).toEqual([{ boardIds: ['a', 'b', 'c'], adoptedId: 'c' }]);
    fireEvent.click(button('review.overview'));
    fireEvent.click(await screen.findByRole('button', { name: 'First' }));
    await act(async () => { fireEvent.click(button('review.adopt')); });
    await act(async () => { fireEvent.click(button('review.continue')); });
    expect(send.mock.calls[2][0]).toContain('Larger title');
    expect(resolveDesignInputSelection(send.mock.calls[2][0]).selection?.ids).toEqual(['a']);
    await act(async () => { fireEvent.click(button('review.undoAdopt')); });
    expect((await editor.read()).document.alternatives?.[0].adoptedId).toBeUndefined();
    pickChild();
    await act(async () => { fireEvent.click(button('review.adopt')); });
    await act(async () => { fireEvent.click(button('review.continue')); });
    expect(resolveDesignInputSelection(send.mock.calls[3][0]).selection?.ids).toEqual(['c']);
    expect(send.mock.calls[3][0]).not.toContain('Compact navigation');
  } finally { accepted.resolve(false); disconnect(); await editor.release(); await editor.tasks.dispose(); }
});

it('keeps unsent pins across tool switches, retries one batch with the original targets and excludes accepted feedback', async () => {
  const editor = await start('comments');
  const send = vi.fn(async (_input: string) => true).mockResolvedValueOnce(false);
  const disconnect = editor.binding().subscribeFeedback!(send);
  try {
    fireEvent.click(button('tool.comment'));
    const draft = placeComment(editor.surface, 'b');
    fireEvent.change(draft, { target: { value: 'Discard this note' } });
    // Clicking a provisional pin resumes its draft without saving it or consuming its number.
    fireEvent.click(screen.getByRole('button', { name: /^#1 /, pressed: true }));
    fireEvent.keyDown(draft, { key: 'Escape' });
    comment(editor.surface, 'a', 'Larger title');
    comment(editor.surface, 'b', 'Shorter subtitle');
    await act(async () => { fireEvent.click(button('review.send')); });
    fireEvent.click(button('review.close'));
    fireEvent.click(button('tool.comment'));
    await act(async () => {
      fireEvent.click(button('review.send'));
      fireEvent.click(button('review.send'));
    });
    expect(send).toHaveBeenCalledTimes(2);
    const batch = send.mock.calls[1][0];
    expect(batch).toBe(send.mock.calls[0][0]);
    expect(parseDesignSelectionMentions(batch).map(({ reference }) => reference.ids)).toEqual([['a'], ['b']]);
    expect(batch).toContain('#1 ');
    expect(batch).not.toContain('Discard this note');
    expect(batch).toContain('Shorter subtitle');
    comment(editor.surface, 'a', 'Left align');
    await act(async () => { fireEvent.click(button('review.send')); });
    expect(send.mock.calls[2][0]).toContain('Left align');
    expect(send.mock.calls[2][0]).not.toContain('Larger title');
    expect(editor.commit).not.toHaveBeenCalled();
  } finally { disconnect(); await editor.tasks.dispose(); }
});

it('merges a late chat acknowledgement with edits and additions from another window', async () => {
  const key = 'comments-' + crypto.randomUUID();
  const pin: DesignComment = { id: 'a', layerId: 'layer', text: 'First', number: 1, x: 0, y: 0, state: 'draft' };
  const pending = [pin, { ...pin, id: 'b', text: 'Second', number: 2 }];
  const sending = Promise.withResolvers<void>();
  const response = Promise.withResolvers<boolean>();
  try {
    await updateComments(key, () => pending);
    const delivery = sendComments(key, pending, () => { sending.resolve(); return response.promise; });
    await sending.promise;
    await updateComments(key, current => [...current.map(item => item.id === 'a' ? { ...item, text: 'Revised' } : item),
      { ...pin, id: 'c', text: 'Third', number: 3 }]);
    response.resolve(true);
    await delivery;
    const retry = vi.fn(async () => true);
    await sendComments(key, pending, retry);
    expect(retry).not.toHaveBeenCalled();
    expect(readComments(key).map(item => [item.text, item.state])).toEqual([
      ['Revised', 'draft'], ['Second', 'sent'], ['Third', 'draft'],
    ]);
  } finally {
    response.resolve(false);
    localStorage.removeItem(key);
  }
});

it('mixes sources picked from other boards without changing adoption, then appends independent working copies', async () => {
  const editor = await start('mix', true);
  const send = vi.fn(async (_input: string) => true).mockResolvedValueOnce(false);
  const disconnect = editor.binding().subscribeFeedback!(send);
  try {
    fireEvent.keyDown(editor.surface, { key: 'h', code: 'KeyH' });
    fireEvent.click(button('review.overview'));
    fireEvent.click(await screen.findByRole('button', { name: 'Third' }));
    fireEvent.click(button('review.mix'));
    const first = within(screen.getByRole('group', { name: 'First' }));
    const second = within(screen.getByRole('group', { name: 'Second' }));
    fireEvent.click(first.getByRole('button', { name: 'feature.design.review.colors' }));
    fireEvent.click(second.getByRole('button', { name: 'feature.design.review.colors' }));
    fireEvent.click(first.getByRole('button', { name: 'feature.design.review.layout' }));
    fireEvent.click(screen.getByRole('radio', { name: 'First' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Third' }));
    await act(async () => { fireEvent.click(button('review.createMix')); });
    await act(async () => { fireEvent.click(button('review.createMix')); });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0]).toBe(send.mock.calls[0][0]);
    const ids = parseDesignSelectionMentions(send.mock.calls[1][0]).flatMap(({ reference }) => reference.ids);
    expect(ids).toEqual(['c', 'b', 'a']);
    const original = (await editor.read()).document;
    await editor.bind(ids);
    await act(async () => { await editor.edit({ action: 'alternatives', ids: ['c'], fields: { names: ['Mixed'] } }); });
    const { alternatives, nodes } = (await editor.read()).document;
    const copy = alternatives![0].boardIds[3];
    expect(alternatives).toEqual([{ boardIds: ['a', 'b', 'c', copy], adoptedId: 'a' }]);
    const board = nodes[copy];
    if (board.kind !== 'frame') throw new Error('Expected a new board.');
    await act(async () => { await editor.edit({ action: 'update', ids: [board.childIds[0]], fields: { name: 'New navigation' } }); });
    const result = (await editor.read()).document;
    expect(result.nodes[board.childIds[0]].name).toBe('New navigation');
    expect(result.nodes).toMatchObject(original.nodes);
  } finally { disconnect(); await editor.release(); await editor.tasks.dispose(); }
});

it('retargets refinement and variations within the group, preserving the draft and restoring the original local target', async () => {
  const editor = await start('switch', true);
  const send = vi.fn<Feedback>().mockResolvedValue(true).mockResolvedValueOnce(false);
  const disconnect = editor.binding().subscribeFeedback!(send);
  const pickNavigation = () => act(() => editor.binding().reveal!({
    documentId: 'switch', boards: ['c'], ids: ['nav'], label: 'Navigation',
  }));
  try {
    pickNavigation();
    fireEvent.click(button('collapseSidebar'));
    fireEvent.click(button('review.refine'));
    const field = screen.getByRole('textbox', { name: 'feature.design.review.instruction' });
    fireEvent.change(field, { target: { value: 'Make it quieter' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Second' }));
    await act(async () => { fireEvent.keyDown(field, { key: 'Enter' }); });
    const next = button('review.next');
    fireEvent.pointerDown(next, { button: 0, pointerType: 'mouse' });
    fireEvent.click(next);
    await act(async () => { fireEvent.click(button('review.apply')); });
    expect(editor.binding().subscribePicks).toBeUndefined();

    pickNavigation();
    fireEvent.click(button('review.refine'));
    fireEvent.click(screen.getByRole('radio', { name: 'First' }));
    // After stepping through options, Escape dismisses the draft and keeps the current board as the next target.
    fireEvent.click(button('review.next'));
    fireEvent.keyDown(button('review.next'), { key: 'Escape' });
    fireEvent.click(button('review.refine'));
    await act(async () => { fireEvent.click(button('review.variants')); });
    expect(send.mock.calls.map(([input, request]) => [input,
      resolveDesignInputSelection(request!.editorContext.reference).selection?.ids])).toEqual([
      ['Make it quieter', ['b']], ['Make it quieter', ['nav']], ['feature.design.review.variants', ['b']],
    ]);
    expect(editor.commit).not.toHaveBeenCalled();
  } finally { disconnect(); await editor.tasks.dispose(); }
});

it('sends only the layers left in a refinement after modifier picks, without changing either composer draft', async () => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
  const editor = await start('refinement-multi', true);
  const send = vi.fn<Feedback>().mockResolvedValue(true).mockResolvedValueOnce(false);
  const disconnect = editor.binding().subscribeFeedback!(send);
  const chatPick = vi.fn();
  const unsubscribe = editor.binding().subscribePicks!(() => chatPick);
  function pick(id: string, clientX: number, modifiers: { ctrlKey?: boolean; metaKey?: boolean; button?: number } = {}) {
    drawing.hit = id;
    const point = { pointerId: 1, pointerType: 'mouse', button: 0, clientX, clientY: 140, ...modifiers };
    fireEvent.pointerDown(editor.surface, { ...point, buttons: point.button === 2 ? 2 : 1 });
    fireEvent.pointerUp(editor.surface, point);
    if (point.button === 2) fireEvent.contextMenu(editor.surface, point);
  }
  try {
    pick('home', 780);
    pick('profile', 860, { ctrlKey: true });
    fireEvent.click(button('review.refine'));
    chatPick.mockClear();
    const field = screen.getByRole('textbox', { name: 'feature.design.review.instruction' });
    const instruction = '  Emphasize the links  ';
    fireEvent.change(field, { target: { value: instruction } });
    pick('home', 780, { ctrlKey: true });
    pick('b', 400, { ctrlKey: true });
    expect(document.activeElement).toBe(field);
    await act(async () => { fireEvent.click(button('review.apply')); });
    pick('b', 400, { ctrlKey: true, button: 2 });
    pick('home', 780, { metaKey: true });
    await act(async () => { fireEvent.click(button('review.variants')); });
    expect(chatPick).not.toHaveBeenCalled();
    expect(send.mock.calls.map(([text, request]) => {
      const { ids, boards } = parseDesignSelectionMentions(request!.editorContext.reference)[0].reference;
      return { text, targets: request!.targets, ids, boards };
    })).toEqual([
      { text: instruction, targets: ['profile', 'b'], ids: ['profile', 'b'], boards: ['c', 'b'] },
      { text: instruction, targets: ['profile', 'home'], ids: ['c', 'profile', 'home'], boards: ['c'] },
    ]);
  } finally { unsubscribe(); disconnect(); await editor.tasks.dispose(); }
});

it('keeps a refinement attached while panning but never applies it to a new canvas pick', async () => {
  const editor = await start('refinement-pick', true);
  const send = vi.fn<Feedback>().mockResolvedValue(true).mockResolvedValueOnce(false);
  const disconnect = editor.binding().subscribeFeedback!(send);
  const point = { pointerId: 1, pointerType: 'mouse', clientX: 720, clientY: 140 };
  function pick(id: string, clientX: number) {
    drawing.hit = id;
    fireEvent.pointerDown(editor.surface, { ...point, clientX, button: 0, buttons: 1 });
    fireEvent.pointerUp(editor.surface, { ...point, clientX, button: 0 });
  }
  try {
    pick('nav', 780);
    fireEvent.click(button('review.refine'));
    fireEvent.keyDown(editor.surface, { key: 'Escape' });
    fireEvent.click(button('review.refine'));
    const field = screen.getByRole('textbox', { name: 'feature.design.review.instruction' });
    fireEvent.change(field, { target: { value: 'Collapse the navigation' } });
    fireEvent.pointerDown(editor.surface, { ...point, button: 1, buttons: 4 });
    fireEvent.pointerMove(editor.surface, { ...point, clientX: 640, buttons: 4 });
    fireEvent.pointerUp(editor.surface, { ...point, clientX: 640, button: 1 });
    await act(async () => { fireEvent.click(button('review.apply')); });
    // The failed request leaves an editable draft. A direct pick is distinct from browsing options.
    pick('b', 400);
    fireEvent.click(button('review.refine'));
    await act(async () => { fireEvent.click(button('review.variants')); });
    expect(send.mock.calls.map(([input, request]) => [input, request?.targets]))
      .toEqual([['Collapse the navigation', ['nav']], ['feature.design.review.variants', ['b']]]);
  } finally { disconnect(); await editor.tasks.dispose(); }
});

it('keeps the chosen layer among identically named links across mix filters and removes only the unchecked group', async () => {
  const editor = await start('filtered-mix', true);
  const send = vi.fn(async (_input: string) => true);
  const disconnect = editor.binding().subscribeFeedback!(send);
  try {
    act(() => editor.binding().reveal!({ documentId: 'filtered-mix', boards: ['a'], ids: ['a'], label: 'First' }));
    fireEvent.click(button('review.mix'));
    fireEvent.click(button('review.pickPart'));
    const source = within(screen.getByRole('group', { name: 'Third' }));
    const search = source.getByRole('searchbox');
    fireEvent.change(search, { target: { value: '  ACCOUNT ' } });
    fireEvent.click(source.getByRole('button', { name: 'Link' }));
    fireEvent.change(search, { target: { value: 'nav' } });
    fireEvent.click(source.getByRole('button', { name: 'Navigation' }));
    fireEvent.click(button('review.clearSearch'));
    fireEvent.click(button('review.selectedOnly'));
    fireEvent.click(source.getByRole('button', { name: 'Navigation' }));
    fireEvent.click(button('review.backToMix'));
    await act(async () => { fireEvent.click(button('review.createMix')); });
    const targets = parseDesignSelectionMentions(send.mock.calls[0][0]).map(({ reference }) => reference.ids);
    expect(targets).toEqual([['a'], ['profile']]);
  } finally { disconnect(); await editor.tasks.dispose(); }
});

it('distinguishes a source section, a direct local change and two non-destructive variations of that section', async () => {
  const editor = await start('parts', true);
  const send = vi.fn<Feedback>().mockResolvedValue(true).mockResolvedValueOnce(false);
  const disconnect = editor.binding().subscribeFeedback!(send);
  function pick(id: string) {
    act(() => editor.binding().reveal!({ documentId: 'parts', boards: [id === 'nav' ? 'c' : id], ids: [id], label: id }));
  }
  try {
    pick('a');
    fireEvent.click(button('review.mix'));
    fireEvent.click(within(screen.getByRole('group', { name: 'Second' })).getByRole('button', { name: 'feature.design.review.colors' }));
    fireEvent.click(button('review.pickPart'));
    fireEvent.click(screen.getByRole('button', { name: 'Navigation' }));
    await act(async () => { fireEvent.click(button('review.createMix')); });
    // Switching the base excludes its own contributions without losing the other selections.
    fireEvent.click(screen.getByRole('radio', { name: 'Second' }));
    await act(async () => { fireEvent.click(button('review.createMix')); });
    pick('nav');
    fireEvent.click(button('review.refine'));
    const field = screen.getByRole('textbox', { name: 'feature.design.review.instruction' });
    fireEvent.change(field, { target: { value: '  Simplify the links  ' } });
    await act(async () => { fireEvent.keyDown(field, { key: 'Enter' }); });
    fireEvent.click(button('review.refine'));
    fireEvent.change(screen.getByRole('textbox', { name: 'feature.design.review.instruction' }), { target: { value: 'Try larger labels' } });
    await act(async () => { fireEvent.click(button('review.variants')); });
    const targets = send.mock.calls.map(([input, request]) => parseDesignSelectionMentions(request?.editorContext.reference ?? input)
      .flatMap(({ reference }) => reference.ids));
    expect(targets).toEqual([['a', 'b', 'nav'], ['b', 'nav'], ['nav'], ['c', 'nav']]);
    expect(send.mock.calls[2][0]).toBe('  Simplify the links  ');
    expect(send.mock.calls[3][0]).toBe('Try larger labels');
    expect(send.mock.calls[3][1]?.editorContext.variantCount).toBe(2);
    await editor.bind(targets[2]);
    await act(async () => { await editor.edit({ action: 'update', fields: { height: 48 } }); });
    await editor.release();
    await editor.bind(targets[3]);
    await act(async () => { await editor.edit({ action: 'alternatives', ids: ['c'], fields: { names: ['Minimal', 'Bold'] } }); });
    const { alternatives, nodes } = (await editor.read()).document;
    const copies = alternatives![0].boardIds.slice(3).map((id) => nodes[id]);
    expect(copies.map((node) => node.name)).toEqual(['Minimal', 'Bold']);
    const sections = copies.flatMap((node) => node.kind === 'frame' ? node.childIds : []);
    expect(new Set(['nav', ...sections]).size).toBe(3);
    expect(nodes.c.height).toBe(520);
    expect([nodes.nav, ...sections.map((id) => nodes[id])].map((node) => node.height)).toEqual([48, 48, 48]);
  } finally { disconnect(); await editor.release(); await editor.tasks.dispose(); }
});
