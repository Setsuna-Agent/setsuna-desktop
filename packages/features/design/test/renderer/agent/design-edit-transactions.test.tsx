// @vitest-environment happy-dom

import { strFromU8, unzipSync } from 'fflate';
import { act, waitFor } from '@testing-library/react';
import { Util } from 'konva/lib/Util.js';
import { expect, it, vi } from 'vitest';
import { designDocumentVersion, type DesignDocument } from '../../../src/contracts/document.js';
import type { DesignAssets } from '../../../src/renderer/client.js';
import type { DesignChatBinding } from '../../../src/renderer/agent/DesignChatBridge.js';
import type { DesignDocumentService } from '../../../src/runtime/design-document-service.js';
import { DesignTasks } from '../../../src/runtime/design-tasks.js';
import { mountEditor } from '../support/mount-design-editor.js';

async function openTask(document: DesignDocument, output?: Partial<DesignAssets['output']>, selection: string[] = []) {
  const metrics = { save() {}, restore() {}, measureText: (text: string) => ({ width: text.length * 8 }) };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(metrics as unknown as CanvasRenderingContext2D);
  vi.spyOn(Util, 'isCanvasFarblingActive').mockReturnValue(false);
  let chat!: DesignChatBinding;
  let tasks!: DesignTasks;
  let documents!: DesignDocumentService;
  const editor = await mountEditor(document, undefined, {
    output,
    renderChat(binding) { chat = binding; return null; },
    tasks(service) {
      documents = service;
      return tasks = new DesignTasks({ resolveOwnedRoot: async () => '/project', cancel: vi.fn() }, service);
    },
  });
  const signal = new AbortController().signal;
  const call = async (name: Parameters<typeof tasks.execute>[1], args: Record<string, unknown>) =>
    JSON.parse((await tasks.execute(document.documentId, name, args, signal)).content);
  await waitFor(() => expect(chat).toBeDefined());
  await act(() => chat.bind(document.documentId, selection));
  return { ...editor, call, documents, signal, chat, tasks };
}

const frame = { kind: 'frame', x: 0, y: 0, width: 320, height: 200, childIds: [] } as const;

it('exports committed boards in requested slide order without returning file bytes in the tool text', async () => {
  const { tasks, chat, signal } = await openTask({ schemaVersion: designDocumentVersion, documentId: 'deck',
    rootIds: ['one', 'two'], nodes: { one: { ...frame, name: 'First' }, two: { ...frame, name: 'Second', x: 360 } } });
  try {
    await act(async () => {
      const result = await tasks.execute('deck', 'design_export',
        { ids: ['two', 'one'], format: 'pptx', action: 'artifact', path: 'example.pptx' }, signal);
      expect(JSON.parse(result.content)).toEqual({ pages: 2 });
      if (!('pptx' in result) || !result.pptx) throw new Error('Missing deck');
      const files = unzipSync(result.pptx);
      expect(strFromU8(files['ppt/slides/slide1.xml'])).toContain('Second');
      expect(strFromU8(files['ppt/slides/slide2.xml'])).toContain('First');
    });
  } finally { await act(() => chat.release()); }
});

it('resolves nested refs within an atomic batch and keeps the trial usable after a failed refinement', async () => {
  const { call, chat, read, documents, documentRef, signal } = await openTask({
    schemaVersion: designDocumentVersion, documentId: 'batch-refs', rootIds: ['existing'], nodes: { existing: frame },
  }, undefined, ['existing']);
  try {
    await act(async () => {
      const { revision } = await read();
      const { results } = await call('design_resources', { kind: 'icons', queries: ['trophy', 'missing-icon', 'bot'], exact: true, includeDefinitions: true });
      expect(results[1].items).toEqual([]);
      const first = await call('design_edit', { revision, action: 'batch', dryRun: true, responseMode: 'compact', fields: { operations: [
        { action: 'insert', ids: [], fields: { kind: 'frame', ref: 'nav', width: 240, height: 100, children: [
          { kind: 'frame', ref: 'entry', layout: { direction: 'horizontal', gap: 6, padding: 0, align: 'center' }, children: [
            { ...results[0].definitions[0], ref: 'symbol', width: 18, height: 18, color: '#386FFF', strokeWidth: 1.8 },
            { kind: 'text', ref: 'title', text: 'Draft', fontSize: 14 },
          ] },
        ] } },
        { action: 'update', ids: ['$title'], fields: { text: '$entry' } },
        { action: 'insert', ids: ['$entry'], fields: { ...results[2].definitions[0], beforeId: '$title', ref: 'bot' } },
      ] } });
      expect(first.created).toBe(5);
      const { nav, entry, title, symbol, bot } = first.refs;
      const base = { revision, trialId: first.trialId, dryRun: true };
      await expect(call('design_edit', { ...base, action: 'insert', ids: [nav], fields: { kind: 'text', text: 'Duplicate', ref: 'title' } }))
        .rejects.toThrow('Duplicate layer ref');
      await expect(call('design_edit', { ...base, action: 'batch', fields: { operations: [
        { action: 'delete', ids: [entry] }, { action: 'update', ids: ['$unknown'], fields: { name: 'Missing' } },
      ] } })).rejects.toThrow('fields.operations[1]');
      await call('design_view', { action: 'fit', ids: [nav], trialId: first.trialId });
      const preview = await call('design_preview', { ids: [nav], trialId: first.trialId, fit: true, audit: 'quick' });
      expect(preview.audit.checked).toBe(5);
      expect((await read()).document.rootIds).toEqual(['existing']);
      const saved = await call('design_edit', { action: 'commitTrial', revision, trialId: first.trialId, responseMode: 'full' });
      const { nodes } = (await read()).document;
      expect(saved.refs).toEqual(first.refs);
      expect(saved.insertedCount).toBe(first.created);
      expect(nodes[entry]).toMatchObject({ childIds: [symbol, bot, title] });
      expect(nodes[title]).toMatchObject({ text: '$entry' });
      expect(nodes[symbol]).toMatchObject({ kind: 'vector', geometry: { icon: 'trophy' }, strokes: [{ color: '#386FFF', width: 1.8 }] });
      const undo = await documents.navigate({ ref: documentRef, expectedRevision: saved.revision, direction: 'undo' }, signal);
      expect(undo.document.rootIds).toEqual(['existing']);
    });
  } finally { await act(() => chat.release()); }
});

it('keeps the last named layer addressable beyond the details limit and drops deleted subtree refs', async () => {
  const { call, chat, read } = await openTask({ schemaVersion: designDocumentVersion, documentId: 'many-layers', rootIds: [], nodes: {} });
  try {
    await act(async () => {
      const { revision } = await read();
      const children = Array.from({ length: 470 }, (_, i) => ({
        kind: 'rectangle', width: 16, height: 16, x: i % 24 * 20, y: Math.floor(i / 24) * 20,
      }));
      const fields = { kind: 'frame', width: 480, height: 480, ref: 'board', children: [...children,
        { kind: 'frame', y: 420, width: 240, height: 48, ref: 'row', children: [{ kind: 'text', text: 'Last', ref: 'last' }] },
      ] };
      const insert = { action: 'insert', dryRun: true, ids: [], revision, fields };
      const trial = await call('design_edit', { ...insert, responseMode: 'compact' });
      expect(trial.created).toBe(473);
      expect(trial.layout.layers).toBeUndefined();
      const { board, row, last } = trial.refs;
      const changed = await call('design_edit', { action: 'update', ids: [last], fields: { text: 'Changed' },
        revision, trialId: trial.trialId, dryRun: true, responseMode: 'full' });
      expect(changed).toMatchObject({ ids: [last], count: 1, refs: trial.refs });
      expect(changed.inserted.length).toBeGreaterThan(0);
      const compact = { revision, dryRun: true, responseMode: 'compact' };
      const added = await call('design_edit', { ...compact, action: 'insert', ids: [row], trialId: changed.trialId,
        fields: { kind: 'rectangle', ref: 'rule', width: 200, height: 1 } });
      expect(Object.keys(added.refs)).toEqual(['rule']);
      const update = await call('design_edit', { ...compact, action: 'update', ids: [added.refs.rule],
        trialId: added.trialId, fields: { width: 250 } });
      expect(update.refs).toEqual({});
      expect(update).toMatchObject({ refCount: 4, matchedCount: 1, ids: [added.refs.rule],
        layout: { auditScope: 'step', checked: 1, impact: { changedCount: 474 } } });
      expect(update.layout.issues).toContainEqual(expect.objectContaining({ id: added.refs.rule }));
      const lookup = await call('design_inspect', { mode: 'index', trialId: update.trialId, ids: [], includeRefs: true });
      expect(lookup.refs).toEqual({ ...trial.refs, ...added.refs });
      const trimmed = await call('design_edit', { ...compact, action: 'delete', ids: [row], trialId: update.trialId });
      expect(trimmed.refs).toEqual({});
      expect(trimmed.removedRefs.sort()).toEqual(['last', 'row', 'rule']);
      expect(trimmed.refCount).toBe(1);
      const saved = await call('design_edit', { action: 'commitTrial', revision, trialId: trimmed.trialId, responseMode: 'compact' });
      expect(saved).toMatchObject({ applied: true, refs: { board }, created: 471 });
      expect(saved.inserted).toBeUndefined();
      expect((await read()).document.nodes[last]).toBeUndefined();
    });
  } finally { await act(() => chat.release()); }
});

it('reports displaced siblings on a compact step and recovers earlier issues on branch review', async () => {
  const { call, chat, read } = await openTask({
    schemaVersion: designDocumentVersion, documentId: 'step-scope', rootIds: ['board'], nodes: {
      board: { ...frame, childIds: ['first', 'last', 'aside'], layout: { direction: 'vertical', gap: 8, padding: 0, align: 'start' } },
      first: { ...frame, height: 60, heightMode: 'fixed' },
      last: { ...frame, height: 60 },
      aside: { ...frame, absolute: true, x: 320 },
    },
  });
  try {
    await act(async () => {
      const { revision } = await read();
      const update = (height: number, trialId?: string, layoutScope?: string) => call('design_edit', {
        revision, dryRun: true, responseMode: 'compact', action: 'update', ids: ['first'], fields: { height }, trialId, layoutScope,
      });
      const start = await update(75);
      expect(start.layout.issues).toMatchObject([{ id: 'aside' }]);
      const larger = await update(150, start.trialId);
      expect(larger.layout).toMatchObject({ scope: 'step', checked: 2, issues: [{ id: 'last' }], impact: { changedCount: 1 } });
      const reset = await update(60, larger.trialId);
      expect(reset.layout).toMatchObject({ scope: 'step', checked: 2, issues: [], impact: { changedCount: 0 } });
      const review = await update(60, reset.trialId, 'branch');
      expect(review.layout).toMatchObject({ scope: 'branch', layerCount: 0, issues: [{ id: 'aside' }] });
    });
  } finally { await act(() => chat.release()); }
});

it('limits audit baselines and saved diffs to the page bound to the task', async () => {
  const { call, chat, read, documents, documentRef, signal } = await openTask({
    schemaVersion: designDocumentVersion, documentId: 'paged', rootIds: ['home', 'old'],
    pages: [{ id: 'live', name: 'Live', rootIds: ['home'] }, { id: 'archive', name: 'Archive', rootIds: ['old'] }],
    nodes: { home: frame, old: { ...frame, x: 480 } },
  });
  try {
    const { revision } = await read();
    await act(async () => {
      const audit = await call('design_inspect', { mode: 'audit', scope: 'document', changesOnly: true, baseRevision: revision });
      expect(audit.geometryChanges).toEqual([]);
      await documents.commit({ ref: documentRef, expectedRevision: revision, pageId: 'archive',
        edits: [{ kind: 'remove', nodeId: 'old' }] }, signal);
      expect(await call('design_diff', { baseRevision: revision })).toMatchObject({ count: 0 });
    });
  } finally { await act(() => chat.release()); }
});

it('returns the generated HTML when clipboard delivery fails and supports export without clipboard access', async () => {
  const copyText = vi.fn(async (_content: string) => { throw new Error('Clipboard unavailable'); });
  const { call, chat } = await openTask({ schemaVersion: designDocumentVersion, documentId: 'receipt',
    rootIds: ['board'], nodes: { board: { ...frame, childIds: ['label'] },
      label: { kind: 'text', x: 0, y: 0, width: 160, fontSize: 14, text: 'Ticket number' } } }, { copyText });
  try {
    await act(async () => {
      const fallback = await call('design_export', { action: 'copy', format: 'html-tailwind', ids: ['board'] });
      expect(fallback).toMatchObject({ exported: false, html: expect.stringContaining('Ticket number') });
      expect(copyText).toHaveBeenCalledWith(fallback.html);
      const direct = await call('design_export', { action: 'return', format: 'html', ids: ['board'] });
      expect(direct).toMatchObject({ exported: true, html: expect.stringContaining('Ticket number') });
      expect(copyText).toHaveBeenCalledTimes(1);
    });
  } finally { await act(() => chat.release()); }
});

it('resumes one large HTML snapshot without recopying or mixing targets and revisions', async () => {
  const copyText = vi.fn(async (_content: string) => { throw new Error('Clipboard unavailable'); });
  const { call, read, chat } = await openTask({ schemaVersion: designDocumentVersion, documentId: 'pages',
    rootIds: ['board'], nodes: { board: { ...frame, childIds: ['label'] },
      label: { kind: 'text', x: 0, y: 0, width: 800, fontSize: 14, text: '🎬&<>"'.repeat(12000) } } }, { copyText });
  try {
    await act(async () => {
      const request = { action: 'return', format: 'html-tailwind', ids: ['board'] };
      const first = await call('design_export', { ...request, action: 'copy' });
      const original = copyText.mock.calls[0][0];
      expect(first).toMatchObject({ exported: false, totalChars: original.length, nextOffset: first.html.length });
      const next = { ...request, exportId: first.exportId, offset: first.nextOffset };
      await expect(call('design_export', { ...next, ids: ['label'] })).rejects.toThrow('targets changed');
      let restored = first.html;
      while (restored.length < original.length) {
        const page = await call('design_export', { ...next, offset: restored.length });
        expect(page.html.length).toBeGreaterThan(0);
        restored += page.html;
        expect(page.nextOffset).toBe(restored.length < original.length ? restored.length : undefined);
      }
      expect(restored).toBe(original);
      expect(copyText).toHaveBeenCalledTimes(1);
      const direct = await call('design_export', { ...request, format: 'html' });
      expect(direct).toMatchObject({ exported: true, nextOffset: direct.html.length });
      await call('design_edit', { revision: (await read()).revision, action: 'update', ids: ['label'], fields: { text: 'New' } });
      await expect(call('design_export', { ...request, format: 'html', exportId: direct.exportId, offset: direct.nextOffset }))
        .rejects.toThrow('expired');
    });
  } finally { await act(() => chat.release()); }
});

it('restarts a prototype at its own origin after opening an overlay and changing the editor selection', async () => {
  const { call, chat } = await openTask({ schemaVersion: designDocumentVersion, documentId: 'tickets',
    rootIds: ['home', 'seat', 'order'], nodes: {
      home: frame, seat: { ...frame, childIds: ['buy'] }, order: frame,
      buy: { ...frame, interaction: { kind: 'overlay', targetId: 'order' } },
    } });
  try {
    await act(async () => {
      await call('design_prototype', { action: 'start', ids: ['seat'] });
      expect(await call('design_prototype', { action: 'click', id: 'buy' })).toMatchObject({ overlays: ['order'] });
      await call('design_view', { action: 'select', ids: ['home'] });
      expect(await call('design_prototype', { action: 'restart' })).toMatchObject({ board: 'seat', startBoard: 'seat', overlays: [], history: [] });
      await call('design_prototype', { action: 'restart', ids: ['order'] });
      expect((await call('design_prototype', { action: 'restart' })).board).toBe('order');
    });
  } finally { await act(() => chat.release()); }
});

it('checks sibling collisions from replacement copy on affected boards without saving the trial', async () => {
  // The frames overlap even before editing. Only the replacement reaches the distance.
  const text = { kind: 'text', x: 0, y: 0, width: 220, fontSize: 14, text: 'Store' } as const;
  const { call, read, chat } = await openTask({ schemaVersion: designDocumentVersion, documentId: 'cinema',
    rootIds: ['board', 'other'], nodes: {
      board: { ...frame, childIds: ['name', 'distance'] }, name: text,
      distance: { ...text, x: 120, width: 64, textAlign: 'right', text: '12.8 km' }, other: { ...frame, x: 400 },
    } });
  try {
    await act(async () => {
      const before = await read();
      const trial = { revision: before.revision, action: 'update', ids: ['name'], dryRun: true,
        fields: { text: 'Riverside Centre Cinema', lineHeight: { value: 21, unit: 'px' } } };
      const audit = await call('design_inspect', { mode: 'audit', preset: 'full', ids: ['board'] });
      expect(audit.skippedRules).toEqual([]);
      expect(audit.summary.possibleOverlap).toBeUndefined();
      await call('design_view', { action: 'select', ids: ['name'] });
      const separateLines = await call('design_edit', { ...trial, validation: 'stress',
        fields: { ...trial.fields, text: 'Store\n' + trial.fields.text } });
      expect(separateLines.layout.summary.possibleOverlap).toBeUndefined();
      const stress = await call('design_edit', { ...trial, validation: 'stress' });
      expect(stress.layout).toMatchObject({ checked: 3, skippedRules: [], summary: { possibleOverlap: 1 } });
      expect(stress.layout.issues).toContainEqual(expect.objectContaining({ kind: 'possibleOverlap', id: 'distance', priority: 'high', peers: ['name'] }));
      expect((await read()).revision).toBe(before.revision);
      const saved = await call('design_edit', { ...trial, dryRun: false });
      expect((await read()).document.nodes.name).toMatchObject({ text: trial.fields.text, lineHeight: 1.5 });
      expect((await call('design_inspect', { mode: 'audit', preset: 'full', revision: saved.revision, ids: ['board'] })).summary)
        .toEqual(stress.layout.summary);
    });
  } finally { await act(() => chat.release()); }
});

it('distinguishes a nested label hitting the title from padding or a clipped label', async () => {
  const text = { kind: 'text', x: 0, y: 4, width: 300, fontSize: 16, text: 'Ticket', textAlign: 'center' } as const;
  const { call, read, chat } = await openTask({ schemaVersion: designDocumentVersion, documentId: 'nav',
    rootIds: ['board'], nodes: {
      board: { ...frame, childIds: ['title', 'button'] }, title: text,
      button: { ...frame, x: 220, width: 64, height: 32, interaction: { kind: 'back' }, childIds: ['done'] },
      done: { ...text, text: 'Done', textAlign: 'right', width: 64, runs: [{ start: 0, end: 4, fontWeight: 600 }] },
    } });
  try {
    await act(async () => {
      const { revision } = await read();
      const initial = await call('design_inspect', { mode: 'audit', checks: ['possibleOverlap'], includeExpectedOverlaps: true });
      expect(initial.issues).toMatchObject([{ kind: 'expectedOverlap', id: 'button', peers: ['title'], relations: ['spacing'] }]);
      const trial = { revision, action: 'update', ids: ['button'], dryRun: true, validation: 'full' };
      const collision = { kind: 'possibleOverlap', id: 'button', priority: 'high', peers: ['title'] };
      const moved = await call('design_edit', { ...trial, fields: { x: 104 } });
      expect(moved.layout.issues).toContainEqual(expect.objectContaining(collision));
      const clipped = await call('design_edit', { ...trial, fields: { x: 104, width: 28, clip: true } });
      expect(clipped.layout.issues).not.toContainEqual(expect.objectContaining(collision));
      expect(clipped.layout.summary.clipped).toBe(1);
      // Keep the text in place while moving its unclipped frame entirely outside the title.
      const overflow = await call('design_edit', { revision, action: 'batch', dryRun: true, validation: 'stress',
        fields: { operations: [
          { action: 'update', ids: ['button'], fields: { x: 302, clip: false } },
          { action: 'update', ids: ['done'], fields: { x: -198 } },
        ] } });
      expect(overflow.layout.issues).toContainEqual(expect.objectContaining(collision));
    });
  } finally { await act(() => chat.release()); }
});

it('keeps board diagnostics stable under a second board and preserves both sides of a local occlusion in filtered reads', async () => {
  const green = [{ color: '#006C58' }];
  const label = { kind: 'text', x: 28, y: 28, width: 64, widthMode: 'fixed', fontSize: 14, text: 'Buy', fills: green } as const;
  const { call, read, chat } = await openTask({ schemaVersion: designDocumentVersion, documentId: 'diagnostics',
    rootIds: ['board', 'other'], nodes: {
      board: { ...frame, name: 'Shop', fills: green, childIds: ['caption', 'hidden', 'cover'] },
      caption: label,
      hidden: { ...label, name: 'Obscured', y: 106 },
      cover: { kind: 'rectangle', name: 'Overlay', x: 24, y: 100, width: 96, height: 40, cornerRadius: 0, fills: green },
      other: { ...frame, x: 400, fills: [{ color: '#ffffff' }] },
    } });
  try {
    await act(async () => {
      const { revision } = await read();
      const move = { revision, action: 'update', ids: ['other'], fields: { x: 16, y: 16 } };
      const trial = await call('design_edit', { ...move, dryRun: true, validation: 'audit' });
      expect(trial.layout.summary).toEqual({ lowContrast: 1, occludedText: 1 });
      await call('design_edit', move);
      const audit = (args: Record<string, unknown>) => call('design_inspect', { mode: 'audit', ...args });
      const board = { ids: ['board'] };
      expect((await audit(board)).summary).toEqual(trial.layout.summary);
      const region = { ...board, rect: { x: 30, y: 30, width: 4, height: 4 } };
      expect(await audit(region)).toMatchObject({ checked: 2, issues: [{ id: 'caption', kind: 'lowContrast', ratio: 1 }] });
      expect(await audit({ ...region, mode: 'layout' })).toMatchObject({ total: 2, findings: [{ id: 'caption', ratio: 1 }] });
      expect(await audit({ ...region, changesOnly: true, baseRevision: revision })).toMatchObject({
        introduced: [], resolved: [], unchangedCount: 1, geometryChanges: [],
      });
      for (const name of ['Obscured', 'Overlay']) {
        expect(await audit({ name })).toMatchObject({ checked: 1, issues: [
          { kind: 'occludedText', id: 'cover', hiddenTextIds: ['hidden'], path: ['Shop', 'Overlay'] },
        ] });
      }
      const overlay = (x: number) => audit({ name: 'Overlay', rect: { x, y: 110, width: 4, height: 4 } });
      expect(await overlay(30)).toMatchObject({ checked: 1, issues: [{ hiddenTextIds: ['hidden'] }] });
      expect(await overlay(108)).toMatchObject({ checked: 1, issues: [] });
    });
  } finally { await act(() => chat.release()); }
});

it('attributes the same clip across a frame edge and explicit sibling targets without adding off-region rows', async () => {
  const line = { kind: 'text', widthMode: 'fixed', width: 230, x: 16, fontSize: 14, text: 'Row' } as const;
  const { call, chat } = await openTask({ schemaVersion: designDocumentVersion, documentId: 'clipping',
    rootIds: ['board'], nodes: {
      board: { ...frame, x: 1000, y: 400, name: 'Board', childIds: ['panel'] },
      panel: { ...frame, x: 15, y: 20, width: 200, height: 120, name: 'Panel', childIds: ['a', 'b', 'c'] },
      a: { ...line, y: 4 }, b: { ...line, y: 28 }, c: { ...line, y: 64 },
    } });
  try {
    await act(async () => {
      const audit = (args: Record<string, unknown>) => call('design_inspect', { mode: 'audit', checks: ['outOfBounds'], ...args });
      const area = (x: number) => audit({ rect: { x, y: 425, width: 4, height: 42 } });
      const shared = { id: 'panel', clipperId: 'panel', path: ['Board', 'Panel'], affectedCount: 2,
        examples: ['a', 'b'], overflow: [{ edge: 'right', distance: 46 }] };
      expect(await area(1214)).toMatchObject({ checked: 4, issues: [shared] });
      expect(await area(1215)).toMatchObject({ checked: 3, issues: [shared] });
      expect(await audit({ ids: ['a', 'b'] })).toMatchObject({ checked: 2, issues: [shared] });
      expect(await audit({ ids: ['b'] })).toMatchObject({ checked: 1, issues: [{ id: 'b', clipperId: 'panel', affectedCount: 1 }] });
    });
  } finally { await act(() => chat.release()); }
});

it('compares all clipped siblings even when the first four examples and count stay the same', async () => {
  const childIds = ['a', 'b', 'c', 'd', 'e', 'f'];
  const { call, read, chat } = await openTask({ schemaVersion: designDocumentVersion, documentId: 'overflow',
    rootIds: ['board'], nodes: {
      board: { ...frame, childIds },
      ...Object.fromEntries(childIds.map((id, i) => [id, { kind: 'rectangle', x: i === 5 ? 0 : 300, y: 30 * i,
        width: 50, height: 20, cornerRadius: 0 }])),
    } });
  try {
    await act(async () => {
      const { revision } = await read();
      await call('design_edit', { revision, action: 'batch', fields: { operations: [
        { action: 'update', ids: ['e'], fields: { x: 0 } },
        { action: 'update', ids: ['f'], fields: { x: 300 } },
      ] } });
      const diff = await call('design_inspect', { mode: 'audit', changesOnly: true, checks: ['outOfBounds'], baseRevision: revision });
      const group = { kind: 'clipped', clipperId: 'board', affectedCount: 5, examples: childIds.slice(0, 4) };
      expect(diff).toMatchObject({ introduced: [group], resolved: [group], unchangedCount: 0 });
    });
  } finally { await act(() => chat.release()); }
});

it('authorizes a root insertion within a batch without granting access to unrelated siblings', async () => {
  const { call, read, chat, replace } = await openTask({ schemaVersion: designDocumentVersion, documentId: 'nested',
    rootIds: ['board'], nodes: {
      board: { ...frame, childIds: ['selected', 'other'] }, selected: frame, other: frame,
    } }, undefined, ['selected']);
  try {
    await act(async () => {
      const { revision } = await read();
      const insert = { action: 'insert', ids: [], fields: { kind: 'frame', name: 'New board', width: 360, height: 240 } };
      const batch = (id: string) => call('design_edit', { revision, action: 'batch', fields: { operations: [
        insert, { action: 'update', ids: [id], fields: { name: 'Changed' } },
      ] } });
      await expect(batch('other')).rejects.toThrow('fields.operations[1]: Select the target layers');
      expect(replace).not.toHaveBeenCalled();
      expect(await batch('selected')).toMatchObject({ applied: true });
      const { document } = await read();
      expect(document.rootIds).toHaveLength(2);
      expect(document.nodes.selected.name).toBe('Changed');
      expect(replace).toHaveBeenCalledTimes(1);
    });
  } finally { await act(() => chat.release()); }
});

it('predicts only net layer changes across boards and agrees with the saved diff and a repeated batch', async () => {
  const title = { kind: 'text', x: 0, y: 0, widthMode: 'fixed', fontSize: 25, text: 'New delivery window' } as const;
  const { call, chat, read, replace } = await openTask({ schemaVersion: designDocumentVersion, documentId: 'impact',
    rootIds: ['left', 'right'], nodes: {
      left: { ...frame, childIds: ['a'] }, a: { ...title, width: 105 },
      right: { ...frame, x: 400, childIds: ['b'], layout: { direction: 'vertical', align: 'start', padding: 0, gap: 12 } },
      b: { ...title, width: 260 },
    } });
  try {
    await act(async () => {
      const { revision } = await read();
      const command = { revision, action: 'batch', fields: { operations: [
        { action: 'update', ids: ['a', 'b'], fields: { width: 260 } },
        { action: 'update', ids: ['b'], fields: { fontSize: 30 } },
        { action: 'update', ids: ['b'], fields: { fontSize: 25 } },
      ] } };
      expect(await call('design_edit', { ...command, dryRun: true })).toMatchObject({
        matchedCount: 2, changes: 4, layout: { layerCount: 1, layers: [{ id: 'a' }],
          impact: { changedCount: 1, boardCount: 1, wrapChangedCount: 1 } },
      });
      const saved = await call('design_edit', { ...command, includeDiff: true });
      expect(saved.diff.entries).toMatchObject([{ id: 'a', field: 'width', before: 105, after: 260 }]);
      const repeated = { ...command, revision: saved.revision };
      const unchanged = { layerCount: 0, layers: [], impact: { changedCount: 0, boardCount: 0, wrapChangedCount: 0 } };
      expect(await call('design_edit', { ...repeated, dryRun: true, validation: 'audit' })).toMatchObject({ matchedCount: 2, layout: unchanged });
      expect(await call('design_edit', { revision: saved.revision, dryRun: true, action: 'layout', ids: ['right'], fields: { gap: 12 } }))
        .toMatchObject({ matchedCount: 1, layout: unchanged });
      expect(await call('design_edit', repeated)).toMatchObject({ applied: false, revision: saved.revision });
      // Reordering peers changes their stacking even when their solved bounds stay identical.
      const reorder = { action: 'reorder', ids: ['right'], fields: { beforeId: 'left' } };
      expect(await call('design_edit', { revision: saved.revision, dryRun: true, ...reorder }))
        .toMatchObject({ layout: { layers: [{ id: 'right' }], impact: { changedCount: 1, boardCount: 1 } } });
      const restoreOrder = { operations: [reorder, { action: 'reorder', ids: ['right'] }] };
      expect(await call('design_edit', { revision: saved.revision, action: 'batch', dryRun: true, fields: restoreOrder }))
        .toMatchObject({ changes: 2, layout: unchanged });
      expect(replace).toHaveBeenCalledTimes(1);
    });
  } finally { await act(() => chat.release()); }
});

it('refines a nested layout in memory and saves exactly the checked IDs and geometry in one undo step', async () => {
  const { call, chat, documents, documentRef, signal, replace, read } = await openTask({
    schemaVersion: designDocumentVersion, documentId: 'layout-trial', rootIds: ['board', 'other'],
    styles: { inset: { kind: 'number', name: 'Inset', value: 25 } }, nodes: {
      board: { ...frame, x: 820, y: -100, childIds: ['panel', 'aside'] },
      panel: { ...frame, x: 20, y: 0, variableIds: { y: 'inset' }, width: 150, height: 80 },
      aside: { ...frame, x: 50, y: 10, width: 210, height: 100 },
      other: { ...frame },
    },
  }, undefined, ['board']);
  try {
    await act(async () => {
      const original = await read();
      const { revision } = original;
      const first = await call('design_edit', { action: 'insert', revision, dryRun: true, ids: ['panel'], coordinateSpace: 'canvas',
        fields: { kind: 'frame', name: 'Section', x: 890, y: -50, width: 70, height: 65,
          children: [{ kind: 'text', name: 'Caption', text: 'Notes', x: 8, y: 4, fontSize: 14 }] } });
      const id = first.feedback[0].id;
      expect(first).toMatchObject({ applied: false, trialId: expect.any(String), trialOperations: 1,
        feedback: [{ id, parentId: 'panel', parent: { x: 50, y: 25 }, board: { x: 70, y: 50 }, clipped: true },
          { id: 'panel', content: { requiredHeight: 90, outside: 1 } }] });
      const trial = { trialId: first.trialId, dryRun: true, revision };
      await expect(call('design_edit', { ...trial, action: 'update', ids: ['other'], fields: { x: 0 } })).rejects.toThrow('design_view');
      const second = await call('design_edit', { ...trial, action: 'batch', coordinateSpace: 'board', fields: { operations: [
        { action: 'reparent', ids: [id], fields: { parentId: 'aside' } },
        { action: 'update', ids: [id], fields: { y: 30 } },
        { action: 'update', ids: ['panel'], fields: { x: 24 } },
      ] } });
      expect(second).toMatchObject({ applied: false, trialOperations: 4, matchedCount: 2 });
      const query = { mode: 'index', ids: [id], geometry: true };
      await expect(call('design_inspect', { ...query, trialId: first.trialId })).rejects.toThrow('expired');
      const { layers } = await call('design_inspect', { ...query, trialId: second.trialId });
      expect(layers).toMatchObject([{ id, parentId: 'aside', geometry: { parent: { x: 20, y: 20 }, board: { x: 70, y: 30 },
        canvas: { x: 890, y: -70 } } }, { name: 'Caption', geometry: { board: { x: 78, y: 34 } } }]);
      const measured = await call('design_measure_text', { trialId: second.trialId, items: [{ layerId: layers[1].id, text: 'Changed' }] });
      expect(measured.items[0].natural.width).toBeGreaterThan(0);
      const preview = await call('design_preview', { trialId: second.trialId, ids: [id], scale: 1 });
      expect(preview).toMatchObject({ trialId: second.trialId, bounds: { x: 890, y: -70, width: 70, height: 65 } });
      await expect(call('design_inspect', query)).rejects.toThrow('Unknown layer');
      expect(replace).not.toHaveBeenCalled();
      const save = { action: 'commitTrial', revision, trialId: second.trialId };
      await expect(call('design_edit', { ...save, ids: ['other'] })).rejects.toThrow('trialId');
      const receipt = await call('design_edit', save);
      expect(receipt).toMatchObject({ applied: true, insertedCount: 2, feedback: [{ id, parent: { x: 20, y: 20 } }, { id: 'panel' }, { id: 'aside' }, { id: 'board' }] });
      expect((await read()).document.nodes.panel).toMatchObject({ x: 24, y: 0, variableIds: { y: 'inset' } });
      await expect(call('design_edit', save)).rejects.toThrow('expired');
      expect((await call('design_inspect', query)).layers).toEqual(layers);
      expect(replace).toHaveBeenCalledTimes(1);
      const undo = await documents.navigate({ ref: documentRef, expectedRevision: receipt.revision, direction: 'undo' }, signal);
      expect(undo.document).toEqual(original.document);
    });
  } finally { await act(() => chat.release()); }
});

it('keeps flow diagnostics separate from saves, detects repeated work and rejects a stale trial after a concurrent change', async () => {
  const { call, chat, documents, documentRef, signal, replace, read } = await openTask({
    schemaVersion: designDocumentVersion, documentId: 'constraints', rootIds: ['stack'], nodes: {
      stack: { ...frame, childIds: ['item'], layout: { direction: 'vertical', gap: 8, padding: 12, align: 'start' } },
      item: { ...frame, widthMode: 'fill', height: 36 },
    },
  });
  try {
    await act(async () => {
      const { revision } = await read();
      const query = { mode: 'index', ids: ['item'], geometry: true };
      const original = await call('design_inspect', query);
      expect(original.layers[0].geometry).toMatchObject({ position: 'flow', widthMode: 'fill', width: 296 });
      expect((await call('design_inspect', query)).advice.code).toBe('REPEATED_INSPECTION');
      const update = (revision: string, height: number, dryRun = false) =>
        call('design_edit', { action: 'update', revision, dryRun, ids: ['item'], fields: { height } });
      const misplaced = await call('design_edit', { action: 'batch', revision, dryRun: true, fields: {
        operations: [{ action: 'update', ids: ['item'], fields: { y: 120 } }],
      } });
      expect(misplaced.warnings).toContainEqual(expect.stringContaining('Auto layout'));
      expect(misplaced.feedback[0].parent.y).toBe(12);
      const proposed = await update(revision, 196, true);
      expect(proposed.feedback[1]).toMatchObject({ id: 'stack', content: { requiredHeight: 220, outside: 1 } });
      await call('design_edit', { action: 'discardTrial', revision, trialId: proposed.trialId });
      await expect(call('design_preview', { trialId: proposed.trialId })).rejects.toThrow('expired');
      expect(replace).not.toHaveBeenCalled();
      const changed = await update(revision, 64);
      expect((await call('design_inspect', query)).advice).toBeUndefined();
      const restored = await update(changed.revision, 36);
      expect(restored).toMatchObject({ applied: true, advice: { code: 'LAYOUT_OSCILLATION', ids: ['item'] } });
      await update(restored.revision, 36);
      expect(await update(restored.revision, 36)).toMatchObject({ applied: false, advice: { code: 'REPEATED_NO_CHANGE' } });
      const candidate = await update(restored.revision, 48, true);
      const concurrent = await documents.commit({ ref: documentRef, expectedRevision: restored.revision,
        edits: [{ kind: 'update', nodeId: 'item', node: { ...frame, height: 84 } }] }, signal);
      await expect(call('design_edit', { action: 'commitTrial', trialId: candidate.trialId, revision: restored.revision })).rejects.toThrow('REVISION_CONFLICT');
      expect((await read()).revision).toEqual(concurrent.revision);
    });
  } finally { await act(() => chat.release()); }
});

it('preflights the combined result, commits one revision and compares the solved draft to its undo baseline', async () => {
  const { call, chat, documents, documentRef, signal, replace, read } = await openTask({
    schemaVersion: designDocumentVersion, documentId: 'batch', rootIds: ['board'], nodes: {
      board: { ...frame, childIds: ['title', 'card'], fills: [{ color: '#ffffff' }],
        layout: { direction: 'vertical', gap: 4, padding: 0, align: 'start' } },
      title: { kind: 'text', name: 'Title', text: 'A B C D E F', width: 140, widthMode: 'fixed', x: 0, y: 0, fontSize: 14, fills: [{ color: '#000000' }] },
      card: { ...frame, width: 32, height: 24 },
    },
  });
  try {
    await act(async () => {
      const original = await read();
      const revision = original.revision;
      const operations = [
        { action: 'update', ids: ['title'], fields: { name: 'Headline', width: 48 } },
        { action: 'layout', ids: ['board'], fields: { gap: 20 } },
        { action: 'update', where: { name: 'Headline' }, fields: { fills: [{ color: '#ffffff' }] } },
      ];
      const batch = { action: 'batch', revision, fields: { operations } };
      await expect(call('design_edit', { ...batch, fields: { operations: [...operations, { action: 'delete', ids: ['missing'] }] } }))
        .rejects.toThrow('operations[3]');
      const fast = await call('design_edit', { ...batch, dryRun: true });
      expect(fast.layout.skippedRules).toContain('lowContrast');
      const full = await call('design_edit', { ...batch, dryRun: true, validation: 'audit' });
      expect(full.layout.summary).toMatchObject({ lowContrast: 1 });
      expect(full.layout.issues).toContainEqual(expect.objectContaining({ id: 'title', ratio: 1 }));
      expect(replace).not.toHaveBeenCalled();
      const saved = await call('design_edit', batch);
      expect(saved.applied).toBe(true);
      expect(replace).toHaveBeenCalledTimes(1);
      const delta = await call('design_inspect', { mode: 'audit', changesOnly: true, baseRevision: revision });
      expect(delta).toMatchObject({ introduced: [{ kind: 'lowContrast', id: 'title' }], resolved: [], affectedBoards: ['board'],
        wrapChanges: [{ id: 'title', before: 0, beforeLines: 1, afterLines: 2 }] });
      expect(delta.geometryChanges).toContainEqual(expect.objectContaining({ id: 'card' }));
      const filtered = await call('design_inspect', { mode: 'layout', name: ['Headline'], parentId: 'board' });
      expect(filtered.checked).toBe(1);
      const undo = await documents.navigate({ ref: documentRef, expectedRevision: saved.revision, direction: 'undo' }, signal);
      expect(undo.document).toEqual(original.document);
    });
  } finally { await act(() => chat.release()); }
});

it('reports incoming links and subtree size, blocks orphaned links and aliases, then allows a coordinated deletion', async () => {
  const { call, chat, read, replace } = await openTask({ schemaVersion: designDocumentVersion, documentId: 'links',
    rootIds: ['home', 'detail', 'master'], nodes: {
      home: { ...frame, childIds: ['button'] },
      button: { ...frame, interaction: { kind: 'navigate', targetId: 'detail' } },
      detail: { ...frame, x: 380, childIds: ['copy'] },
      copy: { ...frame, instanceOf: 'master' },
      master: { ...frame, x: 780, component: true },
    } });
  try {
    await act(async () => {
      const { revision } = await read();
      const deletion = { action: 'delete', ids: ['detail'] };
      const refs = await call('design_inspect', { mode: 'references', ids: ['detail', 'master'] });
      expect(refs).toMatchObject({ taskScope: 'document', canEditSharedResources: true });
      expect(refs.references).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'button', targetId: 'detail', kind: 'prototype' }),
        expect.objectContaining({ id: 'copy', targetId: 'master', kind: 'instance' }),
      ]));
      expect(await call('design_edit', { ...deletion, revision, dryRun: true })).toMatchObject({
        validated: false, code: 'REFERENCED_LAYERS', estimatedRemovedCount: 2, descendantCount: 1,
        affectedInstanceCount: 1, externalReferenceCount: 1, externalReferences: [{ id: 'button' }],
      });
      await expect(call('design_edit', { ...deletion, revision })).rejects.toThrow('REFERENCED_LAYERS');
      const protectedBatch = { action: 'batch', revision, fields: { operations: [
        { action: 'update', ids: ['button'], fields: { name: 'Pending' } }, { action: 'delete', ids: ['master'] },
      ] } };
      expect(await call('design_edit', { ...protectedBatch, dryRun: true })).toMatchObject({
        code: 'REFERENCED_LAYERS', applied: false, validated: false, operationIndex: 1, path: 'fields.operations[1]',
        externalReferences: [{ id: 'copy', kind: 'instance' }],
      });
      await expect(call('design_edit', protectedBatch)).rejects.toThrow('REFERENCED_LAYERS');
      for (const targetId of ['copy', 'missing', 'master']) {
        await expect(call('design_edit', { revision, action: 'update', ids: ['button'], fields: { interaction: { kind: 'overlay', targetId } } }))
          .rejects.toThrow('top-level prototype board');
      }
      const color = { name: 'Accent', kind: 'color', color: '#abcdef' };
      for (const aliasId of ['missing', 'accent', 'secondary']) {
        await expect(call('design_edit', { revision, dryRun: true, action: 'setStyle',
          fields: { styles: { accent: { ...color, aliasId }, secondary: { ...color, aliasId: 'accent' } } } })).rejects.toThrow(/alias/i);
      }
      expect(replace).not.toHaveBeenCalled();
      const batch = { revision, action: 'batch', fields: { operations: [
        { action: 'update', ids: ['button'], fields: { interaction: null } }, deletion,
      ] } };
      const trial = await call('design_edit', { ...batch, dryRun: true });
      expect(trial.operations[1]).toMatchObject({ matchedCount: 1, estimatedRemovedCount: 2, descendantCount: 1,
        affectedInstanceCount: 1, externalReferenceCount: 0 });
      const result = await call('design_edit', batch);
      expect(result.operations[1].removedCount).toBe(2);
      expect(result.applied).toBe(true);
      const { document } = await read();
      expect(document.nodes.detail).toBeUndefined();
      expect(document.nodes.button.interaction).toBeUndefined();
    });
  } finally { await act(() => chat.release()); }
});

it.each(['horizontal', 'vertical'] as const)('keeps equal sibling sizes when duplicating a %s board with a nested master', async (direction) => {
  const card = { ...frame, width: 280, height: 280, minWidth: 110, maxWidth: 305, widthMode: 'fill', heightMode: 'fill' } as const;
  const { call, chat, read } = await openTask({ schemaVersion: designDocumentVersion, documentId: 'duplicate',
    rootIds: ['row'], nodes: {
      row: { ...frame, width: 640, height: 640, layout: { direction, gap: 16, padding: 0, align: 'start' }, childIds: ['source', 'b', 'c'] },
      source: { ...card, component: true }, b: { ...card, instanceOf: 'source' }, c: { ...card, instanceOf: 'source' },
    } });
  try {
    await act(async () => {
      const { revision } = await read();
      const copied = await call('design_edit', { action: 'duplicate', ids: ['row'], revision });
      const cards = async (parentId: string) => (await call('design_inspect', { mode: 'index', parentId })).layers
        .map(({ bounds }: { bounds: { width: number; height: number } }) => [bounds.width, bounds.height]);
      const sizes = await cards('row');
      expect(sizes).toHaveLength(3);
      expect(sizes[0][direction === 'horizontal' ? 0 : 1]).toBe(202.7);
      expect(await cards(copied.ids[0])).toEqual(sizes);
    });
  } finally { await act(() => chat.release()); }
});
