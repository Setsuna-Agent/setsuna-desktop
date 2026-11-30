import { designDocumentCodec, designDocumentVersion, maxDesignTreeDepth, maxExpandedDesignLayers,
  type DesignDocument, type DesignInteraction, type DesignNode } from '../../contracts/document.js';
import type { DesignSvgGeometry } from '../../contracts/vector-geometry.js';
import { sketchLayerPaint } from './sketch-paint.js';
import { sketchCorners, sketchShape } from './sketch-shape.js';
import { sketchText } from './sketch-text.js';
import { sketchColor, sketchFrame, sketchNumber, sketchObject, sketchObjects, type ReadSketchImage, type SketchObject } from './sketch-values.js';

type Scale = Readonly<{ x: number; y: number }>;
type OverrideScope = Readonly<{ values: ReadonlyMap<string, unknown>; prefix: string }>;
type LayerContext = Readonly<{ scale: Scale; overrides: readonly OverrideScope[] }>;
const vectorClasses = new Set(['rectangle', 'oval', 'shapePath', 'polygon', 'triangle', 'star']);
const clipShapes = new Set(['rectangle', 'ellipse', 'vector']);
const containerClasses = new Set(['artboard', 'group', 'shapeGroup', 'symbolMaster', 'symbolInstance', 'frame']);
const tooManyLayers = 'The Sketch file has too many layers or is nested too deeply.';

export async function importSketchDocument(source: unknown, pages: readonly unknown[], documentId: string,
  readImage: ReadSketchImage, signal: AbortSignal): Promise<DesignDocument> {
  const document = sketchObject(source);
  if (document?._class !== 'document' || !pages.length || pages.some((page) => sketchObject(page)?._class !== 'page')) {
    throw new Error('Invalid Sketch document or pages.');
  }
  const pageLayers = pages.map((page) => sketchObjects(sketchObject(page)?.layers));
  const masters = symbolMasters(document, pageLayers);
  const shared = sharedSketchStyles(document);
  const activeMasters = new Set<SketchObject>();
  const compoundShapes = new WeakMap<SketchObject, DesignSvgGeometry | null>();
  const nodes: Record<string, DesignNode> = {};
  const rootIds: string[] = [];
  const boardIds = new Map<string, string>();
  const connections = new Map<string, string>();
  let prototypeStartId: string | undefined;
  let layerCount = 0;

  async function addLayer(layer: SketchObject, depth: number, context: LayerContext): Promise<string | undefined> {
    signal.throwIfAborted();
    if (depth > maxDesignTreeDepth || ++layerCount > maxExpandedDesignLayers) throw new Error(tooManyLayers);
    const id = `layer-${layerCount}`;
    const kind = layer._class;
    const target = sketchObject(layer.flow)?.destinationArtboardID;
    if (typeof target === 'string') connections.set(id, target);
    const getOverride = (property: string) => sketchOverride(context.overrides, layer.do_objectID, property);
    const symbolId = getOverride('symbolID') ?? layer.symbolID;
    const master = kind === 'symbolInstance' && typeof symbolId === 'string' ? masters.get(symbolId) : undefined;
    const sourceLayer = master ?? layer;
    const geometry = sketchFrame(layer.frame, context.scale);
    const style = sketchObject(sourceLayer.style) ?? shared.get(sourceLayer.sharedStyleID);
    const common = { ...geometry, name: typeof layer.name === 'string' ? layer.name : undefined,
      rotation: -sketchNumber(layer.rotation), flipX: layer.isFlippedHorizontal === true || undefined, flipY: layer.isFlippedVertical === true || undefined,
      hidden: layer.isVisible === false || getOverride('isVisible') === false || undefined, locked: layer.isLocked === true || undefined };

    if (kind === 'text') {
      const paint = await sketchLayerPaint(style, readImage);
      const content = sketchText(layer, style, getOverride('stringValue'));
      nodes[id] = { ...common, ...paint, ...content, kind: 'text', fontSize: content.fontSize * context.scale.y,
        fills: paint.fills.some((fill) => !fill.hidden) ? paint.fills : content.fills,
        runs: content.runs?.map((run) => ({ ...run, fontSize: run.fontSize === undefined ? undefined : run.fontSize * context.scale.y })) };
    } else if (kind === 'bitmap') {
      const paint = await sketchLayerPaint(style, readImage);
      const assetPath = await readImage(getOverride('image') ?? layer.image);
      nodes[id] = assetPath ? { ...common, ...paint, kind: 'image', assetPath, fit: 'cover' }
        : { ...common, ...paint, kind: 'rectangle', cornerRadius: 0 };
    } else if (typeof kind === 'string' && vectorClasses.has(kind)) {
      const paint = await sketchLayerPaint(style, readImage);
      nodes[id] = { ...common, ...paint, ...sketchShape(layer) };
    } else if (Array.isArray(sourceLayer.layers) || (typeof kind === 'string' && containerClasses.has(kind))) {
      const layers = sketchObjects(sourceLayer.layers);
      const paint = await sketchLayerPaint(style, readImage);
      if (kind === 'shapeGroup') {
        const shape = layers.length === 1 ? layers[0] : undefined;
        if (shape && typeof shape._class === 'string' && vectorClasses.has(shape._class) && simpleShapeGroup(shape, layer)) {
          nodes[id] = { ...common, ...paint, ...sketchShape(shape) };
          return id;
        }
        let geometry = compoundShapes.get(layer);
        if (geometry === undefined) {
          const { sketchCompoundShape } = await import('./sketch-compound-shape.js');
          geometry = sketchCompoundShape(layer);
          compoundShapes.set(layer, geometry);
        }
        nodes[id] = geometry ? { ...common, ...paint, kind: 'vector', geometry }
          : { ...common, kind: 'frame', group: true, clip: false, childIds: [] };
        return id;
      }
      const childIds: string[] = [];
      const firstLayer = layers[0];
      const keepsMask = firstLayer?.hasClippingMask === true && (firstLayer.clippingMaskMode ?? 0) === 0
        && !layers.slice(1).some((child) => child.shouldBreakMaskChain === true || child.hasClippingMask === true);
      let maskId: string | undefined;
      if (!master || !activeMasters.has(master)) {
        const childContext = { scale: master ? sketchInstanceScale(master, geometry) : context.scale,
          overrides: kind === 'symbolInstance' ? childOverrides(context.overrides, layer) : context.overrides };
        if (master) activeMasters.add(master);
        try {
          for (const child of layers) {
            const childId = await addLayer(child, depth + 1, childContext);
            if (!childId) continue;
            childIds.push(childId);
            if (keepsMask && child === firstLayer && clipShapes.has(nodes[childId].kind)) maskId = childId;
          }
        } finally {
          if (master) activeMasters.delete(master);
        }
      }
      const background = sourceLayer.hasBackgroundColor === true ? sketchColor(sourceLayer.backgroundColor) : undefined;
      const fills = background && !paint.fills.some((fill) => !fill.hidden) ? [{ color: background }] : paint.fills;
      nodes[id] = { ...common, ...paint, fills, kind: 'frame', childIds, maskId,
        cornerRadii: sketchCorners(sourceLayer), clip: sourceLayer.clipsContents === true || sourceLayer.clipsContent === true || sourceLayer._class === 'artboard',
        group: (kind === 'group' && !layer.groupBehavior) || kind === 'symbolInstance' || undefined };
    } else {
      return;
    }
    return id;
  }

  let rightEdge: number | undefined;
  for (const layers of pageLayers) {
    const ids = [];
    for (const layer of layers) {
      const id = await addLayer(layer, 0, { scale: { x: 1, y: 1 }, overrides: [] });
      if (!id) continue;
      ids.push(id);
      const node = nodes[id];
      if (node.kind === 'frame' && !node.group && typeof layer.do_objectID === 'string') {
        boardIds.set(layer.do_objectID, id);
        if (layer.isFlowHome === true) prototypeStartId ??= id;
      }
    }
    if (!ids.length) continue;
    // Sketch pages share the same coordinate origin. Keep their contents apart on the Setsuna canvas.
    const leftEdge = Math.min(...ids.map((id) => nodes[id].x));
    const offset = rightEdge === undefined ? 0 : rightEdge + 160 - leftEdge;
    for (const id of ids) nodes[id] = { ...nodes[id], x: nodes[id].x + offset };
    rightEdge = Math.max(...ids.map((id) => nodes[id].x + nodes[id].width));
    rootIds.push(...ids);
  }
  for (const [id, destination] of connections) {
    if (!nodes[id]) continue;
    const targetId = boardIds.get(destination);
    const interaction: DesignInteraction | undefined = destination === 'back' ? { kind: 'back' } : targetId ? { kind: 'navigate', targetId } : undefined;
    if (interaction) nodes[id] = { ...nodes[id], interaction };
  }
  return designDocumentCodec.parse({ schemaVersion: designDocumentVersion, documentId, prototypeStartId, rootIds, nodes });
}

function sketchInstanceScale(master: SketchObject, size: Readonly<{ width: number; height: number }>): Scale {
  const original = sketchFrame(master.frame, { x: 1, y: 1 });
  return { x: size.width / original.width, y: size.height / original.height };
}

function simpleShapeGroup(shape: SketchObject, group: SketchObject) {
  const child = sketchFrame(shape.frame, { x: 1, y: 1 });
  const parent = sketchFrame(group.frame, { x: 1, y: 1 });
  return !child.x && !child.y && child.width === parent.width && child.height === parent.height
    && !shape.rotation && !shape.isFlippedHorizontal && !shape.isFlippedVertical && shape.isVisible !== false;
}

function sharedSketchStyles(document: SketchObject) {
  const styles = new Map<unknown, SketchObject>();
  for (const source of [document.layerStyles, document.layerTextStyles]) {
    for (const entry of sketchObjects(sketchObject(source)?.objects)) {
      const value = sketchObject(entry.value);
      if (typeof entry.do_objectID === 'string' && value) styles.set(entry.do_objectID, value);
    }
  }
  return styles;
}

function symbolMasters(document: SketchObject, pageLayers: readonly SketchObject[][]) {
  const symbols = new Map<string, SketchObject>();
  let count = 0;
  function visit(layers: readonly SketchObject[], depth: number) {
    if (depth > maxDesignTreeDepth) throw new Error(tooManyLayers);
    for (const layer of layers) {
      if (++count > maxExpandedDesignLayers) throw new Error(tooManyLayers);
      if (layer._class === 'symbolMaster' && typeof layer.symbolID === 'string') symbols.set(layer.symbolID, layer);
      if (Array.isArray(layer.layers) && layer.layers.length) visit(sketchObjects(layer.layers), depth + 1);
    }
  }
  for (const layers of pageLayers) visit(layers, 0);
  visit(sketchObjects(sketchObject(document.layerSymbols)?.objects), 0);
  visit(sketchObjects(sketchObjects(document.foreignSymbols).map((symbol) => symbol.symbolMaster)), 0);
  return symbols;
}

function sketchOverride(scopes: readonly OverrideScope[], layerId: unknown, property: string) {
  if (typeof layerId !== 'string') return;
  for (const { values, prefix } of scopes) {
    const key = `${prefix}${layerId}_${property}`;
    if (values.has(key)) return values.get(key);
  }
}

function childOverrides(scopes: readonly OverrideScope[], layer: SketchObject): OverrideScope[] {
  // Only nested symbol instances introduce a path segment. Ordinary groups are transparent to overrides.
  const id = typeof layer.do_objectID === 'string' ? layer.do_objectID + '/' : '';
  const next = scopes.map(({ values, prefix }) => ({ values, prefix: prefix + id }));
  const overrides = sketchObjects(layer.overrideValues);
  if (overrides.length) next.push({ values: new Map(overrides.flatMap(({ overrideName, value }) =>
    typeof overrideName === 'string' ? [[overrideName, value] as const] : [])), prefix: '' });
  return next;
}
