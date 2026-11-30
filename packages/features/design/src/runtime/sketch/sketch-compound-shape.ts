import paper from 'paper';
import { designPathData, designRoundedRectPath, maxDesignSvgPaths, type DesignSvgGeometry } from '../../contracts/vector-geometry.js';
import { sketchShape } from './sketch-shape.js';
import { sketchFrame, sketchNumber, sketchObjects, type SketchObject } from './sketch-values.js';

export function sketchCompoundShape(group: SketchObject): DesignSvgGeometry | null {
  const scope = new paper.PaperScope();
  scope.setup(new scope.Size(1, 1));
  scope.settings.insertItems = false;
  let operands = 0;

  function outline(layer: SketchObject, parentFillRule: string): paper.PathItem {
    const { x, y, width, height } = sketchFrame(layer.frame);
    const origin = new scope.Point(0, 0);
    const center = new scope.Point(width / 2, height / 2);
    let path: paper.PathItem;
    if (layer._class === 'shapeGroup') {
      path = combine(layer);
      if (path instanceof scope.CompoundPath && path.fillRule !== parentFillRule) {
        // Resolve the child's filled region before the parent applies its winding rule. Keep open strokes as paths.
        const open = (path.children as paper.Path[]).filter((child) => !child.closed);
        open.forEach((child) => child.remove());
        const filled = path.unite(new scope.Path(), { insert: false });
        path = open.length ? new scope.CompoundPath({ children: [filled, ...open] }) : filled;
      }
    } else {
      const shape = sketchShape(layer);
      if (shape.kind === 'rectangle') {
        const maximum = Math.min(width, height) / 2;
        const radius = shape.cornerRadii?.map((value) => Math.min(maximum, value)) ?? Math.min(maximum, shape.cornerRadius);
        path = scope.PathItem.create(designRoundedRectPath(width, height, radius));
      } else if (shape.kind === 'ellipse') {
        path = new scope.Path.Ellipse(new scope.Rectangle(0, 0, width, height));
      } else {
        const data = shape.geometry.kind === 'path' ? designPathData(shape.geometry.anchors, shape.geometry.closed) : shape.geometry.paths[0].data;
        path = scope.PathItem.create(data);
        path.scale(width, height, origin);
      }
    }
    path.scale(layer.isFlippedHorizontal === true ? -1 : 1, layer.isFlippedVertical === true ? -1 : 1, center);
    path.rotate(-sketchNumber(layer.rotation), center);
    path.translate(new scope.Point(x, y));
    return path;
  }

  function combine(layer: SketchObject): paper.PathItem {
    let result: paper.PathItem | undefined;
    const fillRule = layer.windingRule === 1 ? 'evenodd' : 'nonzero';
    for (const child of sketchObjects(layer.layers)) {
      if (child.isVisible === false) continue;
      if (++operands > maxDesignSvgPaths) throw new Error('The Sketch compound shape has too many operands.');
      const next = outline(child, fillRule);
      if (!result) result = next;
      else switch (child.booleanOperation) {
        case 0: result = result.unite(next, { insert: false }); break;
        case 1: result = result.subtract(next, { insert: false }); break;
        case 2: result = result.intersect(next, { insert: false }); break;
        case 3: result = result.exclude(next, { insert: false }); break;
        default:
          // With no boolean operation, the original subpath directions and winding rule define any holes.
          if (!(result instanceof scope.CompoundPath)) result = new scope.CompoundPath({ children: [result] });
          result.addChild(next);
      }
      result.fillRule = fillRule;
    }
    return result ?? new scope.Path();
  }

  try {
    const path = combine(group);
    if (path.isEmpty()) return null;
    const { width, height } = sketchFrame(group.frame);
    const fillRule = group.windingRule === 1 ? 'evenodd' : 'nonzero';
    return { kind: 'svg', viewBox: { x: 0, y: 0, width, height }, paths: [{ data: path.pathData, fillRule }] };
  } finally { scope.remove(); }
}
