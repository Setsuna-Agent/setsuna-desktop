import type * as Sketch from '@sketch-hq/sketch-file-format-ts/dist/cjs/types.js';
import type paper from 'paper';
import type { DesignFrame, DesignImage, DesignNode, DesignVector } from '../../../contracts/document.js';
import type { DesignPathAnchor } from '../../../contracts/vector-geometry.js';
import { designFrameMask } from '../../../contracts/design-references.js';
import { orientationInParent, toLocal, toWorld, type Bounds } from '../../design-geometry.js';
import { defaultImageCrop, designImageFit } from '../../design-image-fit.js';
import { designFills, layerCornerRadius } from '../../design-paint.js';
import { designShapeOutline } from '../../vectors/design-shape-outline.js';
import type { DesignExportSelection } from '../design-export-scene.js';
import { sketchColor, sketchId, sketchPoint, sketchStyle, sketchTextAppearance, type SketchImages } from './sketch-style.js';

type SketchLayer = Sketch.Group['layers'][number];
const ruler = { _class: 'rulerData', base: 0, guides: [] } satisfies Sketch.RulerData;
const rulers = { horizontalRulerData: ruler, verticalRulerData: ruler };
const freeform = { _class: 'MSImmutableFreeformGroupLayout' } as const;
const neutral = { x: 0, y: 0, width: 0, height: 0 };
const shapeFields = { pointRadiusBehaviour: 1, edited: false, isClosed: true } as const;
const rectangleAnchors = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
const handle = 0.2761423749;
const ellipseAnchors = [
  { x: 0.5, y: 0, incoming: { x: 0.5 - handle, y: 0 }, outgoing: { x: 0.5 + handle, y: 0 } },
  { x: 1, y: 0.5, incoming: { x: 1, y: 0.5 - handle }, outgoing: { x: 1, y: 0.5 + handle } },
  { x: 0.5, y: 1, incoming: { x: 0.5 + handle, y: 1 }, outgoing: { x: 0.5 - handle, y: 1 } },
  { x: 0, y: 0.5, incoming: { x: 0, y: 0.5 + handle }, outgoing: { x: 0, y: 0.5 - handle } },
];

function sketchLayerBase(name: string, bounds: Bounds, id = sketchId()) {
  return { name, do_objectID: id, booleanOperation: -1 as const,
    frame: { _class: 'rect', ...bounds, constrainProportions: false } satisfies Sketch.Rect,
    exportOptions: { _class: 'exportOptions', exportFormats: [], includedLayerIds: [], layerOptions: 0, shouldTrim: false } satisfies Sketch.ExportOptions,
    isFixedToViewport: false, isFlippedHorizontal: false, isFlippedVertical: false, isLocked: false, isTemplate: false,
    isVisible: true, layerListExpandedType: 0 as const, nameIsFixed: true, resizingConstraint: 63, resizingType: 0 as const,
    rotation: 0, shouldBreakMaskChain: false };
}

type LayerBase = ReturnType<typeof sketchLayerBase> & Pick<Sketch.Group, 'flow' | 'hasClippingMask' | 'clippingMaskMode'>;

function group(base: LayerBase, layers: SketchLayer[], style?: Sketch.Style): Sketch.Group {
  return { ...base, _class: 'group', hasClickThrough: true, groupLayout: freeform, layers, style };
}

function curvePoint(anchor: DesignPathAnchor, cornerRadius = 0): Sketch.CurvePoint {
  const { incoming, outgoing } = anchor;
  return { _class: 'curvePoint', point: sketchPoint(anchor), cornerRadius, cornerStyle: 0, curveFrom: sketchPoint(outgoing ?? anchor),
    curveTo: sketchPoint(incoming ?? anchor), hasCurveFrom: Boolean(outgoing), hasCurveTo: Boolean(incoming), curveMode: incoming || outgoing ? 4 : 1 };
}

function rectangle(base: LayerBase, node: DesignNode, style: Sketch.Style): Sketch.Rectangle {
  const radius = layerCornerRadius(node, base.frame.width, base.frame.height);
  return { ...base, ...shapeFields, _class: 'rectangle', style,
    points: rectangleAnchors.map((anchor, index) => curvePoint(anchor, typeof radius === 'number' ? radius : radius[index])),
    fixedRadius: typeof radius === 'number' ? radius : 0, hasConvertedToNewRoundCorners: true, needsConvertionToNewRoundCorners: false };
}

function clippingRectangle(base: LayerBase, node: DesignNode, bounds: Bounds, images: SketchImages) {
  return rectangle({ ...sketchLayerBase(base.name, bounds), hasClippingMask: true, clippingMaskMode: 0 }, node,
    sketchStyle({ ...node, opacity: undefined, shadow: undefined }, bounds, images, { fills: [], strokes: [] }));
}

function imageLayer(base: LayerBase, node: DesignImage, images: SketchImages): SketchLayer {
  const fill = { color: '#000000', image: { assetPath: node.assetPath, fit: node.fit ?? 'cover' } } as const;
  const source = images.get(node.assetPath)!;
  const { width, height } = base.frame;
  const crop = node.crop && (node.crop.x !== defaultImageCrop.x || node.crop.y !== defaultImageCrop.y)
    && designImageFit(node, width, height, source.width, source.height).crop;
  if (!crop) return rectangle(base, node, sketchStyle(node, base.frame, images, { fills: [fill] }));

  // A Sketch fill centers its crop. A mask and an offset full-size image keep the author's crop editable.
  const scale = width / crop.width;
  const local = { x: 0, y: 0, width, height };
  const pixels = { x: -crop.x * scale, y: -crop.y * scale, width: source.width * scale, height: source.height * scale };
  const unstyled = { ...node, opacity: undefined, shadow: undefined };
  const cropped = [clippingRectangle(base, node, local, images), rectangle(sketchLayerBase(base.name, pixels), node,
    sketchStyle(unstyled, pixels, images, { fills: [fill], strokes: [] }))];
  const layers = node.strokes?.length ? [group(sketchLayerBase(base.name, local), cropped),
    rectangle(sketchLayerBase(base.name, local), node, sketchStyle(unstyled, local, images, { fills: [] }))] : cropped;
  return group(base, layers, sketchStyle(node, local, images, { fills: [], strokes: [] }));
}

function vectorLayer(scope: paper.PaperScope, base: LayerBase, node: DesignVector, images: SketchImages): Sketch.ShapePath | Sketch.ShapeGroup {
  const { width, height } = base.frame;
  if (node.geometry.kind === 'path' && !node.geometry.endMarker) {
    return { ...base, ...shapeFields, _class: 'shapePath', edited: true, isClosed: node.geometry.closed,
      points: node.geometry.anchors.map((anchor) => curvePoint(anchor)), style: sketchStyle(node, base.frame, images) };
  }
  const outlines = designShapeOutline(node, width, height);
  const paths = outlines.flatMap((outline) => {
    const path = scope.PathItem.create(outline.data);
    if (outline.transform) path.transform(new scope.Matrix([...outline.transform]));
    const items = path instanceof scope.CompoundPath ? path.children as paper.Path[] : [path as paper.Path];
    return items.map((item) => {
      const normalize = (point: paper.Point) => ({ x: point.x / width, y: point.y / height });
      const points = item.segments.map(({ point, handleIn, handleOut }) => curvePoint({ ...normalize(point),
        incoming: handleIn.isZero() ? undefined : normalize(point.add(handleIn)),
        outgoing: handleOut.isZero() ? undefined : normalize(point.add(handleOut)) }));
      return { points, isClosed: item.closed };
    });
  }).filter(({ points }) => points.length >= 2);
  const appearance = sketchStyle(node, base.frame, images, { lineCap: outlines[0]?.lineCap, dash: outlines[0]?.dash,
    fillRule: outlines.some((outline) => outline.fillRule === 'evenodd') ? 'evenodd' : undefined });
  if (paths.length === 1) {
    return { ...base, ...shapeFields, _class: 'shapePath', edited: true, points: paths[0].points, isClosed: paths[0].isClosed, style: appearance };
  }
  return { ...base, _class: 'shapeGroup', groupLayout: freeform, hasClickThrough: false, style: appearance, windingRule: appearance.windingRule,
    layers: paths.map(({ points, isClosed }) => ({ ...sketchLayerBase(base.name, { x: 0, y: 0, width, height }),
      ...shapeFields, _class: 'shapePath', edited: true, points, isClosed })) };
}

export function buildSketchPage(scope: paper.PaperScope, selection: DesignExportSelection, name: string, images: SketchImages): Sketch.Page {
  const { document, scene, ids } = selection;
  const artboardIds = new Map(ids.flatMap((id) => {
    const layer = document.nodes[id];
    return layer?.kind === 'frame' && !layer.group ? [[id, sketchId()] as const] : [];
  }));

  function exportLayer(id: string, parentId: string | null, isMask = false): SketchLayer {
    const node = document.nodes[id];
    const box = scene[id];
    const parent = parentId ? scene[parentId] : undefined;
    const width = Math.max(box.width, 0.01);
    const height = Math.max(box.height, 0.01);
    // Resolve Yoga positions and parent transforms to the local, unrotated Sketch frame.
    const center = toLocal(parent, toWorld(box, { x: box.width / 2, y: box.height / 2 }));
    const orientation = orientationInParent(box, parent);
    const base: LayerBase = { ...sketchLayerBase(node.name || (node.kind === 'text' ? node.text.split('\n', 1)[0].slice(0, 80) : node.kind),
      { x: center.x - width / 2, y: center.y - height / 2, width, height }, artboardIds.get(id)),
      isVisible: !node.hidden, isLocked: Boolean(node.locked), rotation: -(orientation.rotation ?? 0),
      isFlippedHorizontal: Boolean(orientation.flipX), isFlippedVertical: Boolean(orientation.flipY),
      hasClippingMask: isMask || undefined, clippingMaskMode: isMask ? 0 : undefined, flow: sketchFlow(node, artboardIds) };
    if (node.kind === 'frame') return exportFrame(node, base, id);
    if (node.kind === 'vector') return vectorLayer(scope, base, isMask ? { ...node, fills: [], strokes: [], shadow: undefined } : node, images);
    if (node.kind === 'image') return imageLayer(base, node, images);
    const style = sketchStyle(isMask ? { ...node, shadow: undefined } : node, base.frame, images, isMask ? { fills: [], strokes: [] } : undefined);
    switch (node.kind) {
      case 'text': {
        const { textStyle, attributedString } = sketchTextAppearance(node);
        return { ...base, _class: 'text', style: { ...style, textStyle }, attributedString, glyphBounds: '{{0, 0}, {0, 0}}',
          automaticallyDrawOnUnderlyingPath: false, dontSynchroniseWithSymbol: false, lineSpacingBehaviour: 2,
          textBehaviour: node.widthMode === 'hug' ? 0 : 1 };
      }
      case 'rectangle': return rectangle(base, node, style);
      case 'ellipse': return { ...base, ...shapeFields, _class: 'oval', style, points: ellipseAnchors.map((anchor) => curvePoint(anchor)) };
      case 'web': case 'script': return rectangle(base, node, style);
    }
  }

  function exportFrame(node: DesignFrame, base: LayerBase, id: string): Sketch.Group {
    const { width, height } = base.frame;
    const local = { x: 0, y: 0, width, height };
    const mask = designFrameMask(document, node);
    let children = node.childIds.filter((child) => child !== mask?.id).map((child) => exportLayer(child, id));
    if (mask) children.unshift(exportLayer(mask.id, id, true));
    const clip = node.clip !== false && !artboardIds.has(id) && children.length > 0;
    if (clip) {
      if (mask) children = [group(sketchLayerBase(base.name, local), children)];
      children.unshift(clippingRectangle(base, node, local, images));
    }
    if (designFills(node).length || node.strokes?.length || node.shadow) {
      // A Sketch mask clips subsequent siblings. Isolate it so the frame paint keeps its own outline and shadow.
      if (mask || clip) children = [group(sketchLayerBase(base.name, local), children)];
      const background = sketchLayerBase(base.name, local);
      children.unshift(rectangle(background, node, sketchStyle({ ...node, opacity: undefined }, local, images)));
    }
    return group(base, children, sketchStyle({ ...node, shadow: undefined }, base.frame, images, { fills: [], strokes: [] }));
  }

  const layers = ids.map((id): Sketch.Page['layers'][number] => {
    const layer = exportLayer(id, null);
    if (layer._class !== 'group' || !artboardIds.has(id)) return layer;
    return { ...layer, _class: 'artboard', ...rulers, backgroundColor: sketchColor('#00000000'), hasBackgroundColor: false,
      includeBackgroundColorInExport: false, isFlowHome: document.prototypeStartId === id, resizesContent: false };
  });
  return { ...sketchLayerBase(name, neutral), _class: 'page', ...rulers, hasClickThrough: true, groupLayout: freeform, layers };
}

function sketchFlow(node: DesignNode, artboards: ReadonlyMap<string, string>): Sketch.FlowConnection | undefined {
  const interaction = node.interaction;
  const target = interaction?.kind === 'navigate' ? artboards.get(interaction.targetId) : interaction?.kind === 'back' ? 'back' : undefined;
  return target ? { _class: 'MSImmutableFlowConnection', destinationArtboardID: target, animationType: 0 } : undefined;
}
