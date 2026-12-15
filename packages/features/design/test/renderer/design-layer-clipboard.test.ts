// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { loadYoga } from 'yoga-layout/load';
import { applyDesignEdits } from '../../src/contracts/apply-design-edits.js';
import { designDocumentCodec, designDocumentVersion, type DesignDocument } from '../../src/contracts/index.js';
import { projectDesignComponents } from '../../src/renderer/components/design-components.js';
import { copyDesignBranches, parseDesignClipboard, pasteDesignBranches } from '../../src/renderer/context/design-layer-clipboard.js';
import { resolveDesignScene } from '../../src/renderer/design-layout.js';

it('reflows a pasted instance with its bindings and overrides, and only expands it on detached paste', async () => {
  const ref = { projectId: 'project', path: 'tickets.design.json' };
  const frame = { kind: 'frame', x: 0, y: 0, width: 68, height: 40, childIds: [] };
  const layout = { direction: 'horizontal', padding: 0, gap: 0, align: 'start' };
  const day = { ...frame, instanceOf: 'date', widthMode: 'fill', variableIds: { minWidth: 'minimum' },
    contentOverrides: { label: { kind: 'text', text: 'Friday' } } };
  const doc = designDocumentCodec.parse({ schemaVersion: designDocumentVersion, documentId: 'tickets',
    styles: { minimum: { kind: 'number', name: 'Minimum', value: 32 } }, rootIds: ['date', 'row', 'wide'], nodes: {
      date: { ...frame, component: true, childIds: ['label'] },
      label: { kind: 'text', x: 0, y: 0, width: 50, fontSize: 14, text: 'Monday' },
      row: { ...frame, layout, childIds: ['day'] }, day, wide: { ...frame, width: 180, layout },
    } });
  const yoga = await loadYoga();
  const solve = (document: DesignDocument) => resolveDesignScene(yoga, document, () => ({ width: 48, height: 16 }));
  const projected = projectDesignComponents(doc);
  const scene = solve(projected);
  const clip = parseDesignClipboard(copyDesignBranches(ref, projected, scene, ['day'], { x: 0, y: 0 }, doc));
  function paste(detached: boolean) {
    const { ids: [id], edits } = pasteDesignBranches(clip, doc, ref, { parentId: 'wide', parent: scene.wide,
      beforeId: null, origin: { x: 0, y: 0 }, detached });
    const saved = designDocumentCodec.parse(JSON.parse(JSON.stringify(applyDesignEdits(doc, edits))));
    const result = projectDesignComponents(saved);
    return { node: saved.nodes[id], label: result.nodes[id + '/label'], width: solve(result)[id].width };
  }
  expect(paste(false)).toMatchObject({ node: { instanceOf: 'date', widthMode: 'fill', childIds: [],
    variableIds: day.variableIds, contentOverrides: day.contentOverrides }, label: { text: 'Friday' }, width: 180 });
  expect(paste(true)).toMatchObject({ node: { instanceOf: undefined, widthMode: 'fixed' }, width: 68 });
  const withoutMaster = designDocumentCodec.parse({ ...doc, rootIds: [], nodes: {} });
  const target = { parentId: null, beforeId: null, origin: { x: 0, y: 0 } };
  expect(() => pasteDesignBranches(clip, withoutMaster, ref, target)).toThrow('Missing component date');
  const other = { ...withoutMaster, documentId: 'other' };
  const foreign = pasteDesignBranches(clip, other, { ...ref, path: 'other.design.json' }, target);
  expect(foreign.warnings).toHaveLength(1);
  const saved = applyDesignEdits(other, foreign.edits);
  expect(Object.values(saved.nodes)).toContainEqual(expect.objectContaining({ kind: 'text', text: 'Friday' }));
});

it('pastes the resolved appearance and reconnects only styles and prototype targets owned by the destination', async () => {
  const ref = { projectId: 'project', path: 'source.design.json' };
  const first = designDocumentCodec.parse({ schemaVersion: designDocumentVersion, documentId: 'source', rootIds: ['button', 'layer-1'],
    styles: { accent: { kind: 'color', name: 'Accent', color: '#aa2244' }, radius: { kind: 'number', name: 'Radius', value: 12 } }, nodes: {
      button: { kind: 'rectangle', x: 0, y: 0, width: 100, height: 40, cornerRadius: 4,
        variableIds: { cornerRadius: 'radius', x: 'radius' }, fills: [{ color: '#000000', styleId: 'accent' }],
        interaction: { kind: 'navigate', targetId: 'layer-1' } },
      'layer-1': { kind: 'frame', x: 0, y: 80, width: 200, height: 160, childIds: [] },
    } });
  const other = designDocumentCodec.parse({ ...first, documentId: 'other',
    styles: { accent: { kind: 'color', name: 'Accent', color: '#1122aa' }, radius: { kind: 'number', name: 'Radius', value: 24 } } });
  const projected = projectDesignComponents(first);
  const scene = resolveDesignScene(await loadYoga(), projected, () => ({ width: 1, height: 1 }));
  function paste(destination: DesignDocument, path: string, roots = ['button']) {
    const clip = parseDesignClipboard(copyDesignBranches(ref, projected, scene, roots, { x: 0, y: 0 }, first));
    const { ids, edits } = pasteDesignBranches(clip, destination, { ...ref, path }, { parentId: null, beforeId: null, origin: { x: 120, y: 0 } });
    const saved = designDocumentCodec.parse(JSON.parse(JSON.stringify(applyDesignEdits(destination, edits))));
    return { button: projectDesignComponents(saved).nodes[ids[0]], ids };
  }
  const local = paste(first, ref.path).button;
  expect(local).toMatchObject({ x: 132, fills: [{ styleId: 'accent' }], interaction: { targetId: 'layer-1' } });
  expect(local.variableIds).toEqual({ cornerRadius: 'radius' });
  expect(paste(other, 'other.design.json').button).toMatchObject({
    cornerRadius: 12, variableIds: undefined, fills: [{ color: '#aa2244', styleId: undefined }], interaction: undefined,
  });
  const linked = paste({ ...other, libraries: { source: ref.path } }, 'other.design.json', ['button', 'layer-1']);
  expect(linked.button).toMatchObject({
    variableIds: { cornerRadius: 'source:radius' }, fills: [{ color: '#aa2244', styleId: 'source:accent' }], interaction: { targetId: linked.ids[1] },
  });
});
