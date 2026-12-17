import type Konva from 'konva';
import { createContext, useCallback, useContext, useLayoutEffect, useRef } from 'react';
import { containsBounds, type Bounds } from '../design-geometry.js';
import { DesignFontsContext } from '../text/use-design-fonts.js';
import type { CanvasViewport } from '../use-design-canvas-gestures.js';
import type { ArtworkInput } from './rendering/design-artwork.js';
import { createDesignCompositor } from './rendering/design-compositor.js';
import { designCanvasCullingPadding } from './use-design-canvas-render-range.js';

const rasterOverdraw = 64;
const maxRasterPixels = 4_000_000;
const rasterIdleMs = 120;
const vectorPaintBudgetMs = 6;
const maxZoomReuse = 1.2;

export const DesignRasterInvalidationContext = createContext<((id: string) => void) | undefined>(undefined);

type Raster = Readonly<{ image: HTMLCanvasElement; bounds: Bounds; view: CanvasViewport; pixelRatio: number; content: object }>;

function captureBounds(screen: Bounds, view: CanvasViewport, mounted: Bounds): Bounds {
  const { width, height } = screen;
  const left = view.x + mounted.x * view.scale + designCanvasCullingPadding;
  const top = view.y + mounted.y * view.scale + designCanvasCullingPadding;
  const right = left + mounted.width * view.scale - 2 * designCanvasCullingPadding;
  const bottom = top + mounted.height * view.scale - 2 * designCanvasCullingPadding;
  const x = Math.min(0, Math.max(-rasterOverdraw, Math.ceil(left)));
  const y = Math.min(0, Math.max(-rasterOverdraw, Math.ceil(top)));
  return { x, y, width: Math.max(width, Math.min(width + rasterOverdraw, Math.floor(right))) - x,
    height: Math.max(height, Math.min(height + rasterOverdraw, Math.floor(bottom))) - y };
}

function reproject(raster: Raster, view: CanvasViewport): Bounds | undefined {
  const ratio = view.scale / raster.view.scale;
  if (ratio < 1 / maxZoomReuse || ratio > maxZoomReuse) return;
  const { x, y, width, height } = raster.bounds;
  return { x: view.x + (x - raster.view.x) * ratio, y: view.y + (y - raster.view.y) * ratio,
    width: width * ratio, height: height * ratio };
}

type RendererOptions = ArtworkInput & Readonly<{ allowSnapshot: boolean; mounted: Bounds; panning: boolean }>;

function installArtworkRenderer(artwork: Konva.Group, target: HTMLCanvasElement, read: () => RendererOptions) {
  const compositor = createDesignCompositor(target, artwork, syncCamera);
  const drawHit = artwork.drawHit;
  const drawScene = artwork.drawScene;
  let raster: Raster | undefined;
  let wheelIdle: ReturnType<typeof setTimeout> | undefined;
  let previousView: CanvasViewport | undefined;
  let vectorPaintMs = 0;

  function release() {
    if (!raster) return;
    raster.image.width = 0;
    raster.image.height = 0;
    raster = undefined;
  }

  // Moving a Konva group clears every descendant transform. A cached GPU frame
  // only needs the camera uniform. Sync the live tree for rasterization and picking.
  function syncCamera() {
    const view: CanvasViewport = artwork.getAttr('designViewport');
    if (view.x !== artwork.x() || view.y !== artwork.y() || view.scale !== artwork.scaleX()) {
      artwork.setAttrs({ x: view.x, y: view.y, scaleX: view.scale, scaleY: view.scale });
    }
  }

  artwork.drawHit = function (canvas, top) {
    syncCamera();
    return drawHit.call(this, canvas, top);
  };

  artwork.drawScene = function (canvas, top) {
    const layer = this.getLayer();
    // Offscreen renders and exports always traverse the original artwork.
    if (!canvas || !layer || top || canvas !== layer.getCanvas()) {
      syncCamera();
      return drawScene.call(this, canvas, top);
    }
    const stage = this.getStage();
    const options = read();
    if (!stage || !this.isVisible()) return drawScene.call(this, canvas, top);
    const view: CanvasViewport = this.getAttr('designViewport');
    const screen = { x: 0, y: 0, width: stage.width(), height: stage.height() };
    const moving = previousView && (view.x !== previousView.x || view.y !== previousView.y || view.scale !== previousView.scale);
    previousView = view;
    const pixelRatio = canvas.getPixelRatio();
    const navigating = options.panning || wheelIdle !== undefined;
    if (compositor.draw({ ...view, width: canvas.width, height: canvas.height, pixelRatio }, options, navigating)) {
      release();
      return this;
    }

    syncCamera();
    // Keep the bounded navigation snapshot on systems without WebGL 2.
    if (!options.allowSnapshot || !navigating || !moving || (!raster && vectorPaintMs < vectorPaintBudgetMs) || !screen.width || !screen.height) {
      release();
      const start = performance.now();
      const result = drawScene.call(this, canvas, top);
      vectorPaintMs = performance.now() - start;
      return result;
    }

    let destination = raster?.pixelRatio === pixelRatio && raster.content === options.content ? reproject(raster, view) : undefined;
    if (!raster || !destination || !containsBounds(destination, screen)) {
      release();
      const bounds = captureBounds(screen, view, options.mounted);
      const ratio = Math.min(pixelRatio, Math.sqrt(maxRasterPixels / (bounds.width * bounds.height)));
      raster = { image: this.toCanvas({ ...bounds, pixelRatio: ratio }), bounds, view, pixelRatio, content: options.content };
      destination = bounds;
    }
    canvas.getContext()._context.drawImage(raster.image, destination.x, destination.y, destination.width, destination.height);
    return this;
  };

  return {
    noteWheel() {
      // Even a wheel event clamped at the zoom limit must schedule the final exact draw.
      clearTimeout(wheelIdle);
      wheelIdle = setTimeout(() => {
        wheelIdle = undefined;
        artwork.getLayer()?.batchDraw();
      }, rasterIdleMs);
    },
    invalidate(id: string) {
      release();
      compositor.invalidate(id);
      artwork.getLayer()?.batchDraw();
    },
    redraw() { artwork.getLayer()?.batchDraw(); },
    dispose() {
      clearTimeout(wheelIdle);
      release();
      compositor.dispose();
      artwork.drawScene = drawScene;
      artwork.drawHit = drawHit;
    },
  };
}

export function useDesignCanvasRenderer(options: Omit<RendererOptions, 'fonts'>) {
  const gpu = useRef<HTMLCanvasElement>(null);
  const fonts = useContext(DesignFontsContext)?.revision ?? 0;
  const current = useRef({ ...options, fonts });
  const registration = useRef<ReturnType<typeof installArtworkRenderer>>();
  useLayoutEffect(() => {
    const previous = current.current;
    current.current = { ...options, fonts };
    if (previous.content !== options.content || previous.fonts !== fonts || (previous.panning && !options.panning)) {
      registration.current?.redraw();
    }
  }, [options, fonts]);
  const bindArtwork = useCallback((group: Konva.Group | null) => {
    registration.current?.dispose();
    registration.current = group && gpu.current ? installArtworkRenderer(group, gpu.current, () => current.current) : undefined;
  }, []);
  const noteWheel = useCallback(() => { registration.current?.noteWheel(); }, []);
  const invalidateRaster = useCallback((id: string) => { registration.current?.invalidate(id); }, []);
  return { gpu, bindArtwork, noteWheel, invalidateRaster };
}

export function useInvalidateRasterOnChange(id: string, pixels: object | undefined) {
  const invalidate = useContext(DesignRasterInvalidationContext);
  // Image decodes can replace pixels without changing the canvas document props.
  useLayoutEffect(() => { invalidate?.(id); }, [id, invalidate, pixels]);
}
