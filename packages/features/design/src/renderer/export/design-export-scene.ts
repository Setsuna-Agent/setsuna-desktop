import { designLayerShaderPaths, type DesignDocument, type DesignNode } from '../../contracts/index.js';
import { designFrameMask } from '../../contracts/design-references.js';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import type { CaptureDesignWebImages, DesignWebImages, DesignWebLayer } from '../canvas/use-design-web-previews.js';
import { intersectBounds, readDesignRect, transformedLocalBounds, unionBounds, type Bounds } from '../design-geometry.js';
import { designLayerImagePaths, type LoadDesignImage } from '../design-images.js';
import { designLayerBoxInFrame, type DesignLayerBox, type DesignScene } from '../design-layout.js';
import { designFills, designStrokeBounds, designStrokeOutset, visibleDesignStrokes } from '../design-paint.js';
import type { DesignFontRequest } from '../text/design-font-loader.js';
import { collectDesignFontRequests } from '../text/design-text-font-requests.js';
import { designArrowInkBounds } from '../vectors/design-vector.js';

export type DesignExportSelection = Readonly<{
  document: DesignDocument; scene: DesignScene; ids: readonly string[]; paintedLayerIds?: ReadonlySet<string>;
  networkAccess?: boolean; webImages?: DesignWebImages;
}>;

export function designPreviewRegion(document: DesignDocument, scene: DesignScene, ids: readonly string[], value: unknown, layout: unknown) {
  if (layout === 'grid') {
    if (value !== undefined || ids.length < 2 || ids.length > 32 ||
      ids.some((id) => !scene[id]?.visible || scene[id].parentId !== null || document.nodes[id].kind !== 'frame')) {
      throw new Error('Grid preview requires 2 to 32 distinct visible top-level frames and no rect.');
    }
    return { grid: true, coordinateSpace: 'grid' };
  }
  if (layout !== undefined && layout !== 'canvas') throw new Error('Choose canvas or grid preview layout.');
  const rect = designPreviewRect(document, scene, ids, value);
  return { rect, coordinateSpace: rect && 'board' };
}

function designPreviewRect(document: DesignDocument, scene: DesignScene, ids: readonly string[], value: unknown) {
  if (value === undefined) return;
  const board = scene[ids[0]];
  if (ids.length !== 1 || !board?.visible || board.parentId !== null || document.nodes[ids[0]].kind !== 'frame') {
    throw new Error('Choose one visible top-level frame for a rectangular preview.');
  }
  const crop = intersectBounds(readDesignRect(value), { x: 0, y: 0, width: board.width, height: board.height });
  if (!crop) throw new Error('The preview rectangle falls outside the board.');
  return crop;
}

export function prepareDesignExportSelection(output: DesignExportSelection, t: RendererTranslate, rect?: Bounds): DesignExportSelection {
  const selection = rect ? { ...output, paintedLayerIds: designArtboardPaintLayerIds(output, rect) } : output;
  // Successfully evaluated scripts are already frames in the export projection.
  if (designExportScriptIds(selection).length) throw new Error(t('feature.design.scriptFailed'));
  return selection;
}

function visitDesignExportLayers({ document, scene, ids, paintedLayerIds }: DesignExportSelection, apply: (node: DesignNode, id: string) => void) {
  function visit(id: string) {
    if (!scene[id]?.visible) return;
    const node = document.nodes[id];
    if (!paintedLayerIds || paintedLayerIds.has(id)) apply(node, id);
    if (node.kind === 'frame') node.childIds.forEach(visit);
  }
  ids.forEach(visit);
}

function designExportAssetPaths(selection: DesignExportSelection, pathsFor: (node: DesignNode, visibleOnly: boolean) => readonly string[]) {
  const paths = new Set<string>();
  visitDesignExportLayers(selection, (node) => pathsFor(node, true).forEach((path) => paths.add(path)));
  return [...paths];
}

export const designExportImagePaths = (selection: DesignExportSelection) => designExportAssetPaths(selection, designLayerImagePaths);
export const designExportShaderPaths = (selection: DesignExportSelection) => designExportAssetPaths(selection, designLayerShaderPaths);

export function designExportScriptIds(selection: DesignExportSelection) {
  const ids: string[] = [];
  visitDesignExportLayers(selection, (node, id) => { if (node.kind === 'script' && node.scriptPath) ids.push(id); });
  return ids;
}

export function designExportWebLayers(selection: DesignExportSelection): readonly DesignWebLayer[] {
  const layers: DesignWebLayer[] = [];
  visitDesignExportPaint(selection, (node, box, id, clip) => {
    if (node.kind === 'web' && node.url && (!selection.paintedLayerIds || selection.paintedLayerIds.has(id)) && (!clip || intersectBounds(clip, box.paintBounds))) {
      layers.push({ id, node: { ...node, url: node.url }, box });
    }
  });
  return layers;
}

export async function loadExportWebImages(selection: DesignExportSelection, capture: CaptureDesignWebImages, signal: AbortSignal, t: RendererTranslate) {
  const layers = designExportWebLayers(selection);
  if (!layers.length) return;
  const images = await capture(layers, signal, selection.networkAccess);
  if (!images || layers.some(({ id }) => !images.has(id))) throw new Error(t('feature.design.webLoadFailed'));
  return images;
}

export async function loadExportImages(selection: DesignExportSelection, loadImage: LoadDesignImage) {
  return new Map(await Promise.all(designExportImagePaths(selection).map(async (path) => [path, await loadImage(path, { fresh: true })] as const)));
}

export function designExportFontRequests({ document, scene, ids }: Pick<DesignExportSelection, 'document' | 'ids'> & { scene?: DesignScene }) {
  const requests = new Map<string, DesignFontRequest>();
  function visit(id: string) {
    const node = document.nodes[id];
    if (scene ? !scene[id]?.visible : node.hidden) return;
    if (node.kind === 'text') collectDesignFontRequests(node, requests);
    if (node.kind === 'frame') node.childIds.filter((child) => child !== node.maskId).forEach(visit);
  }
  ids.forEach(visit);
  return [...requests.values()];
}

export function designArtboardPaintLayerIds(selection: DesignExportSelection, rect?: Bounds): ReadonlySet<string> {
  const painted = new Set<string>();
  visitDesignExportPaint(selection, (node, box, id, clip) => {
    if (clip && intersectBounds(clip, paintedBounds(node, box))) painted.add(id);
  }, (box) => rect ?? { x: 0, y: 0, width: box.width, height: box.height });
  return painted;
}

function visitDesignExportPaint({ document, scene, ids }: DesignExportSelection,
  apply: (node: DesignNode, box: DesignLayerBox, id: string, clip?: Bounds) => void,
  artboardClip?: (board: DesignLayerBox) => Bounds,
) {
  function visit(id: string, clip?: Bounds | null, artboard?: DesignLayerBox) {
    const node = document.nodes[id];
    if (!scene[id].visible || clip === null || (artboard && node.opacity === 0)) return;
    const box = artboard ? designLayerBoxInFrame(node, scene[id], artboard) : scene[id];
    apply(node, box, id, clip);
    if (node.kind === 'frame') {
      let childClip = node.clip === false ? clip : clip ? intersectBounds(clip, box.paintBounds) : box.paintBounds;
      // An object sampler reads the frame's own raster, including pixels outside the published crop.
      if (artboard && clip && samplesOwnContent(node) && intersectBounds(clip, paintedBounds(node, box))) {
        childClip = node.clip === false && childClip ? unionBounds([childClip, box.paintBounds]) : box.paintBounds;
      }
      const mask = designFrameMask(document, node);
      const maskBounds = mask && (artboard ? designLayerBoxInFrame(mask.node, scene[mask.id], artboard) : scene[mask.id]).paintBounds;
      const maskedClip = maskBounds && childClip !== null
        ? childClip ? intersectBounds(childClip, maskBounds) : maskBounds : childClip;
      node.childIds.forEach((child) => { if (child !== mask?.id) visit(child, maskedClip, artboard); });
    }
  }
  for (const id of ids) {
    const board = artboardClip ? scene[id] : undefined;
    visit(id, board && artboardClip?.(board), board);
  }
}

function samplesOwnContent(node: DesignNode): boolean {
  return designFills(node).some(({ hidden, opacity, shader }) => !hidden && opacity !== 0
    && Object.values(shader?.uniforms ?? {}).some((value) => typeof value === 'object' && 'kind' in value && value.kind === 'object'));
}

export function designExportBounds(selection: DesignExportSelection): Bounds | undefined {
  const bounds: Bounds[] = [];
  visitDesignExportPaint(selection, (node, box, _id, clip) => {
    const ink = paintedBounds(node, box);
    const visible = clip ? intersectBounds(clip, ink) : ink;
    if (visible) bounds.push(visible);
  });
  return unionBounds(bounds);
}

// The bitmap renderer positions children relative to the root. Move only the rendered roots,
// retaining each board's painted extent (including strokes and shadows) at a common scale.
export function designPreviewGrid(selection: DesignExportSelection) {
  const columns = Math.ceil(Math.sqrt(selection.ids.length));
  const scene = { ...selection.scene };
  let x = 0, y = 0, width = 0, height = 0;
  const tiles = selection.ids.map((id, index) => {
    const ink = designExportBounds({ ...selection, ids: [id] });
    if (!ink) throw new Error('A board is not ready to render.');
    if (index % columns === 0) { x = 0; y = height; }
    const box = scene[id];
    scene[id] = { ...box, absoluteX: box.absoluteX + x - ink.x, absoluteY: box.absoluteY + y - ink.y };
    const bounds = { x, y, width: ink.width, height: ink.height };
    x += ink.width;
    width = Math.max(width, x);
    height = Math.max(height, y + ink.height);
    return { id, bounds };
  });
  return { scene, tiles, bounds: { x: 0, y: 0, width, height } };
}

export function paintedBounds(node: DesignNode, box: DesignLayerBox): Bounds {
  const shadow = node.shadow?.hidden || node.shadow?.opacity === 0 ? undefined : node.shadow;
  const arrowInk = node.kind === 'vector' ? designArrowInkBounds(node, box.width, box.height) : undefined;
  const outside = arrowInk ? 0 : visibleDesignStrokes(node).reduce((outset, stroke) => {
    const alignment = node.kind === 'text' || node.kind === 'vector' ? 'center' : stroke.alignment;
    return Math.max(outset, designStrokeOutset(stroke.width, alignment));
  }, 0);
  if (!arrowInk && !outside && !shadow) return box.paintBounds;
  const local = arrowInk ?? designStrokeBounds({ x: 0, y: 0, width: box.width, height: box.height }, outside, 'outside');
  const outline = transformedLocalBounds(local, box);
  if (!shadow) return outline;
  const blurred = designStrokeBounds({ ...local, x: local.x + shadow.x, y: local.y + shadow.y }, shadow.blur * 2, 'outside');
  return unionBounds([outline, transformedLocalBounds(blurred, box)]) ?? outline;
}
