import type paper from 'paper';
import type { DesignNode } from '../../../contracts/document.js';
import { toWorld, type Bounds } from '../../design-geometry.js';
import type { DesignLayerBox } from '../../design-layout.js';
import { layerCornerRadius } from '../../design-paint.js';
import { designShapeOutline, designTransformMatrix } from '../../vectors/design-shape-outline.js';
import { angle, percentage, type SlideUnits } from './pptx-values.js';

export function transform(units: SlideUnits, box: Bounds | DesignLayerBox, extent: Pick<Bounds, 'width' | 'height'> = box) {
  const center = 'angle' in box && toWorld(box, { x: box.width / 2, y: box.height / 2 });
  const { x, y, width, height } = units.position(center
    ? { ...extent, x: center.x - extent.width / 2, y: center.y - extent.height / 2 } : box);
  const orientation = 'angle' in box ? ` rot="${angle(box.angle)}" flipH="${Number(box.scaleX < 0)}" flipV="${Number(box.scaleY < 0)}"` : '';
  return `<a:xfrm${orientation}><a:off x="${x}" y="${y}"/><a:ext cx="${width}" cy="${height}"/></a:xfrm>`;
}

export function groupTransform(units: SlideUnits, bounds: Bounds) {
  // Children already have their final board-space transforms. Identical parent and child coordinates keep grouping lossless.
  const { x, y, width, height } = units.position(bounds);
  return `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${width}" cy="${height}"/>`
    + `<a:chOff x="${x}" y="${y}"/><a:chExt cx="${width}" cy="${height}"/></a:xfrm>`;
}

export const rectangle = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';

export function shapeGeometry(scope: paper.PaperScope, node: DesignNode, box: DesignLayerBox, clipped?: paper.PathItem) {
  const { width, height } = box;
  if (clipped) {
    // Map a visible silhouette back into the shape's own coordinates; a masked picture still retains its original crop.
    const path = clipped.clone({ insert: false });
    path.transform(new scope.Matrix([...designTransformMatrix(box)]).inverted());
    return customGeometry(scope, [path], box);
  }
  if (node.kind === 'ellipse') return '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>';
  if (node.kind !== 'vector') {
    const corners = layerCornerRadius(node, width, height);
    const radius = typeof corners === 'number' ? corners : corners[0];
    if (typeof corners === 'number' || corners.every((r) => r === radius)) {
      if (!radius) return rectangle;
      return `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${percentage(radius / Math.min(width, height))}"/></a:avLst></a:prstGeom>`;
    }
  }
  const outlines = designShapeOutline(node, width, height);
  if (outlines.some((part) => part.dash?.length || part.fillFromStroke)) return;
  const paths = outlines.map((part) => {
    const path = scope.PathItem.create(part.data);
    if (part.transform) path.transform(new scope.Matrix([...part.transform]));
    if (part.fillRule === 'evenodd') path.reorient(false);
    return path;
  });
  return customGeometry(scope, paths, box);
}

function customGeometry(scope: paper.PaperScope, paths: paper.PathItem[], { width, height }: Bounds) {
  const point = ({ x, y }: paper.Point) => `<a:pt x="${Math.round(x * 100000 / width)}" y="${Math.round(y * 100000 / height)}"/>`;
  const parts: string[] = [];
  for (const path of paths) {
    const children = path instanceof scope.CompoundPath ? path.children as paper.Path[] : [path as paper.Path];
    const commands: string[] = [];
    for (const item of children) {
      if (!item.curves.length) continue;
      commands.push(`<a:moveTo>${point(item.firstSegment.point)}</a:moveTo>`);
      for (const curve of item.curves) {
        if (curve.isStraight()) {
          if (!item.closed || curve.segment2 !== item.firstSegment) commands.push(`<a:lnTo>${point(curve.point2)}</a:lnTo>`);
        } else {
          const [, from, to, end] = curve.points;
          commands.push(`<a:cubicBezTo>${point(from)}${point(to)}${point(end)}</a:cubicBezTo>`);
        }
      }
      if (item.closed) commands.push('<a:close/>');
    }
    if (commands.length) parts.push(`<a:path w="100000" h="100000">${commands.join('')}</a:path>`);
  }
  if (!parts.length) return;
  return '<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="l" t="t" r="r" b="b"/>'
    + `<a:pathLst>${parts.join('')}</a:pathLst></a:custGeom>`;
}
