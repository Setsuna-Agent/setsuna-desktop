import { Group } from 'konva/lib/Group.js';
import { Rect } from 'konva/lib/shapes/Rect.js';
import { expect, it } from 'vitest';
import { invalidateChanges, readArtwork, type DesignTileLayer } from '../../../../src/renderer/canvas/rendering/design-artwork.js';
import { DesignTiles } from '../../../../src/renderer/canvas/rendering/design-tiles.js';
import type { Bounds } from '../../../../src/renderer/design-geometry.js';

const view = { x: 0, y: 0, width: 1280, height: 400, scale: 1, pixelRatio: 1 };

// Record the raster revision actually submitted for a document point, without a GPU.
function tileSurface(fullRasterRegions: readonly Bounds[] = []) {
  let revision = 0;
  const versions = new Map<WebGLTexture, number>();
  const frame: { bounds: Bounds; version: number }[] = [];
  const tiles = new DesignTiles({
    allocate: () => ({}),
    upload(texture) { versions.set(texture, revision); },
    begin() { frame.length = 0; },
    present(texture, bounds) { frame.push({ bounds, version: versions.get(texture)! }); },
    release(texture) { versions.delete(texture); },
  });
  return {
    tiles,
    draw(camera = view, navigating = false) {
      revision++;
      tiles.draw(camera, () => ({} as HTMLCanvasElement), navigating, { planes: 1, animated: 0, fullRasterRegions });
      return (x: number) => frame.find(({ bounds }) => x >= bounds.x && x < bounds.x + bounds.width)?.version;
    },
  };
}

it('repaints both ends of a nested layer move and discards the removed layer while retaining unrelated content', () => {
  const { tiles, draw } = tileSurface();
  const group = new Group();
  const parent = new Group({ x: 40 });
  const node = { kind: 'rectangle', x: 20, y: 50, width: 60, height: 70, cornerRadius: 0 } as const;
  const child = new Group({ id: 'child', x: node.x, y: node.y, designPaint: { node } satisfies DesignTileLayer });
  group.add(parent);
  parent.add(child);
  child.add(new Rect({ width: node.width, height: node.height }));
  const read = () => readArtwork(group, view, { content: {}, fonts: 0 });
  const original = read();
  draw();

  child.x(1050);
  const moved = read();
  invalidateChanges(original, moved, (box) => tiles.invalidate(box));
  const afterMove = draw();
  expect([afterMove(80), afterMove(640), afterMove(1110)]).toEqual([2, 1, 2]);

  child.remove();
  invalidateChanges(moved, read(), (box) => tiles.invalidate(box));
  const afterRemoval = draw();
  expect([afterRemoval(80), afterRemoval(640), afterRemoval(1110)]).toEqual([2, 1, 3]);
});

it('refreshes a cached shadow when its source enters and leaves the raster, retaining unrelated tiles', () => {
  const group = new Group();
  group.add(new Rect({ x: -176, y: 100, width: 40, height: 100, fill: 'red', stroke: 'black', strokeWidth: 1,
    shadowColor: 'black', shadowOffsetX: 180, shadowBlur: 2 }));
  const { fullRasterRegions } = readArtwork(group, view, { content: {}, fonts: 0 });
  const { draw } = tileSurface(fullRasterRegions);
  const pan = { ...view, x: 201 };
  draw();
  const entered = draw(pan, true);
  expect([entered(pan.x + 20), entered(pan.x + 640)]).toEqual([2, 1]);
  const left = draw(view, true);
  expect([left(20), left(640)]).toEqual([3, 1]);
  expect(draw(pan, true)(pan.x + 20)).toBe(4);
});

it('reuses a clean zoom preview but never presents stale edits or retains preview resolution after navigation', () => {
  const { tiles, draw } = tileSurface();
  draw();
  const zoom = { ...view, x: -64, y: -20, scale: 1.1 };
  expect(draw(zoom, true)(640)).toBe(1);
  tiles.invalidate({ x: 600, y: 80, width: 80, height: 60 });
  expect(draw(zoom, true)(640)).toBe(3);
  const next = { ...zoom, scale: 1.2 };
  expect(draw(next, true)(640)).toBe(3);
  expect(draw(next)(640)).toBe(5);
  expect(draw({ ...next, pixelRatio: 2, width: 2560, height: 800 })(1280)).toBe(6);
});
