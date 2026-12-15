import { expect, it, vi } from 'vitest';
import { Util } from 'konva/lib/Util.js';
import { loadYoga } from 'yoga-layout/load';
import { designDocumentVersion, type DesignDocument } from '../../../src/contracts/index.js';
import { emptyDesignLibraryResources } from '../../../src/renderer/components/design-library-resources.js';
import { designCandidate } from '../../../src/renderer/agent/design-edit-preflight.js';
import { auditDesignBoard } from '../../../src/renderer/agent/design-board-audit.js';
import { sampledTextContrast } from '../../../src/renderer/agent/design-sampled-contrast.js';
import { resolveDesignScene } from '../../../src/renderer/design-layout.js';
import * as raster from '../../../src/renderer/export/export-design-png.js';

function grayscale(...values: number[]) {
  return Uint8ClampedArray.from(values.flatMap((value) => [value, value, value, 255]));
}

it('checks text across two flat colors and reports fully covered text only as occluded', async () => {
  const projected: DesignDocument = { schemaVersion: designDocumentVersion, documentId: 'cards', rootIds: ['covered', 'board', 'neighbor'], nodes: {
    neighbor: { kind: 'frame', x: 20, y: 0, width: 40, height: 40, childIds: ['script'] },
    script: { kind: 'script', x: 0, y: 0, width: 40, height: 40 },
    covered: { kind: 'text', x: 0, y: 0, width: 60, fontSize: 14, text: 'Hidden' },
    board: { kind: 'frame', x: 0, y: 0, width: 100, height: 40, fills: [{ color: '#000000' }], childIds: ['light', 'caption'] },
    light: { kind: 'rectangle', x: 50, y: 0, width: 50, height: 40, cornerRadius: 0, fills: [{ color: '#ffffff' }] },
    caption: { kind: 'text', x: 10, y: 0, width: 80, widthMode: 'fixed', fontSize: 14, text: 'Sale price', fills: [{ color: '#ffffff' }] },
  } };
  const scene = resolveDesignScene(await loadYoga(), projected, () => ({ width: 80, height: 18 }));
  const read = vi.spyOn(raster, 'readDesignPixels')
    .mockReturnValueOnce(Uint8ClampedArray.of(0, 0, 0, 255, 255, 255, 255, 255))
    .mockReturnValueOnce(Uint8ClampedArray.of(255, 255, 255, 255, 255, 255, 255, 255))
    .mockReturnValueOnce(Uint8ClampedArray.of(255, 0, 0, 255, 255, 0, 0, 255));
  try {
    const view = { projected, scene };
    const report = await auditDesignBoard(view, projected.rootIds, 'r', ['lowContrast', 'occludedText']);
    expect(report.summary).toEqual({ occludedText: 1, lowContrast: 1 });
    expect(read.mock.calls[0][0].ids).toEqual(['board']);
    expect(report.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'occludedText', id: 'board', hiddenTextIds: ['covered'] }),
      expect.objectContaining({ kind: 'lowContrast', id: 'caption', ratio: 1, minimum: 4.5 }),
    ]));
    expect((await auditDesignBoard(view, ['covered'], 'r', ['lowContrast'])).issues).toEqual([]);
  } finally { read.mockRestore(); }
});

it('samples completed script output without counting generated layers or reusing stale paint in a trial', async () => {
  const label = { kind: 'text', x: 0, y: 0, width: 80, widthMode: 'fixed', fontSize: 14, text: 'Price', fills: [{ color: '#ffffff' }] } as const;
  const script = { kind: 'script', scriptPath: 'seats.js', x: 0, y: 0, width: 100, height: 40 } as const;
  const projected: DesignDocument = { schemaVersion: designDocumentVersion, documentId: 'cinema', rootIds: ['board'], nodes: {
    board: { kind: 'frame', x: 0, y: 0, width: 100, height: 40, childIds: ['seats', 'label'] }, seats: script, label,
  } };
  const output: DesignDocument = { ...projected, rootIds: ['paint'], nodes: {
    paint: { kind: 'rectangle', x: 0, y: 0, width: 100, height: 40, cornerRadius: 0, fills: [{ color: '#ffffff' }] },
  } };
  const layoutEngine = await loadYoga();
  const scene = resolveDesignScene(layoutEngine, projected, () => ({ width: 80, height: 18 }));
  const view = { layoutEngine, scene, projected, document: projected, scriptResults: new Map([['seats', output]]),
    resources: emptyDesignLibraryResources };
  const metrics = { save() {}, restore() {}, measureText: (text: string) => ({ width: text.length * 8 }) };
  const canvas = vi.spyOn(Util, 'createCanvasElement').mockReturnValue({ getContext: () => metrics } as unknown as HTMLCanvasElement);
  const read = vi.spyOn(raster, 'readDesignPixels').mockImplementation(({ document }) => {
    const label = document.nodes.label;
    if (label.kind === 'text' && label.fills?.[0]?.color === '#ff0000') return Uint8ClampedArray.of(255, 0, 0, 255);
    return grayscale(document.nodes['seats/~script/paint'] ? 255 : 0);
  });
  try {
    const checks = ['lowContrast'];
    expect(await auditDesignBoard(view, ['board'], 'r', checks)).toMatchObject({ checked: 3, summary: { lowContrast: 1 } });
    const resized = designCandidate(view, { ...projected, nodes: { ...projected.nodes, seats: { ...script, width: 150 } } });
    expect((await auditDesignBoard(resized, ['board'], 'r', checks)).summary).toEqual({ unverifiedContrast: 1 });
  } finally { read.mockRestore(); canvas.mockRestore(); }
});

it('checks ink under each run at its own threshold, ignoring whitespace and antialiased edges', () => {
  // Gray on black has enough contrast for large text. White whitespace and a half-covered
  // antialiased white glyph are both inside the text box and should not cause a failure.
  const background = Uint8ClampedArray.of(0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255);
  const ink = Uint8ClampedArray.of(100, 100, 100, 255, 255, 255, 255, 255, 128, 128, 128, 255);
  const mask = Uint8ClampedArray.of(0, 0, 255, 255, 0, 0, 0, 0, 255, 0, 0, 128);
  expect(sampledTextContrast(background, ink, mask)).toBeNull();
  mask.set([255, 0, 0, 255]);
  expect(sampledTextContrast(background, ink, mask)).toEqual({ ratio: 3.549, minimum: 4.5 });
});

it.each(['overlay', 'frame outline'] as const)('reports visible text contrast through a translucent %s', async (foreground) => {
  const projected: DesignDocument = { schemaVersion: designDocumentVersion, documentId: 'overlays', rootIds: ['board'], nodes: {
    board: { kind: 'frame', x: 0, y: 0, width: 100, height: 40, fills: [{ color: '#ffffff' }],
      strokes: foreground === 'frame outline' ? [{ color: '#ffffff', alignment: 'inside', width: 20, opacity: 0.8 }] : [],
      childIds: foreground === 'overlay' ? ['base', 'caption', 'cover', 'tint'] : ['base', 'caption'] },
    base: { kind: 'rectangle', x: 0, y: 0, width: 100, height: 40, fills: [{ color: '#ffffff' }] },
    caption: { kind: 'text', x: 0, y: 0, width: 100, widthMode: 'fixed', fontSize: 14, text: 'Sale price', fills: [{ color: '#000000' }] },
    ...(foreground === 'overlay' ? {
      cover: { kind: 'rectangle', x: 0, y: 0, width: 50, height: 40, fills: [{ color: '#ffffff' }] },
      tint: { kind: 'rectangle', x: 50, y: 0, width: 50, height: 40, opacity: 0.8, fills: [{ color: '#ffffff' }] },
    } : {}),
  } };
  const scene = resolveDesignScene(await loadYoga(), projected, () => ({ width: 100, height: 18 }));
  // Two glyph pixels inside the frame's top edge. Paint only the layers in the requested raster.
  const read = vi.spyOn(raster, 'readDesignPixels').mockImplementation(({ document, paintedLayerIds }) => {
    const caption = document.nodes.caption;
    if (caption.kind !== 'text') throw new Error('Expected text');
    const color = caption.fills?.[0]?.color;
    if (color === '#ff0000') return Uint8ClampedArray.of(255, 0, 0, 255, 255, 0, 0, 255);
    const value = (paintedLayerIds && !paintedLayerIds.has('caption')) || color === '#ffffff' ? 255 : 0;
    const tint = document.nodes.tint?.opacity ?? document.nodes.board?.strokes?.[0]?.opacity ?? 0;
    const tinted = 255 * tint + value * (1 - tint);
    return grayscale(document.nodes.cover ? 255 : tinted, tinted);
  });
  try {
    const audit = () => auditDesignBoard({ projected, scene }, ['board'], 'r', ['lowContrast']);
    expect((await audit()).issues).toMatchObject([{ id: 'caption', kind: 'lowContrast', ratio: 1.606 }]);
    const white = { ...projected, nodes: { ...projected.nodes, caption: { ...projected.nodes.caption, fills: [{ color: '#ffffff' }] } } };
    expect((await auditDesignBoard({ projected: white, scene }, ['board'], 'r2', ['lowContrast'])).issues)
      .toMatchObject([{ id: 'caption', kind: 'lowContrast', ratio: 1 }]);
  } finally { read.mockRestore(); }
});

it('measures the painted outline of an unfilled label without counting its hollow interior', async () => {
  const projected: DesignDocument = { schemaVersion: designDocumentVersion, documentId: 'outline', rootIds: ['board'], nodes: {
    board: { kind: 'frame', x: 0, y: 0, width: 100, height: 60, childIds: ['caption'], fills: [{ color: '#ffffff' }] },
    caption: { kind: 'text', x: 4, y: 4, width: 90, text: 'O', fontSize: 42, fills: [], strokes: [{ color: '#000000', width: 2 }] },
  } };
  const scene = resolveDesignScene(await loadYoga(), projected, () => ({ width: 40, height: 48 }));
  const read = vi.spyOn(raster, 'readDesignPixels').mockImplementation(({ document, paintedLayerIds }) => {
    const caption = document.nodes.caption;
    if (caption.kind !== 'text') throw new Error('Expected text');
    if (paintedLayerIds && !paintedLayerIds.has('caption')) return grayscale(255, 255);
    if (caption.strokes?.[0]?.color === '#000000') return grayscale(255, 0);
    return Uint8ClampedArray.of(0, 0, 255, caption.fills?.length ? 255 : 0, 0, 0, 255, caption.strokes?.length ? 255 : 0);
  });
  try {
    expect((await auditDesignBoard({ projected, scene }, ['caption'], 'r', ['lowContrast'])).issues).toEqual([]);
  } finally { read.mockRestore(); }
});

it('keeps transparent backdrops unverified while reporting a definite failure in the same text', () => {
  const background = Uint8ClampedArray.of(0, 0, 0, 0, 255, 255, 255, 255);
  const ink = Uint8ClampedArray.of(0, 0, 0, 255, 0, 0, 0, 255);
  const mask = Uint8ClampedArray.of(255, 0, 0, 255, 255, 0, 0, 255);
  expect(sampledTextContrast(background, ink, mask)).toBeUndefined();
  ink.set([255, 255, 255, 255], 4);
  expect(sampledTextContrast(background, ink, mask)).toEqual({ ratio: 1, minimum: 4.5 });
});
