import { SceneCanvas } from 'konva/lib/Canvas.js';
import { Group } from 'konva/lib/Group.js';
import type { Shape } from 'konva/lib/Shape.js';
import type { DesignImage, DesignNode, DesignPathGeometry } from '../../../contracts/index.js';
import { intersectBounds, unionBounds, type Bounds } from '../../design-geometry.js';
import type { DesignCanvasShaders } from '../../shaders/use-design-canvas-shaders.js';
import type { CanvasViewport } from '../../use-design-canvas-gestures.js';
import type { DesignWebImage } from '../use-design-web-previews.js';

export type DesignTileLayer = Readonly<{
  node: DesignNode;
  image?: DesignImage;
  title?: string;
  path?: DesignPathGeometry;
  liveWeb?: boolean;
  webImage?: DesignWebImage;
  mask?: { node: DesignNode; box?: Bounds };
}>;

type Entry = Readonly<{
  paint: DesignTileLayer;
  pose: readonly number[];
  bounds: Bounds;
}>;

function sameValue(a: unknown, b: unknown) {
  // Saving a document replaces its node objects, including all unchanged siblings.
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

function sameLayer(a: Entry, b: Entry) {
  const p = a.paint;
  const q = b.paint;
  return a.pose.every((v, i) => v === b.pose[i]) && p.title === q.title && p.liveWeb === q.liveWeb
    && p.webImage?.image === q.webImage?.image && p.webImage?.device === q.webImage?.device
    && p.path === q.path && sameValue(p.node, q.node) && sameValue(p.image, q.image) && sameValue(p.mask, q.mask);
}

function worldBounds(bounds: Bounds, view: CanvasViewport): Bounds {
  return { x: (bounds.x - view.x) / view.scale, y: (bounds.y - view.y) / view.scale,
    width: bounds.width / view.scale, height: bounds.height / view.scale };
}

export type ArtworkInput = Readonly<{
  content: object;
  fonts: number;
  shaders?: DesignCanvasShaders;
}>;

type Part = Readonly<{ node: Group | Shape; bounds: Bounds; animated: boolean }>;

// Source-over is associative. Keep the stacking order and cache only the runs
// before and after the animated interval. Never split a clip, mask or blend.
function paintPlanes(parts: Part[]) {
  const first = parts.findIndex((part) => part.animated);
  if (first < 0) return [];
  let end = parts.length;
  while (!parts[end - 1].animated) end--;
  return [parts.slice(0, first), parts.slice(first, end), parts.slice(end)].filter((plane) => plane.length);
}

/** Measure the mounted scene on changes, never in the camera-only draw loop. */
export function readArtwork(group: Group, view: CanvasViewport, input: ArtworkInput) {
  const layers = new Map<Group, Entry>();
  const byId = new Map<string, Bounds>();
  const roots: Part[] = [];
  const parts: Part[] = [];
  const fullRasterRegions: Bounds[] = [];
  const shaders = input.shaders;
  let split = Boolean(shaders?.timed.size && !shaders.backdrop.size);

  function measure(node: Group | Shape, timed = false): Part | undefined {
    if (split && node.globalCompositeOperation() !== 'source-over') split = false;
    if (!(node instanceof Group)) {
      // Includes actual glyph overhang, shadows and aligned strokes outside the layout box.
      const rect = node.getClientRect({ _forDrawing: true });
      const bounds = worldBounds({ x: rect.x - 2, y: rect.y - 2, width: rect.width + 4, height: rect.height + 4 }, view);
      if (node.hasShadow()) fullRasterRegions.push(bounds);
      const part = { node, bounds, animated: timed && Boolean(node.getAttr('designShader')) };
      if (split) parts.push(part);
      return part;
    }
    const paint: DesignTileLayer | undefined = node.getAttr('designPaint');
    const animatedFill = paint ? !!shaders?.timed.has(node.id()) : timed;
    const start = parts.length;
    let animated = false;
    const children: Bounds[] = [];
    for (const child of node.getChildren()) {
      const part = measure(child, animatedFill);
      if (!part) continue;
      animated ||= part.animated;
      children.push(part.bounds);
    }
    const bounds = unionBounds(children);
    if (!bounds) return;
    if (paint) {
      // A parent transform, mask or opacity change invalidates its whole subtree.
      const pose = [node.x(), node.y(), node.offsetX(), node.offsetY(), node.rotation(), node.scaleX(), node.scaleY()];
      layers.set(node, { paint, pose, bounds });
      if (node.id()) byId.set(node.id(), bounds);
      if (shaders?.backdrop.has(node.id())) fullRasterRegions.push(bounds);
    }
    const part = { node, bounds, animated };
    if (split && (!animated || node.clipFunc() || node.clipWidth() !== undefined || node.opacity() !== 1)) {
      parts.length = start;
      parts.push(part);
    }
    return part;
  }

  for (const node of group.getChildren()) {
    const part = measure(node);
    if (part) roots.push(part);
  }
  return { input, layers, roots, byId, fullRasterRegions, planes: split ? paintPlanes(parts) : [], scale: view.scale };
}

export type Artwork = ReturnType<typeof readArtwork>;

export function samePaintPlanes(a: Artwork, b: Artwork) {
  return a.planes.length === b.planes.length && a.planes.every((plane, index) => {
    const next = b.planes[index];
    return plane.length === next.length && plane.every((part, i) => part.node === next[i].node && part.animated === next[i].animated);
  });
}

export function invalidateChanges(previous: Artwork, next: Artwork, invalidate: (bounds: Bounds) => void) {
  const a = previous.input;
  const b = next.input;
  // Track actual paint order, including a floating drag preview. Inserting a new
  // root does not change the relative order of existing siblings.
  const order = new Map(next.roots.map(({ node }, index) => [node, index]));
  let last = -1;
  for (const root of previous.roots) {
    const index = order.get(root.node);
    if (index === undefined) continue;
    if (index < last) invalidate(root.bounds);
    else last = index;
  }
  for (const [group, layer] of previous.layers) {
    const current = next.layers.get(group);
    if (current && sameLayer(layer, current)
      && !(a.fonts !== b.fonts && layer.paint.node.kind === 'text')
      && !(a.shaders?.sources !== b.shaders?.sources && 'fills' in layer.paint.node && layer.paint.node.fills?.some((fill) => fill.shader))) continue;
    invalidate(layer.bounds);
    if (current) invalidate(current.bounds);
  }
  for (const [group, layer] of next.layers) if (!previous.layers.has(group)) invalidate(layer.bounds);
}

export class DesignRaster {
  private canvas?: SceneCanvas;

  paint(parts: readonly Part[], area: Bounds, view: CanvasViewport, pixelRatio: number) {
    if (!this.canvas || this.canvas.getPixelRatio() !== pixelRatio) {
      this.dispose();
      this.canvas = new SceneCanvas({ pixelRatio });
    }
    const canvas = this.canvas;
    // Konva truncates fractional bitmap sizes. Request enough logical pixels for the last row.
    canvas.setSizeIfChanged(Math.ceil(area.width / pixelRatio), Math.ceil(area.height / pixelRatio));
    const ctx = canvas.getContext()._context;
    ctx.resetTransform();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, -area.x, -area.y);
    const region = worldBounds({ x: area.x / pixelRatio, y: area.y / pixelRatio,
      width: area.width / pixelRatio, height: area.height / pixelRatio }, view);
    for (const root of parts) {
      if (intersectBounds(region, root.bounds)) root.node.drawScene(canvas);
    }
    canvas._trimIsolationCanvas();
    return canvas._canvas;
  }

  dispose() {
    this.canvas?._releaseIsolationCanvas();
    this.canvas?.setSize(0, 0);
    this.canvas = undefined;
  }
}
