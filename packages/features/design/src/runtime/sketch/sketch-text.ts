import type { DesignTextRun, DesignTypography } from '../../contracts/document.js';
import type { DesignFontWeight } from '../../contracts/design-fonts.js';
import { sketchColor, sketchNumber, sketchObject, sketchObjects, type SketchObject } from './sketch-values.js';

const fontWeights = { thin: 100, extralight: 200, ultralight: 200, light: 300, regular: 400, book: 400, medium: 500,
  semibold: 600, demibold: 600, bold: 700, extrabold: 800, ultrabold: 800, heavy: 800, black: 900 } as const;
const alignments = ['left', 'right', 'center', 'justify', 'left'] as const;

function attributes(value: unknown): DesignTypography & { color?: string } {
  const style = sketchObject(value);
  const font = sketchObject(sketchObject(style?.MSAttributedStringFontAttribute)?.attributes);
  const name = typeof font?.name === 'string' ? font.name.replace(/[\p{C}]/gu, '').slice(0, 128).trim() : '';
  const [family, suffix = ''] = name.replace(/MT$/u, '').split(/-(?=[^-]+$)/u);
  const italic = /italic|oblique/iu.test(suffix);
  const weight = suffix.replace(/italic|oblique/giu, '').toLowerCase();
  const fontWeight: DesignFontWeight = Object.hasOwn(fontWeights, weight) ? fontWeights[weight as keyof typeof fontWeights] : 400;
  const fontFamily = suffix && !italic && !Object.hasOwn(fontWeights, weight) ? name
    : family === 'HelveticaNeue' ? 'Helvetica Neue' : family === 'PingFangSC' ? 'PingFang SC' : family;
  const fontSize = Math.max(1, sketchNumber(font?.size, 14));
  const paragraph = sketchObject(style?.paragraphStyle);
  const height = sketchNumber(paragraph?.maximumLineHeight) || sketchNumber(paragraph?.minimumLineHeight);
  return { fontFamily: fontFamily || undefined, fontSize, fontWeight, fontStyle: italic ? 'italic' : undefined,
    lineHeight: height > 0 ? height / fontSize : undefined,
    letterSpacing: typeof style?.kerning === 'number' ? sketchNumber(style.kerning) : undefined,
    textAlign: alignments[sketchNumber(paragraph?.alignment)], color: sketchColor(style?.MSAttributedStringColorAttribute) };
}

export function sketchText(layer: SketchObject, style: SketchObject | undefined, replacement: unknown) {
  const attributed = sketchObject(layer.attributedString);
  const spans = sketchObjects(attributed?.attributes);
  const original = typeof attributed?.string === 'string' ? attributed.string : '';
  const text = typeof replacement === 'string' ? replacement : original;
  const encoded = sketchObject(sketchObject(style?.textStyle)?.encodedAttributes);
  const { color, ...typography } = attributes({ ...encoded, ...sketchObject(spans[0]?.attributes) });
  const runs: DesignTextRun[] = [];
  if (text === original) for (const span of spans.sort((a, b) => sketchNumber(a.location) - sketchNumber(b.location))) {
    const location = Math.trunc(sketchNumber(span.location));
    const start = Math.max(0, location, runs.at(-1)?.end ?? 0);
    const end = Math.min(text.length, location + Math.trunc(sketchNumber(span.length)));
    if (end <= start || runs.length >= 4096) continue;
    const run = attributes({ ...encoded, ...sketchObject(span.attributes) });
    if (run.color !== color || run.fontSize !== typography.fontSize || run.fontFamily !== typography.fontFamily || run.fontWeight !== typography.fontWeight) {
      runs.push({ start, end, color: run.color, fontSize: run.fontSize, fontFamily: run.fontFamily, fontWeight: run.fontWeight });
    }
  }
  return { ...typography, text, fills: [{ color: color ?? '#000000' }], runs: runs.length ? runs : undefined,
    widthMode: layer.textBehaviour === 0 ? 'hug' as const : 'fixed' as const };
}
