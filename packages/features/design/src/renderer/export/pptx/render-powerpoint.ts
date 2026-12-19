import type paper from 'paper';
import { DOCUMENT_PREVIEW_MAX_BYTES } from '@setsuna-desktop/contracts';
import type { DesignPowerPointExport } from '../../../contracts/design-export.js';
import { maxDesignPackagePreviewEntries } from '../../../contracts/design-package.js';
import { designFrameMask } from '../../../contracts/design-references.js';
import type { DesignFrame, DesignNode } from '../../../contracts/document.js';
import { intersectBounds, type Bounds } from '../../design-geometry.js';
import { designLayerBoxInFrame, type DesignLayerBox } from '../../design-layout.js';
import { visibleDesignStrokes } from '../../design-paint.js';
import { artboardGeometry } from '../../publication/design-preview-geometry.js';
import type { DesignShaderSources } from '../../shaders/design-shader-renderer.js';
import { designStrokeLayers, visibleDesignFills, type DesignPaintImages } from '../../styles/design-gradients.js';
import { archiveImageBytes, createExportVectorScope } from '../design-archive.js';
import { designExportShaderPaths, paintedBounds, type DesignExportSelection } from '../design-export-scene.js';
import { createPowerPointPackage } from './pptx-package.js';
import { createSlideShapes } from './pptx-shapes.js';
import { slideSize, slideUnits } from './pptx-values.js';

export async function renderPowerPoint(selection: DesignExportSelection, name: string, images: DesignPaintImages,
  sources: DesignShaderSources | undefined, signal: AbortSignal): Promise<DesignPowerPointExport> {
  const { ids, scene } = selection;
  if (!ids.length) throw new Error('No visible artboards to export.');
  const size = slideSize(scene[ids[0]]);
  const deck = createPowerPointPackage(size, signal);
  const scope = await createExportVectorScope(signal);
  const files = new WeakMap<HTMLImageElement, string>();
  let lastYield = performance.now();
  async function yieldToPreview() {
    // Native shapes otherwise complete entirely in microtasks, starving the dialog's close event on large decks.
    if (performance.now() - lastYield > 32) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      lastYield = performance.now();
    }
    signal.throwIfAborted();
  }
  try {
    for (const id of ids) {
      signal.throwIfAborted();
      const board = scene[id];
      const page = { ...selection, ids: [id] };
      const baked = sources && designExportShaderPaths(page).length
        ? await bakeBoard(page, board, images, sources) : { selection: page, images };
      const shapes = createSlideShapes(scope, slideUnits(size, board), async (path) => {
        const image = baked.images.get(path);
        if (!image) throw new Error('Missing design image.');
        let file = files.get(image);
        if (!file) {
          const { data, extension } = await archiveImageBytes(image);
          file = deck.addImage(data, extension);
          files.set(image, file);
        }
        return { file, width: image.naturalWidth, height: image.naturalHeight };
      });
      const content = await renderSlide(baked.selection, scope, shapes, async (layer) => {
        const data = await rasterizeLayer(baked.selection, layer, baked.images, signal);
        return shapes.bitmap(layer.name, layer.bounds, deck.addImage(data, 'png'));
      }, yieldToPreview);
      deck.addSlide(selection.document.nodes[id].name ?? '', content, shapes.images);
    }
  } finally { scope.remove(); }
  const bytes = await deck.save();
  if (bytes.byteLength <= DOCUMENT_PREVIEW_MAX_BYTES) return { kind: 'pptx', name, bytes };
  // The Office viewer has a smaller byte budget than the export. Keep the original deck and preview its slide list.
  const entries = ids.slice(0, maxDesignPackagePreviewEntries).map((id, index) =>
    `${index + 1}. ${selection.document.nodes[id].name || id}`.slice(0, 256));
  return { kind: 'pptx', name, bytes, archive: { entries, remaining: ids.length - entries.length } };
}

type RasterLayer = { id: string; name: string; bounds: Bounds; node: DesignNode; beforeOutline?: DesignFrame };

function framePaintLayers(frame: DesignFrame) {
  const { stroke, outlines } = designStrokeLayers(frame, visibleDesignStrokes(frame));
  if (!outlines.length) return { base: frame };
  return {
    base: { ...frame, strokes: stroke ? [stroke] : [] },
    outline: { ...frame, strokes: outlines, fills: [], shadow: undefined },
  };
}

async function renderSlide({ document, ids: [boardId], scene, paintedLayerIds }: DesignExportSelection,
  scope: paper.PaperScope, shapes: ReturnType<typeof createSlideShapes>,
  rasterize: (layer: RasterLayer) => Promise<string>, yieldToPreview: () => Promise<void>,
) {
  const board = scene[boardId];
  const geometry = artboardGeometry(scope, board);

  async function paint(id: string, name: string, node: DesignNode, box: DesignLayerBox, opacity: number, clip: paper.PathItem,
    beforeOutline?: DesignFrame) {
    if (paintedLayerIds && !paintedLayerIds.has(id)) return '';
    const ink = paintedBounds(node, box);
    const visible = intersectBounds(ink, clip.bounds);
    if (!visible) return '';
    let native: string | undefined;
    if (id === boardId || geometry.contains(clip, ink, box)) {
      native = await shapes.native(node, name, box, opacity);
    } else if (!visibleDesignStrokes(node).length && (!node.shadow || node.shadow.hidden)
      && (node.kind === 'frame' || node.kind === 'rectangle' || node.kind === 'ellipse' || node.kind === 'image')) {
      const path = geometry.clippedLayer(node, scene[id], clip);
      if (!path) return '';
      native = await shapes.native(node, name, box, opacity, path);
    }
    if (native !== undefined) return native;
    // Snap the raster's edges outwards so fractional Yoga dimensions don't squeeze the last pixel.
    const x = Math.floor(visible.x), y = Math.floor(visible.y);
    const bounds = { x, y, width: Math.ceil(visible.x + visible.width) - x, height: Math.ceil(visible.y + visible.height) - y };
    return rasterize({ id, name, node, bounds, beforeOutline });
  }

  async function visit(id: string, clip: paper.PathItem, inheritedOpacity: number): Promise<string> {
    await yieldToPreview();
    const node = document.nodes[id];
    if (!scene[id]?.visible || node.opacity === 0) return '';
    const opacity = inheritedOpacity * (node.opacity ?? 1);
    const name = node.name || node.kind;
    const box = designLayerBoxInFrame(node, scene[id], board);
    if (node.kind !== 'frame' || !node.childIds.length) return paint(id, name, node, box, opacity, clip);
    const { base, outline } = framePaintLayers(node);
    const layers = [await paint(id, name, base, box, opacity, clip)];
    const mask = designFrameMask(document, node);
    let region = node.clip === false ? clip : geometry.intersect(geometry.mask(node, scene[id]), clip);
    if (mask) region = geometry.intersect(geometry.mask(mask.node, scene[mask.id]), region);
    if (region) for (const child of node.childIds) {
      if (child !== mask?.id) layers.push(await visit(child, region, opacity));
    }
    if (outline) layers.push(await paint(id, name, outline, box, opacity, clip, base));
    const content = layers.join('');
    return id !== boardId && layers.filter(Boolean).length > 1 ? shapes.group(name, box.paintBounds, content) : content;
  }
  return visit(boardId, geometry.crop, 1);
}

async function bakeBoard(page: DesignExportSelection, board: Bounds, images: DesignPaintImages, sources: DesignShaderSources) {
  const { bakeDesignShaderFills, boardLocalSelection } = await import('../export-design-png.js');
  // Capture shaders once with the board's actual backdrop and object samplers before splitting it into layers.
  const baked = await bakeDesignShaderFills(boardLocalSelection(page, page.ids[0]),
    { x: 0, y: 0, width: board.width, height: board.height }, images, sources);
  return { images: baked.images, selection: { ...page, document: baked.selection.document } };
}

async function rasterizeLayer(page: DesignExportSelection, { id, node, bounds, beforeOutline }: RasterLayer,
  images: DesignPaintImages, signal: AbortSignal) {
  const { boardLocalSelection, renderDesignExportPngBlob } = await import('../export-design-png.js');
  signal.throwIfAborted();
  const { document, scene } = page;
  const backdrop = [...visibleDesignFills(node), ...visibleDesignStrokes(node)].some((paint) => paint.blendMode && paint.blendMode !== 'normal');
  // Retain ancestor clips and opacity. Only a blend mode needs preceding siblings. A frame's children remain separate PPT objects.
  const nodes: Record<string, DesignNode> = backdrop ? { ...document.nodes } : Object.create(null);
  nodes[id] = backdrop && beforeOutline ? document.nodes[id] : node.kind === 'frame' ? { ...node, childIds: [], maskId: undefined } : node;
  let child = id;
  for (let parent = scene[id].parentId; parent; parent = scene[parent].parentId) {
    const frame = document.nodes[parent];
    if (frame.kind !== 'frame') throw new Error('Invalid design hierarchy.');
    const mask = designFrameMask(document, frame);
    const childIds = backdrop ? frame.childIds.slice(0, frame.childIds.indexOf(child) + 1) : [child];
    if (mask) {
      nodes[mask.id] = mask.node;
      if (!childIds.includes(mask.id)) childIds.push(mask.id);
    }
    nodes[parent] = backdrop ? { ...framePaintLayers(frame).base, childIds } : { ...frame, fills: [], strokes: [], shadow: undefined, childIds };
    child = parent;
  }
  // Normalizing a single layer should only copy its ancestor chain, even in a document with many boards.
  const boxes = backdrop ? scene : Object.fromEntries(Object.keys(nodes).map((key) => [key, scene[key]]));
  const isolated = boardLocalSelection({ ...page, scene: boxes, document: { ...document, nodes } }, page.ids[0]);
  // A blended outline sees the frame's children. Other blends see only the preceding layers.
  const before = backdrop ? { ...isolated, document: { ...document, nodes: {
    ...nodes, [id]: beforeOutline ?? { ...nodes[id], opacity: 0 },
  } } } : undefined;
  const { blob } = await renderDesignExportPngBlob(isolated, bounds, images, 2, signal, { before });
  return new Uint8Array(await blob.arrayBuffer());
}
