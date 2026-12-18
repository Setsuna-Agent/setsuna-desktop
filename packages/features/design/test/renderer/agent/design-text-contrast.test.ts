import { Util } from 'konva/lib/Util.js';
import { beforeEach, expect, it, vi } from 'vitest';
import { loadYoga } from 'yoga-layout/load';
import { designDocumentVersion, type DesignDocument } from '../../../src/contracts/index.js';
import { auditDesignBoard } from '../../../src/renderer/agent/design-board-audit.js';
import { resolveDesignScene } from '../../../src/renderer/design-layout.js';
import { measureDesignText } from '../../../src/renderer/design-text.js';

beforeEach(() => {
  const metrics = { save() {}, restore() {}, measureText: (text: string) => ({ width: text.length * 8 }) };
  const canvas = vi.spyOn(Util, 'createCanvasElement').mockReturnValue({ getContext: () => metrics } as unknown as HTMLCanvasElement);
  return () => { canvas.mockRestore(); };
});

it('measures contrast inside a round avatar and leaves text crossing its stroke for review', async () => {
  const yoga = await loadYoga();
  async function inspect(x: number, y: number, color: string) {
    const projected: DesignDocument = { schemaVersion: designDocumentVersion, documentId: 'avatar', rootIds: ['badge'], nodes: {
      badge: { kind: 'frame', x: 0, y: 0, width: 24, height: 24, cornerRadius: 99, childIds: ['initial'],
        fills: [{ color: '#ffffff' }], strokes: [{ width: 2, alignment: 'inside', color: '#000000' }] },
      initial: { kind: 'text', text: 'A', x, y, width: 8, fontSize: 10, fills: [{ color }] },
    } };
    const scene = resolveDesignScene(yoga, projected, () => ({ width: 8, height: 12 }));
    return (await auditDesignBoard({ projected, scene }, projected.rootIds, 'current', ['lowContrast'])).issues;
  }
  expect(await inspect(8, 6, '#000000')).toEqual([]);
  const [borderline] = await inspect(8, 6, '#77767c');
  if (borderline?.kind !== 'lowContrast') throw new Error('Expected a failing ratio just below 4.5.');
  expect(borderline.ratio).toBeLessThan(borderline.minimum);
  const issues = await inspect(8, 6, '#ffffff');
  expect(issues).toMatchObject([{ kind: 'lowContrast', id: 'initial', ratio: 1, minimum: 4.5 }]);
  const [issue] = issues;
  if (issue.kind !== 'lowContrast' || !issue.suggestedColor) throw new Error('Expected a color for a solid background.');
  expect(await inspect(8, 6, issue.suggestedColor)).toEqual([]);
  expect(await inspect(5, 4, '#ffffff')).toMatchObject([{ kind: 'unverifiedContrast', id: 'initial' }]);
});

it('separates poster and icon composition from colliding copy and partial intersections', async () => {
  const rect = { kind: 'rectangle', x: 0, y: 0, width: 48, height: 20, cornerRadius: 2 } as const;
  const label = { kind: 'text', text: 'Time', fontSize: 12, x: 10, y: 30, width: 64 } as const;
  const projected: DesignDocument = { schemaVersion: designDocumentVersion, documentId: 'ticket', rootIds: ['board'], nodes: {
    board: { kind: 'frame', x: 0, y: 0, width: 320, height: 200, childIds: ['poster', 'label', 'time', 'edge', 'case', 'charge'] },
    poster: { kind: 'image', x: 0, y: 0, width: 180, height: 190, assetPath: 'design-assets/poster.png' },
    label, time: { ...label, x: 35 }, edge: { ...label, x: 160 },
    case: { ...rect, x: 240, strokes: [{ color: '#111111', width: 1 }] },
    charge: { ...rect, x: 244, y: 4, width: 32, height: 12, fills: [{ color: '#111111' }] },
  } };
  const scene = resolveDesignScene(await loadYoga(), projected, measureDesignText);
  const audit = (include: boolean) => auditDesignBoard({ projected, scene }, ['board'], 'current', ['possibleOverlap'], include);
  const collisions = (await audit(false)).issues;
  expect(collisions).toMatchObject([{ kind: 'possibleOverlap', id: 'time', priority: 'high', peers: ['label'] },
    { kind: 'possibleOverlap', id: 'edge', peers: ['poster'] }]);
  const all = (await audit(true)).issues;
  expect(all).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'expectedOverlap', id: 'label', peers: ['poster'], relations: ['background'] }),
    expect.objectContaining({ kind: 'expectedOverlap', id: 'charge', peers: ['case'], relations: ['decoration'] }),
  ]));
});

it('ignores only the internal artwork of a marked icon and reports its collisions with text and controls', async () => {
  const shape = { kind: 'rectangle', x: 0, y: 0, width: 24, height: 24, cornerRadius: 0, fills: [{ color: '#111111' }] } as const;
  const projected: DesignDocument = { schemaVersion: designDocumentVersion, documentId: 'symbol', rootIds: ['board'], nodes: {
    board: { kind: 'frame', x: 0, y: 0, width: 160, height: 80, childIds: ['symbol', 'label'] },
    symbol: { kind: 'frame', role: 'icon', x: 0, y: 0, width: 48, height: 48, childIds: ['a', 'b', 'button'] },
    a: shape, b: { ...shape, x: 12 }, button: { ...shape, y: 20, interaction: { kind: 'back' } },
    label: { kind: 'text', text: 'Time', fontSize: 12, x: 30, y: 0, width: 42 },
  } };
  const scene = resolveDesignScene(await loadYoga(), projected, measureDesignText);
  const report = await auditDesignBoard({ projected, scene }, ['board'], 'current', ['possibleOverlap'], true);
  expect(report.issues).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'expectedOverlap', id: 'b', peers: ['a'], relations: ['illustration'] }),
    expect.objectContaining({ kind: 'possibleOverlap', id: 'button' }),
    expect.objectContaining({ kind: 'possibleOverlap', id: 'label', peers: ['symbol'] }),
  ]));
});

it('prioritizes conflicting controls and preserves foreground collisions on a composed poster', async () => {
  const poster = { x: 0, y: 0, width: 180, height: 210 };
  const panel = { kind: 'frame', ...poster, height: 32, childIds: [] } as const;
  const button = { ...panel, x: 200, width: 50, interaction: { kind: 'back' } } as const;
  const shape = { kind: 'vector', x: 0, y: 0, width: 18, height: 18, geometry: { kind: 'svg',
    viewBox: { x: 0, y: 0, width: 18, height: 18 }, paths: [{ data: 'M0 0 H18 V18 H0 Z' }] } } as const;
  const projected: DesignDocument = { schemaVersion: designDocumentVersion, documentId: 'posters', rootIds: ['board'], nodes: {
    board: { ...panel, width: 320, height: 240, childIds: ['poster', 'nav', 'collision', 'back', 'close'] },
    poster: { kind: 'frame', ...poster, childIds: ['image', 'shade', 'title', 'art'] },
    image: { kind: 'image', ...poster, assetPath: 'design-assets/poster.png' },
    shade: { kind: 'rectangle', ...poster, cornerRadius: 0, opacity: 0.3, fills: [{ color: '#000000' }] },
    title: { kind: 'text', x: 12, y: 150, width: 80, fontSize: 20, text: 'Cinema' },
    art: { ...panel, group: true, width: 32, y: 55, childIds: ['a', 'b'] },
    a: shape, b: { ...shape, x: 8 },
    nav: panel, collision: { ...panel, y: 144, fills: [{ color: '#000000' }] },
    // A one-pixel intersection still belongs to both hit targets.
    back: button, close: { ...button, x: 249, interaction: { kind: 'close' } },
  } };
  const scene = resolveDesignScene(await loadYoga(), projected, measureDesignText);
  const audit = (include: boolean) => auditDesignBoard({ projected, scene }, ['board'], 'current', ['possibleOverlap'], include);
  expect((await audit(false)).issues).toMatchObject([
    { kind: 'possibleOverlap', priority: 'high', id: 'close', peers: ['back'] },
    { kind: 'possibleOverlap', id: 'collision', peers: ['poster'] },
  ]);
  expect((await audit(true)).issues).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'shade', peers: ['image'], relations: ['overlay'] }),
    expect.objectContaining({ id: 'b', peers: ['a'], relations: ['illustration'] }),
    expect.objectContaining({ id: 'nav', peers: ['poster'], relations: ['background'] }),
  ]));
});
