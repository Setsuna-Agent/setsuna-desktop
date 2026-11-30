import { designBlendModes, maxDesignFills, maxDesignGradientStops, maxDesignStrokes,
  type DesignFill, type DesignGradient, type DesignShadow, type DesignStroke } from '../../contracts/document.js';
import { sketchColor, sketchNumber, sketchObject, sketchObjects, sketchPoint, sketchUnit, type ReadSketchImage, type SketchObject } from './sketch-values.js';

const gradientKinds = ['linear', 'radial', 'angular'] as const;
const borderPositions = ['center', 'inside', 'outside'] as const;
const lineJoins = ['miter', 'round', 'bevel'] as const;
const patternFits = ['cover', 'cover', 'stretch', 'contain'] as const;

function sketchGradient(value: unknown): DesignGradient | undefined {
  const gradient = sketchObject(value);
  const kind = gradientKinds[sketchNumber(gradient?.gradientType)];
  const start = sketchPoint(gradient?.from);
  const end = sketchPoint(gradient?.to);
  const stops = sketchObjects(gradient?.stops).flatMap((stop) => {
    const color = sketchColor(stop.color);
    return color ? [{ color, offset: sketchUnit(stop.position, 0) }] : [];
  });
  if (!kind || !start || !end || (start.x === end.x && start.y === end.y) || stops.length < 2) return;
  // Keep both ends when approximating a gradient with more stops than the canvas supports.
  const limited = stops.length <= maxDesignGradientStops ? stops : Array.from({ length: maxDesignGradientStops }, (_, index) =>
    stops[Math.round(index * (stops.length - 1) / (maxDesignGradientStops - 1))]);
  return { kind, axis: { start, end }, stops: limited };
}

function sketchPaint(value: SketchObject) {
  const settings = sketchObject(value.contextSettings);
  return { color: sketchColor(value.color) ?? '#000000', opacity: sketchUnit(settings?.opacity), hidden: value.isEnabled === false || undefined,
    blendMode: designBlendModes[sketchNumber(settings?.blendMode)], gradient: value.fillType === 1 ? sketchGradient(value.gradient) : undefined };
}

export async function sketchLayerPaint(style: SketchObject | undefined, readImage: ReadSketchImage) {
  const fills: DesignFill[] = [];
  for (const fill of sketchObjects(style?.fills).slice(0, maxDesignFills)) {
    const paint = sketchPaint(fill);
    if (fill.fillType === 4) {
      const assetPath = await readImage(fill.image);
      if (assetPath) fills.push({ ...paint, image: { assetPath, fit: patternFits[sketchNumber(fill.patternFillType)] ?? 'cover' } });
    } else if (fill.fillType === 0 || fill.fillType === undefined || paint.gradient) fills.push(paint);
  }
  const borderOptions = sketchObject(style?.borderOptions);
  const strokes: DesignStroke[] = sketchObjects(style?.borders).slice(0, maxDesignStrokes).flatMap((border) => {
    const width = sketchNumber(border.thickness);
    if (width <= 0) return [];
    const paint = sketchPaint(border);
    if (border.fillType !== 0 && border.fillType !== undefined && !paint.gradient) return [];
    return [{ ...paint, width, alignment: borderPositions[sketchNumber(border.position)] ?? 'center',
      join: lineJoins[sketchNumber(borderOptions?.lineJoinStyle)] }];
  });
  const source = sketchObjects(style?.shadows).find((shadow) => shadow.isEnabled !== false);
  const shadowColor = sketchColor(source?.color);
  const shadow: DesignShadow | undefined = source && shadowColor ? {
    color: shadowColor, x: sketchNumber(source.offsetX), y: sketchNumber(source.offsetY), blur: Math.max(0, sketchNumber(source.blurRadius)),
    opacity: sketchUnit(sketchObject(source.contextSettings)?.opacity),
  } : undefined;
  return { fills, strokes, shadow, opacity: sketchUnit(sketchObject(style?.contextSettings)?.opacity) };
}
