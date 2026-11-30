// @vitest-environment happy-dom

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef } from 'react';
import { expect, it, vi } from 'vitest';
import { loadYoga } from 'yoga-layout/load';
import type { DesignAnnotationEdit } from '../../../src/contracts/design-annotations.js';
import { designDocumentCodec, designDocumentVersion } from '../../../src/contracts/document.js';
import { DesignAnnotations } from '../../../src/renderer/annotations/DesignAnnotations.js';
import { useDesignAnnotations } from '../../../src/renderer/annotations/use-design-annotations.js';
import { resolveDesignScene } from '../../../src/renderer/design-layout.js';
import { measureDesignText } from '../../../src/renderer/design-text.js';
import { drawing, mountEditor } from '../support/mount-design-editor.js';

function editNumber(label: string, value: number) {
  const field = screen.getByRole('spinbutton', { name: label, exact: true });
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value: String(value) } });
  fireEvent.blur(field);
}

async function chooseOption(user: ReturnType<typeof userEvent.setup>, label: string, option: string) {
  await user.click(await screen.findByRole('combobox', { name: label, exact: true }));
  await user.click(await screen.findByRole('option', { name: option, exact: true }));
}

function dragHandle(label: string, x: number, y: number) {
  const handle = screen.getByRole<HTMLButtonElement>('button', { name: label });
  handle.setPointerCapture = () => undefined;
  const from = { pointerId: 2, button: 0, clientX: 80, clientY: 80 };
  fireEvent.pointerDown(handle, from);
  fireEvent.pointerUp(handle.ownerDocument.body, { ...from, clientX: from.clientX + x, clientY: from.clientY + y });
}

it.each(['canvas', 'inspector'])('preserves the %s text draft when a file refresh changes the same note', async (editor) => {
  const board = { kind: 'frame', name: 'Board', childIds: [], x: -64, y: -64, width: 250, height: 160 } as const;
  const note = { kind: 'note', id: 'note', anchor: { frameId: 'board', x: 6, y: 8 }, text: 'Original' } as const;
  const source = { schemaVersion: designDocumentVersion, documentId: 'shared', rootIds: ['board'], nodes: { board }, annotations: [note] };
  const { replace, read } = await mountEditor(source, undefined, { watchAssetDirectories: () => () => {} });
  const user = userEvent.setup();
  const savedNote = await screen.findByRole('button', { name: 'Original' });
  if (editor === 'canvas') await user.dblClick(savedNote);
  else await user.click(savedNote);
  const field = () => screen.getByRole<HTMLTextAreaElement>('textbox', {
    name: editor === 'canvas' ? 'feature.design.tool.note' : 'feature.design.text',
  });
  fireEvent.change(field(), { target: { value: 'Local edit' } });

  await replace(JSON.stringify({ ...source, nodes: { board: { ...board, hidden: editor === 'canvas', name: 'Updated board' } },
    annotations: [{ ...note, text: 'External edit' }] }));
  fireEvent(window, new Event('focus'));
  const updatedBoard = await screen.findByRole('button', { name: 'Updated board' });
  fireEvent.blur(field());
  await screen.findByText('feature.design.conflict');
  expect((await read()).document.annotations?.[0]).toMatchObject({ text: 'External edit' });
  if (editor === 'inspector') {
    await user.click(updatedBoard);
    await user.click(await screen.findByRole('button', { name: 'External edit' }));
  }
  expect(field().value).toBe('Local edit');

  fireEvent.keyDown(field(), { key: 'Enter', ctrlKey: true });
  await waitFor(async () => expect((await read()).document.annotations?.[0]).toMatchObject({ text: 'Local edit' }));
});

it('drags a layer on the first press after zooming over a focused annotation', async () => {
  const { read } = await mountEditor({ schemaVersion: designDocumentVersion, documentId: 'navigate', rootIds: ['tile'],
    nodes: { tile: { kind: 'rectangle', x: -72, y: -72, width: 48, height: 48, cornerRadius: 0 } },
    annotations: [{ kind: 'number', id: 'step', number: 1, anchor: { x: -64, y: -64 } }] });
  const marker = await screen.findByRole('button', { name: 'feature.design.annotation.number' });
  await userEvent.setup().click(marker);
  expect(document.activeElement).toBe(marker);
  // happy-dom's WheelEvent omits mouse modifiers.
  const wheel = new MouseEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, clientX: 4, clientY: 4 });
  Object.defineProperties(wheel, { deltaX: { value: 0 }, deltaY: { value: -Math.log(2) / 0.006 } });
  fireEvent(marker, wheel);
  const canvas = screen.getByRole('region', { name: 'feature.design.canvas' });
  drawing.hit = 'tile';
  const start = { pointerId: 1, button: 0, clientX: 12, clientY: 12 };
  fireEvent.pointerDown(canvas, start);
  fireEvent.pointerUp(canvas, { ...start, clientX: 52 });
  await waitFor(async () => expect((await read()).document.nodes.tile.x).toBe(-52));
});

it('reopens a distant note on an otherwise empty canvas and can fit it again after panning away', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(480);
  const { read } = await mountEditor({ schemaVersion: designDocumentVersion, documentId: 'remote-note', rootIds: [], nodes: {},
    annotations: [{ kind: 'note', id: 'note', text: 'Review this', anchor: { x: 5000, y: -3500 } }] });
  const findNote = () => screen.findByRole('button', { name: 'Review this' });
  await findNote();
  const canvas = screen.getByRole('region', { name: 'feature.design.canvas' });
  fireEvent.wheel(canvas, { deltaY: 2000 });
  expect(screen.queryByRole('button', { name: 'Review this' })).toBeNull();

  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: /feature\.design\.zoom \d+%/ }));
  await user.click(await screen.findByRole('menuitem', { name: 'feature.design.fit' }));
  const note = await findNote();
  await user.click(note);
  fireEvent.keyDown(note, { key: 'Delete' });
  await waitFor(async () => expect((await read()).document.annotations).toBeUndefined());
});

it('sizes a note from a quick release outside the canvas and saves its inspector edits', async () => {
  const { read } = await mountEditor({ schemaVersion: designDocumentVersion, documentId: 'note-design', rootIds: [], nodes: {} });
  const canvas = await screen.findByRole<HTMLDivElement>('region', { name: 'feature.design.canvas' });
  canvas.setPointerCapture = () => undefined;
  fireEvent.click(screen.getByRole('button', { name: 'feature.design.tool.note' }));
  const start = { pointerId: 1, button: 0, clientX: 170, clientY: 118 };
  const end = { ...start, clientX: 16, clientY: 14 };
  fireEvent.pointerDown(canvas, start);
  fireEvent(canvas, new PointerEvent('lostpointercapture', { bubbles: true, pointerId: start.pointerId }));
  fireEvent.pointerUp(canvas.ownerDocument.body, end);

  const note = await screen.findByRole('textbox', { name: 'feature.design.tool.note' });
  fireEvent.change(note, { target: { value: 'Preserve the draft' } });
  fireEvent.keyDown(note, { key: 'Enter', ctrlKey: true });
  await waitFor(async () => expect((await read()).document.annotations?.[0]).toMatchObject({
    kind: 'note', text: 'Preserve the draft', anchor: { x: -52, y: -54 }, size: { width: 154, height: 104 },
  }));

  fireEvent.click(await screen.findByRole('button', { name: 'Preserve the draft' }));
  const user = userEvent.setup();
  await chooseOption(user, 'feature.design.annotation.type', 'feature.design.tool.callout');
  const color = screen.getByRole('textbox', { name: 'feature.design.color' });
  fireEvent.focus(color);
  fireEvent.change(color, { target: { value: 'CC4422' } });
  fireEvent.blur(color);
  await waitFor(async () => expect((await read()).document.annotations?.[0]).toMatchObject({
    kind: 'note', color: '#CC4422', target: { x: -3, y: 133 }, size: { width: 154, height: 104 }, leader: { mode: 'tail' },
  }));

  dragHandle('feature.design.annotation.resize', 32, 28);
  await waitFor(async () => expect((await read()).document.annotations?.[0]).toMatchObject({ size: { width: 186, height: 132 } }));
  dragHandle('feature.design.annotation.target', 40, 30);
  await waitFor(async () => expect((await read()).document.annotations?.[0]).toMatchObject({
    anchor: { x: -52, y: -54 }, target: { x: 37, y: 163 }, leader: { mode: 'tail' },
  }));
});

it('preserves text and endpoint settings when dragging a callout bend and switching routes', async () => {
  const { read } = await mountEditor({
    schemaVersion: designDocumentVersion, documentId: 'callout', rootIds: [], nodes: {},
    annotations: [{ id: 'note', kind: 'note', anchor: { x: -46, y: -50 }, target: { x: -58, y: 28 }, text: 'Open details',
      leader: { bend: { x: -20, y: 72 } } }],
  });
  const user = userEvent.setup();

  await user.click(await screen.findByRole('button', { name: 'Open details' }));
  await chooseOption(user, 'feature.design.annotation.format', 'feature.design.annotation.outline');
  editNumber('feature.design.fontSize', 20);
  await user.click(screen.getByRole('button', { name: 'feature.design.textAlign.center' }));
  await chooseOption(user, 'feature.design.annotation.lineStyle', 'feature.design.annotation.lineStyle.dashed');
  await chooseOption(user, 'feature.design.annotation.lineEnd', 'feature.design.annotation.lineEnd.dot');
  editNumber('feature.design.annotation.lineWidth', 3);
  editNumber('feature.design.annotation.targetX', -30);
  await chooseOption(user, 'feature.design.annotation.route', 'feature.design.annotation.route.elbow');
  dragHandle('feature.design.annotation.bend', -18, 22);
  await chooseOption(user, 'feature.design.annotation.route', 'feature.design.annotation.route.curve');
  await chooseOption(user, 'feature.design.annotation.leaderMode', 'feature.design.annotation.leaderMode.tail');
  await chooseOption(user, 'feature.design.annotation.leaderMode', 'feature.design.annotation.leaderMode.line');

  await waitFor(async () => expect((await read()).document.annotations?.[0]).toMatchObject({
    id: 'note', style: 'outline', target: { x: -30, y: 28 }, typography: { fontSize: 20, textAlign: 'center' },
    leader: { mode: 'line', style: 'dashed', end: 'dot', width: 3, route: 'curve', bend: { x: -38, y: 94 } },
  }));
});

it('applies quick colors to the selected annotation and resets a note to its theme color', async () => {
  const { read } = await mountEditor({
    schemaVersion: designDocumentVersion, documentId: 'quick-colors', rootIds: [], nodes: {}, annotations: [
      { id: 'note', kind: 'note', anchor: { x: -50, y: -50 }, text: 'Quick note' },
      { id: 'marker', kind: 'number', anchor: { x: -60, y: -58 }, number: 1 },
      { id: 'area', kind: 'highlight', anchor: { x: -48, y: -49 }, size: { width: 120, height: 80 } },
    ],
  });
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Quick note' }));
  await user.click(screen.getByRole('button', { name: 'feature.design.annotation.palette.coral' }));
  await user.click(screen.getByRole('button', { name: 'feature.design.annotation.number' }));
  await user.click(screen.getByRole('button', { name: 'feature.design.annotation.palette.coral' }));
  await user.click(screen.getByRole('button', { name: 'feature.design.tool.highlight' }));
  await user.click(screen.getByRole('button', { name: 'feature.design.annotation.palette.mint' }));
  await waitFor(async () => expect((await read()).document.annotations).toMatchObject([
    { id: 'note', color: '#F5B8AD' }, { id: 'marker', color: '#C25550' }, { id: 'area', color: '#358363' },
  ]));

  await user.click(screen.getByRole('button', { name: 'Quick note' }));
  await user.click(screen.getByRole('button', { name: 'feature.design.annotation.defaultColor' }));
  await waitFor(async () => expect((await read()).document.annotations?.[0].color).toBeUndefined());
});

it('allows a selected number marker to be renumbered and restyled in the right panel', async () => {
  const { read } = await mountEditor({
    schemaVersion: 13, documentId: 'number-design', rootIds: [], nodes: {},
    annotations: [{ id: 'marker', kind: 'number', anchor: { x: -60, y: -60 }, number: 1 }],
  });
  fireEvent.click(await screen.findByRole('button', { name: 'feature.design.annotation.number' }));
  editNumber('feature.design.annotation.index', 12);
  editNumber('feature.design.annotation.diameter', 32);
  editNumber('X', -34);
  const user = userEvent.setup();
  await chooseOption(user, 'feature.design.annotation.format', 'feature.design.annotation.square');
  await waitFor(async () => expect((await read()).document.annotations?.[0]).toMatchObject({
    id: 'marker', number: 12, style: 'square', diameter: 32, anchor: { x: -34, y: -60 },
  }));
});

it('sets a fully transparent highlight fill independently of its border', async () => {
  const { read } = await mountEditor({
    schemaVersion: designDocumentVersion, documentId: 'highlight', rootIds: [], nodes: {},
    annotations: [{ id: 'area', kind: 'highlight', anchor: { x: -50, y: -48 }, size: { width: 120, height: 80 } }],
  });
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'feature.design.tool.highlight' }));
  await chooseOption(user, 'feature.design.annotation.lineStyle', 'feature.design.annotation.lineStyle.dotted');
  editNumber('feature.design.strokeWidth', 5);
  editNumber('feature.design.opacity', 0);
  await waitFor(async () => expect((await read()).document.annotations?.[0]).toMatchObject({
    id: 'area', fillOpacity: 0, stroke: { width: 5, style: 'dotted' },
  }));
});

it('hides and restores annotations from the tool menu without editing the document', async () => {
  const { commit } = await mountEditor({
    schemaVersion: designDocumentVersion, documentId: 'visibility', rootIds: [], nodes: {},
    annotations: [{ id: 'note', kind: 'note', text: 'Keep this note', anchor: { x: -52, y: -52 } }],
  });
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Keep this note' }));
  expect(screen.getByRole('textbox', { name: 'feature.design.text' })).toBeTruthy();
  const menu = screen.getByRole('button', { name: 'feature.design.annotationTools' });

  await user.click(menu);
  await user.click(await screen.findByRole('menuitemcheckbox', { name: 'feature.design.annotation.show', checked: true }));
  expect(screen.queryByRole('button', { name: 'Keep this note' })).toBeNull();
  await waitFor(() => expect(screen.queryByRole('textbox', { name: 'feature.design.text' })).toBeNull());

  await user.click(menu);
  await user.click(await screen.findByRole('menuitemcheckbox', { name: 'feature.design.annotation.show', checked: false }));
  expect(await screen.findByRole('button', { name: 'Keep this note' })).toBeTruthy();
  expect(commit).not.toHaveBeenCalled();
});

it('places the next number while the first canvas placement is still saving', async () => {
  let releaseSave = () => {};
  const gate = new Promise<void>((resolve) => { releaseSave = resolve; });
  try {
    const { read, replace } = await mountEditor({
      schemaVersion: designDocumentVersion, documentId: 'steps', rootIds: [], nodes: {},
    }, gate);
    const canvas = await screen.findByRole<HTMLDivElement>('region', { name: 'feature.design.canvas' });
    canvas.setPointerCapture = () => undefined;
    const menu = screen.getByRole('button', { name: 'feature.design.annotationTools' });
    fireEvent.pointerDown(menu, { button: 0, pointerId: 1 });
    const numberTool = await screen.findByText('feature.design.tool.number');
    fireEvent.click(numberTool);

    const place = (x: number) => {
      const event = { pointerId: 1, button: 0, clientX: x, clientY: 112 };
      fireEvent.pointerDown(canvas, event);
      fireEvent.pointerUp(canvas, event);
    };
    place(128);
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    place(158);
    releaseSave();

    await waitFor(async () => {
      expect((await read()).document.annotations).toMatchObject([
        { kind: 'number', number: 1, anchor: { x: 60, y: 44 } },
        { kind: 'number', number: 2, anchor: { x: 90, y: 44 } },
      ]);
    });
  } finally { releaseSave(); }
});

it('keeps an unsaved callout and retries with its endpoint anchored to a rotated board', async () => {
  const draft = designDocumentCodec.parse({
    schemaVersion: designDocumentVersion, documentId: 'draft', rootIds: ['board'],
    nodes: { board: { kind: 'frame', x: 0, y: 0, width: 200, height: 200, rotation: -90, childIds: [] } },
  });
  const firstSave = Promise.withResolvers<boolean>();
  const commit = vi.fn<(edit: DesignAnnotationEdit) => Promise<boolean>>()
    .mockReturnValueOnce(firstSave.promise)
    .mockResolvedValueOnce(true);
  const scene = resolveDesignScene(await loadYoga(), draft, measureDesignText);
  const point = { x: 87, y: 110 };
  const translate = (key: string) => key === 'feature.design.tool.note' ? 'Sticky note' : key;

  function Editor() {
    const surface = useRef<HTMLDivElement>(null);
    const controls = useDesignAnnotations({
      document: draft, scene, commit, onSelect: () => {}, onPlaceNote: () => {}, onConflict: () => {}, restoreDraftFocus: () => {},
    });
    return <div ref={surface}>
      <button type="button" onClick={() => controls.place('callout', point)}>Place note</button>
      <DesignAnnotations controls={controls} scene={scene} surface={surface} viewport={{ x: 0, y: 0, scale: 1 }}
        size={{ width: 800, height: 600 }} revision="first" interactive onSelect={() => {}} translate={translate} />
    </div>;
  }

  render(<Editor />);
  fireEvent.click(screen.getByRole('button', { name: 'Place note' }));
  const note = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Sticky note' });
  fireEvent.change(note, { target: { value: 'Keep the project name on failure' } });
  fireEvent.keyDown(note, { key: 'Enter', ctrlKey: true });

  try {
    expect(commit).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Place note' }));
  } finally { firstSave.resolve(false); }
  await waitFor(() => {
    expect(note.readOnly).toBe(false);
  });
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Sticky note' }).value).toBe('Keep the project name on failure');
  expect(document.activeElement).toBe(note);
  expect(commit.mock.calls[0][0]).toMatchObject({
    kind: 'addAnnotation', anchor: { frameId: 'board', x: expect.closeTo(90), y: expect.closeTo(87) },
    content: { kind: 'note', text: note.value, target: { frameId: 'board', x: expect.closeTo(-83), y: expect.closeTo(146) }, leader: { mode: 'tail' } },
  });

  fireEvent.keyDown(note, { key: 'Enter', ctrlKey: true });
  await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Sticky note' })).toBeNull());
  expect(commit).toHaveBeenCalledTimes(2);
  expect(commit.mock.calls[1][0]).toEqual(commit.mock.calls[0][0]);
});
