import { materializePptxPresentation } from '@silurus/ooxml/node';
import { strFromU8, unzipSync } from 'fflate';
import { Util } from 'konva/lib/Util.js';
import { expect, it, vi } from 'vitest';
import { loadYoga } from 'yoga-layout/load';
import { designDocumentVersion, type DesignDocument } from '../../../../src/contracts/document.js';
import { resolveDesignScene } from '../../../../src/renderer/design-layout.js';
import { measureDesignText } from '../../../../src/renderer/design-text.js';
import { renderPowerPoint } from '../../../../src/renderer/export/pptx/render-powerpoint.js';

it('reopens a mixed-size deck with editable nested text, curves and independent crops of the same embedded image', async () => {
  const metrics = { save() {}, restore() {}, measureText: (text: string) => ({ width: text.length * 8 }) };
  const canvas = vi.spyOn(Util, 'createCanvasElement').mockReturnValue({ getContext: () => metrics } as unknown as HTMLCanvasElement);
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==';
  const images = new Map([['assets/private-name.png', { naturalWidth: 200, naturalHeight: 100, src: 'data:image/png;base64,' + png } as HTMLImageElement]]);
  const board = { kind: 'frame' as const, width: 1280, height: 720, x: -500, y: 230, rotation: 30 };
  const photo = { kind: 'image' as const, assetPath: 'assets/private-name.png', x: 0, y: 0, width: 100, height: 100 };
  const document: DesignDocument = { schemaVersion: designDocumentVersion, documentId: 'doc', rootIds: ['main', 'phone'], nodes: {
    main: { ...board, name: 'Sales & <growth>', childIds: ['label', 'avatar', 'curve', 'hidden'] },
    label: { kind: 'frame', x: 150, y: 200, width: 450, height: 88, cornerRadius: 12, rotation: 20, childIds: ['title'],
      fills: [{ color: '#fafafa' }], strokes: [{ color: '#ff0000', width: 4, alignment: 'inside' }],
      layout: { direction: 'vertical', padding: 16, gap: 8, align: 'start' } },
    title: { kind: 'text', x: 0, y: 0, width: 416, text: '销量 & <2026>\nQ4', fontSize: 20, runs: [{ start: 0, end: 2, fontWeight: 700 }] },
    avatar: { kind: 'frame', x: 10, y: 10, width: 100, height: 100, childIds: ['mask', 'left'], maskId: 'mask' },
    mask: { kind: 'ellipse', x: 0, y: 0, width: 100, height: 100 },
    left: { ...photo, crop: { x: 0, y: 0.5 } },
    curve: { kind: 'vector', x: 200, y: 450, width: 300, height: 100, strokes: [{ width: 2, color: '#112233' }],
      geometry: { kind: 'path', closed: false, anchors: [{ x: 0, y: 1, outgoing: { x: 0.4, y: 0 } }, { x: 1, y: 0 }] } },
    hidden: { kind: 'text', text: 'do not deliver', x: 50, y: 300, width: 400, fontSize: 20, hidden: true },
    phone: { ...board, width: 720, height: 1280, x: 1000, childIds: ['right'] },
    right: { ...photo, crop: { x: 1, y: 0.5 } },
  } };
  try {
    const scene = resolveDesignScene(await loadYoga(), document, measureDesignText);
    const file = await renderPowerPoint({ document, scene, ids: document.rootIds }, 'slides.pptx', images, undefined, new AbortController().signal);
    const deck = await materializePptxPresentation(file.bytes);
    expect(deck.slides).toHaveLength(2);
    const [first, second] = deck.slides;
    expect(first.elements).toMatchObject([
      { type: 'shape', geometry: 'roundRect', rotation: 20, stroke: null },
      { type: 'shape', rotation: 20, textBody: { paragraphs: [
        { runs: [{ text: '销量', bold: true }, { text: ' & <2026>', bold: false }] }, { runs: [{ text: 'Q4' }] },
      ] } },
      { type: 'shape', geometry: 'roundRect', rotation: 20, fill: { fillType: 'none' }, stroke: { alignment: 'in', color: 'FF0000' } },
      { type: 'picture', srcRect: { l: 0, r: 0.5 }, custGeom: [expect.anything()] },
      { type: 'shape', custGeom: [expect.anything()] },
    ]);
    expect(second.elements).toMatchObject([{ type: 'picture', x: 4167188, y: 0, width: 535781, height: 535781, srcRect: { l: 0.5, r: 0 } }]);
    const entries = unzipSync(file.bytes);
    const media = Object.keys(entries).filter((path) => path.startsWith('ppt/media/'));
    expect(media).toHaveLength(1);
    expect(Buffer.from(entries[media[0]]).toString('base64')).toBe(png);
    expect(strFromU8(entries['ppt/slides/slide1.xml'])).not.toContain('do not deliver');
    expect(strFromU8(entries['ppt/slides/_rels/slide1.xml.rels'])).not.toContain('private-name');
  } finally { canvas.mockRestore(); }
});
