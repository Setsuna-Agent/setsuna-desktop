import { strFromU8, unzipSync } from 'fflate';
import paper from 'paper';
import { expect, it } from 'vitest';
import { loadYoga } from 'yoga-layout/load';
import { designDocumentVersion, type DesignDocument } from '../../../src/contracts/document.js';
import { resolveDesignScene } from '../../../src/renderer/design-layout.js';
import { renderSketchArchive } from '../../../src/renderer/export/sketch/sketch-archive.js';
import { buildSketchPage } from '../../../src/renderer/export/sketch/sketch-layer.js';
import { importSketchDocument } from '../../../src/runtime/sketch/index.js';

it('writes native Sketch layers, resolved layout, text runs, and reusable image data that can be imported again', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==';
  const frame = { x: 0, y: 0, width: 240, height: 144 };
  const document: DesignDocument = { schemaVersion: designDocumentVersion, documentId: 'share', rootIds: ['home', 'detail'], prototypeStartId: 'home', nodes: {
    home: { ...frame, kind: 'frame', name: 'Home', childIds: ['title', 'photo', 'icon'],
      layout: { direction: 'vertical', padding: 12, gap: 8, align: 'start' } },
    detail: { ...frame, x: 300, kind: 'frame', name: 'Detail', childIds: [] },
    title: { ...frame, x: 90, width: 180, kind: 'text', name: 'Title', text: 'Go next', widthMode: 'fixed', fontSize: 18, fontFamily: 'Arial',
      runs: [{ start: 3, end: 7, fontWeight: 700, color: '#aabbcc' }], interaction: { kind: 'navigate', targetId: 'detail' } },
    photo: { ...frame, width: 28, height: 28, kind: 'image', name: 'Photo', assetPath: 'photo.png' },
    icon: { ...frame, width: 24, height: 24, kind: 'vector', name: 'Check', rotation: 17, strokes: [{ color: '#000000', width: 2 }],
      geometry: { kind: 'svg', viewBox: { x: 0, y: 0, width: 24, height: 24 }, paths: [{ data: 'M4 12 C6 12 8 14 10 16 L20 6' }] } },
  } };
  const scene = resolveDesignScene(await loadYoga(), document, () => ({ width: 100, height: 24 }));
  const signal = new AbortController().signal;
  const file = await renderSketchArchive({ document, scene, ids: document.rootIds }, 'Share', 'Share.sketch',
    async () => ({ src: `data:image/png;base64,${png}` } as HTMLImageElement), signal);
  const entries = unzipSync(file.bytes);
  const source = JSON.parse(strFromU8(entries['document.json']));
  const page = JSON.parse(strFromU8(entries[source.pages[0]._ref + '.json']));
  const imageRef = source.assets.images[0]._ref;
  expect(Buffer.from(entries[imageRef]).toString('base64')).toBe(png);
  expect(page.layers[0]).toMatchObject({ _class: 'artboard', layers: [
    { _class: 'text', frame: { x: 12, y: 12 }, attributedString: { string: 'Go next' } },
    { _class: 'rectangle', style: { fills: [{ fillType: 4, image: { _ref: imageRef } }] } },
    { _class: 'shapePath', rotation: -17, points: [expect.objectContaining({ hasCurveFrom: true }), expect.anything(), expect.anything()] },
  ] });
  const reopened = await importSketchDocument(source, [page], 'reopened', async (ref) =>
    (ref as { _ref: string })._ref === imageRef ? 'photo.png' : undefined, signal);
  const [home, detail] = reopened.rootIds;
  const board = reopened.nodes[home];
  if (board.kind !== 'frame') throw new Error('Expected an editable artboard.');
  const [title, photo, icon] = board.childIds.map((id) => reopened.nodes[id]);
  expect(reopened.prototypeStartId).toBe(home);
  expect(title).toMatchObject({ kind: 'text', runs: [{ start: 3, end: 7, fontWeight: 700, color: '#aabbcc' }],
    interaction: { kind: 'navigate', targetId: detail } });
  expect(photo).toMatchObject({ fills: [{ image: { assetPath: 'photo.png', fit: 'cover' } }] });
  expect(icon).toMatchObject({ kind: 'vector', rotation: 17, geometry: { kind: 'path', closed: false } });
});

it('keeps the full source image behind each crop and scopes content masks away from the frame background', async () => {
  const box = { x: 0, y: 0, width: 100, height: 100 };
  const photo = { ...box, kind: 'image' as const, assetPath: 'wide.png' };
  const document: DesignDocument = { schemaVersion: designDocumentVersion, documentId: 'crop', rootIds: ['board'], nodes: {
    board: { ...box, kind: 'frame', fills: [{ color: '#ff0000' }], childIds: ['circle', 'left', 'right'], maskId: 'circle' },
    circle: { ...box, kind: 'ellipse', width: 40 },
    left: { ...photo, name: 'Left', crop: { x: 0, y: 0.5 } },
    right: { ...photo, name: 'Right', crop: { x: 1, y: 0.5 } },
  } };
  const scene = resolveDesignScene(await loadYoga(), document, () => ({ width: 0, height: 0 }));
  const scope = new paper.PaperScope();
  scope.setup(new scope.Size(1, 1));
  try {
    const page = buildSketchPage(scope, { document, scene, ids: document.rootIds }, 'Crop', new Map([
      ['wide.png', { width: 300, height: 100, ref: { _class: 'MSJSONFileReference', _ref_class: 'MSImageData', _ref: 'images/wide.png' } }],
    ]));
    const restored = await importSketchDocument({ _class: 'document' }, [JSON.parse(JSON.stringify(page))], 'imported',
      async () => 'wide.png', new AbortController().signal);
    const board = restored.nodes[restored.rootIds[0]];
    if (board.kind !== 'frame') throw new Error('Expected an artboard.');
    expect(board.maskId).toBeUndefined();
    const [background, content] = board.childIds.map((id) => restored.nodes[id]);
    expect(background.fills).toEqual([expect.objectContaining({ color: '#ff0000' })]);
    if (content.kind !== 'frame') throw new Error('Expected masked content.');
    expect(restored.nodes[content.maskId!].kind).toBe('ellipse');
    const crops = content.childIds.filter((id) => id !== content.maskId).map((id) => {
      const group = restored.nodes[id];
      if (group.kind !== 'frame' || !group.maskId) throw new Error('Expected a crop mask.');
      return restored.nodes[group.childIds.find((child) => child !== group.maskId)!];
    });
    expect(crops).toMatchObject([
      { x: 0, width: 300, fills: [{ image: { assetPath: 'wide.png' } }] },
      { x: -200, width: 300, fills: [{ image: { assetPath: 'wide.png' } }] },
    ]);
  } finally { scope.remove(); }
});
