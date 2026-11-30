import type * as Sketch from '@sketch-hq/sketch-file-format-ts/dist/cjs/types.js';
import { splitDesignColor } from '../../../contracts/design-color.js';
import { designBlendModes, type DesignFill, type DesignNode, type DesignPaint, type DesignStroke, type DesignText, type DesignTextRun } from '../../../contracts/document.js';
import { designFills } from '../../design-paint.js';
import type { Point } from '../../design-geometry.js';
import { designGradientGeometry } from '../../styles/design-gradient-geometry.js';
import { designTextSegments } from '../../text/design-rich-text.js';

type Size = Readonly<{ width: number; height: number }>;
export type SketchImageAsset = Size & Readonly<{ ref: Sketch.FileRef }>;
export type SketchImages = ReadonlyMap<string, SketchImageAsset>;
const gradientTypes = { linear: 0, radial: 1, angular: 2, diamond: 1 } as const;
const positions = { center: 0, inside: 1, outside: 2 } as const;
const patternTypes = { cover: 1, stretch: 2, contain: 3 } as const;
const alignments = { left: 0, right: 1, center: 2, justify: 3 } as const;
const weights = { 100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium',
  600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black' } as const;

export function sketchId() { return crypto.randomUUID().toUpperCase(); }

export function sketchPoint({ x, y }: Point): string {
  return `{${Number(x.toFixed(8))}, ${Number(y.toFixed(8))}}`;
}

export function sketchColor(hex: string, opacity = 1): Sketch.Color {
  const { color, opacity: alpha } = splitDesignColor(hex);
  const channel = (offset: number) => Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
  return { _class: 'color', red: channel(1), green: channel(3), blue: channel(5), alpha: alpha * opacity };
}

function contextSettings(opacity = 1, blend?: DesignPaint['blendMode']): Sketch.GraphicsContextSettings {
  const blendMode = blend ? designBlendModes.indexOf(blend) : 0;
  return { _class: 'graphicsContextSettings', opacity, blendMode: Math.max(0, blendMode) as Sketch.BlendMode };
}

function sketchPaint(paint: DesignPaint, { width, height }: Size) {
  const gradient = paint.gradient;
  const axis = gradient && designGradientGeometry(gradient, { x: 0, y: 0, width, height });
  const normalize = (point: Point) => sketchPoint({ x: point.x / width, y: point.y / height });
  // Sketch reads solid paint opacity from the color's alpha channel.
  const solid = !gradient && !paint.image;
  const color = sketchColor(paint.color, solid ? paint.opacity : undefined);
  const stops = gradient?.stops.map((stop): Sketch.GradientStop => ({
    _class: 'gradientStop', position: stop.offset, color: sketchColor(stop.color, stop.opacity),
  })) ?? [0, 1].map((position): Sketch.GradientStop => ({ _class: 'gradientStop', position, color }));
  return { isEnabled: !paint.hidden && !paint.shader, color,
    contextSettings: contextSettings(solid ? 1 : paint.opacity, paint.blendMode), gradient: {
      _class: 'gradient' as const, elipseLength: 0, gradientType: gradient ? gradientTypes[gradient.kind] : 0 as const,
      from: axis ? normalize(axis.start) : '{0, 0.5}', to: axis ? normalize(axis.end) : '{1, 0.5}',
      stops,
    } };
}

export function sketchStyle(node: DesignNode, size: Size, images: SketchImages, options?: Readonly<{
  fills?: readonly DesignFill[]; strokes?: readonly DesignStroke[]; fillRule?: 'nonzero' | 'evenodd';
  lineCap?: 'butt' | 'round' | 'square'; dash?: readonly number[];
}>): Sketch.Style {
  const fills = options?.fills ?? designFills(node);
  const strokes = options?.strokes ?? node.strokes ?? [];
  const lineJoin = strokes[0]?.join;
  return {
    _class: 'style', do_objectID: sketchId(), contextSettings: contextSettings(node.opacity), startMarkerType: 0, endMarkerType: 0,
    miterLimit: 10, windingRule: options?.fillRule === 'evenodd' ? 1 : 0, innerShadows: [],
    colorControls: { _class: 'colorControls', isEnabled: false, brightness: 0, contrast: 1, hue: 0, saturation: 1 },
    borderOptions: { _class: 'borderOptions', isEnabled: true, dashPattern: [...(options?.dash ?? [])],
      lineCapStyle: options?.lineCap === 'round' ? 1 : options?.lineCap === 'square' ? 2 : 0,
      lineJoinStyle: lineJoin === 'round' ? 1 : lineJoin === 'bevel' ? 2 : 0 },
    fills: fills.map((fill): Sketch.Fill => {
      const image = fill.image && images.get(fill.image.assetPath)?.ref;
      return { _class: 'fill', ...sketchPaint(fill, size), fillType: image ? 4 : fill.gradient ? 1 : 0, image,
        noiseIndex: 0, noiseIntensity: 0, patternFillType: fill.image ? patternTypes[fill.image.fit] : 1, patternTileScale: 1 };
    }),
    borders: strokes.map((stroke): Sketch.Border => ({ _class: 'border', ...sketchPaint(stroke, size),
      fillType: stroke.gradient ? 1 : 0, position: positions[stroke.alignment ?? 'center'], thickness: stroke.width })),
    shadows: node.shadow ? [{ _class: 'shadow', isEnabled: !node.shadow.hidden,
      blurRadius: node.shadow.blur, offsetX: node.shadow.x, offsetY: node.shadow.y, spread: 0,
      color: sketchColor(node.shadow.color), contextSettings: contextSettings(node.shadow.opacity) }] : [],
  };
}

function sketchFontName(family: string | undefined, weight: keyof typeof weights, italic: boolean) {
  const name = family?.replace(/[^\p{L}\p{N}._-]/gu, '') || 'system';
  const style = weights[weight];
  if (name === 'system' || name === 'sans' || name === 'HelveticaNeue') {
    const suffix = `${weight === 400 ? '' : style}${italic ? 'Italic' : ''}`;
    return suffix ? `HelveticaNeue-${suffix}` : 'HelveticaNeue';
  }
  if (name === 'mono' || name === 'Menlo') return `Menlo-${weight >= 600 ? 'Bold' : 'Regular'}${italic ? 'Italic' : ''}`;
  if (name === 'serif' || name === 'TimesNewRoman') {
    return `TimesNewRomanPS${weight >= 600 || italic ? '-' + (weight >= 600 ? 'Bold' : '') + (italic ? 'Italic' : '') : ''}MT`;
  }
  if (name === 'Arial') return `Arial${weight >= 600 || italic ? '-' + (weight >= 600 ? 'Bold' : '') + (italic ? 'Italic' : '') : ''}MT`;
  return weight === 400 && !italic ? name : `${name}-${weight === 400 ? '' : style}${italic ? 'Italic' : ''}`;
}

export function sketchTextAppearance(node: DesignText) {
  const fill = designFills(node).filter((paint) => !paint.hidden && paint.opacity !== 0).at(-1);
  const baseColor = sketchColor(fill?.gradient?.stops[0]?.color ?? fill?.color ?? '#000000', fill?.opacity);
  const align = alignments[node.textAlign ?? 'left'];
  function attributes(run?: DesignTextRun): Sketch.StringAttribute['attributes'] {
    const size = run?.fontSize ?? node.fontSize;
    const height = node.lineHeight && node.lineHeight * size;
    return { MSAttributedStringFontAttribute: { _class: 'fontDescriptor', attributes: {
      name: sketchFontName(run?.fontFamily ?? node.fontFamily, run?.fontWeight ?? node.fontWeight ?? 400, node.fontStyle === 'italic'), size,
    } }, MSAttributedStringColorAttribute: run?.color ? sketchColor(run.color) : baseColor,
    kerning: node.letterSpacing, textStyleVerticalAlignmentKey: 0,
    paragraphStyle: { _class: 'paragraphStyle', alignment: align, minimumLineHeight: height, maximumLineHeight: height } };
  }
  let location = 0;
  const spans = designTextSegments(node.text, node.runs).map(({ text, run }): Sketch.StringAttribute => {
    const span: Sketch.StringAttribute = { _class: 'stringAttribute', location, length: text.length, attributes: attributes(run) };
    location += text.length;
    return span;
  });
  return { textStyle: { _class: 'textStyle', verticalAlignment: 0, encodedAttributes: attributes() } satisfies Sketch.TextStyle,
    attributedString: { _class: 'attributedString', string: node.text, attributes: spans } satisfies Sketch.AttributedString };
}
