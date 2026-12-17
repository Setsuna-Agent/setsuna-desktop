import { intersectBounds, unionBounds, type Bounds } from '../../design-geometry.js';
import type { CanvasViewport } from '../../use-design-canvas-gestures.js';
import type { WebGLSurface } from './webgl-surface.js';

const size = 512;
// Bilinear filtering at fractional pan/zoom must see the first pixel of the adjacent tile.
const gutter = 1;
const edge = size + 2 * gutter;
const maxTiles = 96;

type Tile = { textures: WebGLTexture[]; dirty?: 'all' | 'animated'; world: Bounds };
type Raster = (area: Bounds, plane: number) => HTMLCanvasElement;
type TileComposition = Readonly<{ planes: number; animated: number; fullRasterRegions: readonly Bounds[] }>;
export type TileViewport = CanvasViewport & Readonly<{ width: number; height: number; pixelRatio: number }>;

// Leave space for a partially visible row and column. Large displays can always
// keep the scene in one plane rather than multiplying the GPU memory budget.
export function canSeparatePlanes(view: TileViewport, count: number) {
  return count > 1 && (Math.ceil(view.width / size) + 1) * (Math.ceil(view.height / size) + 1) * count <= maxTiles;
}

function gridOrigin(length: number) {
  return Math.floor((length - Math.ceil((length + 32) / size) * size) / 2);
}

function sameBounds(a: Bounds | null, b: Bounds | null) {
  return a?.x === b?.x && a?.y === b?.y && a?.width === b?.width && a?.height === b?.height;
}

/** Tile addresses stay in the document's pixel grid as the camera moves. */
export class DesignTiles {
  private readonly tiles = new Map<string, Tile>();
  private level?: TileViewport;
  private coverage?: Bounds;
  private planes = 1;

  constructor(private readonly surface: Pick<WebGLSurface, 'allocate' | 'upload' | 'present' | 'release' | 'begin'>) {}

  clear() {
    for (const tile of this.tiles.values()) tile.textures.forEach(this.surface.release);
    this.tiles.clear();
    this.level = undefined;
    this.coverage = undefined;
  }

  invalidate(bounds: Bounds, scope: 'all' | 'animated' = 'all') {
    for (const tile of this.tiles.values()) {
      if (tile.dirty !== 'all' && intersectBounds(tile.world, bounds)) tile.dirty = scope;
    }
  }

  draw(view: TileViewport, raster: Raster, navigating: boolean, composition: TileComposition) {
    const { pixelRatio } = view;
    const { planes } = composition;
    if (this.planes !== planes) this.clear();
    this.planes = planes;
    const previous = this.level;
    if (previous) {
      const dx = (view.x - previous.x) * pixelRatio;
      const dy = (view.y - previous.y) * pixelRatio;
      // Fractionally translated textures blur text. Settle on the exact device grid.
      if (previous.pixelRatio !== pixelRatio || (!navigating &&
        (Math.abs(dx - Math.round(dx)) > 1e-6 || Math.abs(dy - Math.round(dy)) > 1e-6))) this.clear();
    }
    if (this.level && this.level.scale !== view.scale) {
      const ratio = view.scale / this.level.scale;
      if (navigating && ratio >= 0.8 && ratio <= 1.25 && this.composite(view, this.level, composition)) return true;
      this.clear();
    }
    this.level ??= view;
    return this.composite(view, this.level, composition, raster);
  }

  private composite(view: TileViewport, level: TileViewport, composition: TileComposition, raster?: Raster) {
    const { width, height, pixelRatio } = view;
    const ratio = view.scale / level.scale;
    const originX = gridOrigin(level.width);
    const originY = gridOrigin(level.height);
    const dx = (view.x - level.x * ratio) * pixelRatio;
    const dy = (view.y - level.y * ratio) * pixelRatio;
    const x0 = Math.floor((-dx / ratio - originX) / size);
    const y0 = Math.floor((-dy / ratio - originY) / size);
    const x1 = Math.ceil(((width - dx) / ratio - originX) / size);
    const y1 = Math.ceil(((height - dy) / ratio - originY) / size);
    const count = (x1 - x0) * (y1 - y0);
    const limit = Math.floor(maxTiles / this.planes);
    if (!Number.isSafeInteger(count) || count <= 0 || count > limit
      || ![x0, x1, y0, y1].every(Number.isSafeInteger)) return false;

    const visible = [];
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const key = `${x},${y}`;
        const left = x * size + originX;
        const top = y * size + originY;
        const rect = { x: dx + left * ratio, y: dy + top * ratio, width: size * ratio, height: size * ratio };
        let tile = this.tiles.get(key);
        // During a pinch only reuse a complete level. Never stretch across missing or stale pixels.
        if (!raster && (!tile || tile.dirty)) return false;
        if (!tile) {
          const scale = level.scale * pixelRatio;
          const world = { x: (left - gutter - level.x * pixelRatio) / scale, y: (top - gutter - level.y * pixelRatio) / scale,
            width: edge / scale, height: edge / scale };
          tile = { textures: [], world, dirty: 'all' };
        }
        this.tiles.delete(key);
        this.tiles.set(key, tile);
        visible.push({ tile, rect });
      }
    }

    // Panning can bring a shadow caster into the raster while its shadow is
    // already in a cached tile. Invalidate the effect if its source was clipped differently.
    const { fullRasterRegions, animated } = composition;
    if (fullRasterRegions.length) {
      const coverage = unionBounds(visible.map(({ tile }) => tile.world))!;
      const previous = this.coverage;
      if (previous && !sameBounds(previous, coverage)) {
        for (const region of fullRasterRegions) {
          if (sameBounds(intersectBounds(previous, region), intersectBounds(coverage, region))) continue;
          if (!raster) return false;
          this.invalidate(region);
        }
      }
      this.coverage = coverage;
    }

    const budget = Math.min(limit, Math.ceil(count * 1.5));
    for (const [key, tile] of this.tiles) {
      if (this.tiles.size <= budget) break;
      this.tiles.delete(key);
      tile.textures.forEach(this.surface.release);
    }

    const missing = visible.filter(({ tile }) => tile.dirty);
    if (missing.length && raster) {
      // One traversal for a cold frame or a newly exposed strip. Neighbouring tiles
      // share the same raster, including the antialiased pixels across their boundary.
      for (let plane = 0; plane < this.planes; plane++) {
        const updates = plane === animated ? missing : missing.filter(({ tile }) => tile.dirty === 'all');
        if (!updates.length) continue;
        // Konva can isolate a shadow caster outside the tile, and a backdrop shader
        // can sample beyond its path. Keep their sources, but upload only dirty tiles.
        const needsViewport = fullRasterRegions.some((bounds) => updates.some(({ tile }) => intersectBounds(tile.world, bounds)));
        const box = unionBounds((needsViewport ? visible : updates).map(({ rect }) => rect));
        if (!box) continue;
        const image = raster({ x: box.x - gutter, y: box.y - gutter,
          width: Math.round(box.width) + 2 * gutter, height: Math.round(box.height) + 2 * gutter }, plane);
        for (const { tile, rect } of updates) {
          const texture = tile.textures[plane] ??= this.surface.allocate(edge);
          this.surface.upload(texture, image, Math.round(rect.x - box.x), Math.round(rect.y - box.y), edge);
        }
      }
      for (const { tile } of missing) tile.dirty = undefined;
    }
    this.surface.begin(width, height);
    for (const { tile, rect } of visible) {
      for (const texture of tile.textures) this.surface.present(texture, rect, gutter / edge);
    }
    return true;
  }
}
