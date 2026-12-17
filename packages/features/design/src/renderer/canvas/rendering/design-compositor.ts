import type Konva from 'konva';
import { DesignRaster, invalidateChanges, readArtwork, samePaintPlanes, type Artwork, type ArtworkInput } from './design-artwork.js';
import { canSeparatePlanes, DesignTiles, type TileViewport } from './design-tiles.js';
import { createWebGLSurface, type WebGLSurface } from './webgl-surface.js';

export function createDesignCompositor(target: HTMLCanvasElement, group: Konva.Group, syncCamera: () => void) {
  const raster = new DesignRaster();
  let surface: WebGLSurface | undefined;
  let tiles: DesignTiles | undefined;
  let artwork: Artwork | undefined;
  let unavailable = false;
  let warmup: number | undefined;
  const decoded = new Set<string>();

  function reset() {
    if (warmup !== undefined) cancelIdleCallback(warmup);
    warmup = undefined;
    target.hidden = true;
    tiles?.clear();
    surface?.dispose();
    raster.dispose();
    surface = tiles = artwork = undefined;
    decoded.clear();
  }

  function lost(event: Event) {
    event.preventDefault();
    unavailable = true;
    reset();
    group.getLayer()?.batchDraw();
  }

  function restored() {
    unavailable = false;
    group.getLayer()?.batchDraw();
  }

  target.addEventListener('webglcontextlost', lost);
  target.addEventListener('webglcontextrestored', restored);

  function fallback(error: unknown) {
    const contextLost = surface?.isLost();
    unavailable = true;
    reset();
    if (!contextLost) console.warn('Design canvas switched to Canvas 2D.', error);
  }

  function initialize() {
    warmup = undefined;
    try {
      surface = createWebGLSurface(target);
      if (!surface) {
        unavailable = true;
        return;
      }
      tiles = new DesignTiles(surface);
      group.getLayer()?.batchDraw();
    } catch (error) {
      fallback(error);
    }
  }

  function draw(cache: DesignTiles, view: TileViewport, input: ArtworkInput, navigating: boolean) {
    const changed = artwork?.input.content !== input.content || artwork?.input.fonts !== input.fonts || decoded.size > 0;
    if (!artwork || changed) {
      syncCamera();
      const next = readArtwork(group, view, input);
      // A paint-order change may put a previously static part in a different plane.
      if (artwork && !samePaintPlanes(artwork, next)) cache.clear();
      else if (artwork) {
        for (const id of decoded) {
          const bounds = artwork.byId.get(id);
          if (bounds) cache.invalidate(bounds);
        }
        invalidateChanges(artwork, next, (box) => cache.invalidate(box));
      }
      artwork = next;
    }
    const current = artwork;
    const invalidate = (id: string, scope: 'all' | 'animated' = 'all') => {
      const bounds = current.byId.get(id);
      if (bounds) cache.invalidate(bounds, scope);
    };
    decoded.forEach((id) => invalidate(id));
    decoded.clear();

    const shaders = input.shaders;
    if (shaders) {
      shaders.timed.forEach((id) => invalidate(id, 'animated'));
      // Object capture excludes shader fills. Backdrop capture also samples earlier
      // shader output and may look anywhere in the layer, beyond a changed tile.
      if (changed) shaders.object.forEach((id) => invalidate(id));
      shaders.backdrop.forEach((id) => invalidate(id));
    }
    const split = canSeparatePlanes(view, current.planes.length);
    const animated = split ? current.planes.findIndex((parts) => parts.some((part) => part.animated)) : 0;
    return cache.draw(view, (area, plane) => {
      syncCamera();
      // Artboard labels and non-scaling strokes have screen-space bounds. Remeasure
      // when committing a new zoom level, not on every intermediate pinch frame.
      if (artwork?.scale !== view.scale) artwork = readArtwork(group, view, input);
      return raster.paint(split ? artwork.planes[plane] : artwork.roots, area, view, view.pixelRatio);
    }, navigating, { planes: split ? current.planes.length : 1, animated, fullRasterRegions: current.fullRasterRegions });
  }

  return {
    invalidate(id: string) { if (artwork) decoded.add(id); },
    draw(view: TileViewport, input: ArtworkInput, navigating: boolean) {
      if (unavailable || !view.width || !view.height) {
        target.hidden = true;
        return false;
      }
      // Let the first document paint finish before GPU startup or program linking.
      if (!tiles) {
        warmup ??= requestIdleCallback(initialize, { timeout: 300 });
        target.hidden = true;
        return false;
      }
      try {
        const presented = draw(tiles, view, input, navigating);
        target.hidden = !presented;
        if (!presented) {
          tiles.clear();
          raster.dispose();
        }
        return presented;
      } catch (error) {
        // A failed GPU allocation must not make the document uneditable.
        fallback(error);
        return false;
      }
    },
    dispose() {
      target.removeEventListener('webglcontextlost', lost);
      target.removeEventListener('webglcontextrestored', restored);
      reset();
      target.width = target.height = 0;
    },
  };
}
