import type Konva from 'konva';
import { useCallback, useRef, type RefObject } from 'react';
import type { Point } from '../design-geometry.js';
import { layoutHandleName, layoutHandles, type LayoutHandle } from '../design-layout-adjustment.js';
import { designAnchors } from '../use-design-canvas-gestures.js';

export type DesignCanvasHit = Readonly<{
  id?: string;
  frameInterior?: boolean;
  anchor?: number;
  layout?: LayoutHandle;
  rotate?: boolean;
  image?: HTMLImageElement;
}>;

// The hit graph follows the live scene even while the GPU reuses an older zoom level.
function canvasHit(shape: Konva.Shape | null | undefined): DesignCanvasHit | null {
  if (!shape) return null;
  const anchor = designAnchors.findIndex((_, index) => shape.hasName(`design-anchor-${index}`));
  const image: unknown = shape.hasName('design-image-pixels') ? shape.getAttr('image') : undefined;
  return {
    id: shape.findAncestor('.design-hit-layer', true)?.id(),
    frameInterior: shape.hasName('design-frame-interior'),
    anchor: anchor < 0 ? undefined : anchor,
    layout: layoutHandles.find((handle) => shape.hasName(layoutHandleName(handle))),
    rotate: shape.hasName('design-rotate'),
    image: image instanceof HTMLImageElement ? image : undefined,
  };
}

export function deferDesignCanvasHits(layer: Konva.Layer) {
  const { batchDraw, drawHit, getIntersection } = layer;
  let dirty = true;

  layer.batchDraw = function () {
    dirty = true;
    return batchDraw.call(this);
  };
  layer.drawHit = function (canvas, top) {
    if (canvas || top) return drawHit.call(this, canvas, top);
    dirty = true;
    return this;
  };
  layer.getIntersection = function (point) {
    // Konva also looks up a shape to dispatch its own wheel and hover events.
    // The editor handles those on the canvas surface without needing a fresh hit graph.
    return dirty ? null : getIntersection.call(this, point);
  };

  return {
    refresh() {
      if (!dirty) return;
      drawHit.call(layer);
      dirty = false;
    },
    dispose() {
      layer.batchDraw = batchDraw;
      layer.drawHit = drawHit;
      layer.getIntersection = getIntersection;
    },
  };
}

export function useDesignCanvasHitTest(stage: RefObject<Konva.Stage>) {
  const hits = useRef<ReturnType<typeof deferDesignCanvasHits>>();
  const bind = useCallback((layer: Konva.Layer | null) => {
    hits.current?.dispose();
    hits.current = layer ? deferDesignCanvasHits(layer) : undefined;
  }, []);
  const hitTest = useCallback((point: Point) => {
    hits.current?.refresh();
    return canvasHit(stage.current?.getIntersection(point));
  }, [stage]);
  return { bind, hitTest };
}
