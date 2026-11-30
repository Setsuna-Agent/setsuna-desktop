import type { CSSProperties } from 'react';
import { designAnnotationDefaults, type DesignAnnotation, type DesignNoteTypography } from '../../contracts/design-annotations.js';

const defaultNoteFill = '#FFEDAB';
const annotationColors = {
  note: { light: defaultNoteFill, dark: defaultNoteFill },
  number: { light: '#285acd', dark: '#9bb8ff' },
  highlight: { light: '#d18512', dark: '#ffc66a' },
} as const;
export const designAnnotationOutlinePaper = { light: '#fdfcfb', dark: '#333332' } as const;
const noteInk = { light: '#282725', dark: '#f2f1ef' } as const;
const noteLeader = { light: '#716c65', dark: '#8f8c87' } as const;
type ColorScheme = 'light' | 'dark';

export const designAnnotationColorPresets = [
  { name: 'amber', soft: '#F8E39B', strong: '#AF751C' },
  { name: 'peach', soft: '#F8C9A2', strong: '#BF6738' },
  { name: 'coral', soft: '#F5B8AD', strong: '#C25550' },
  { name: 'rose', soft: '#EFB8D1', strong: '#AD4B7B' },
  { name: 'lavender', soft: '#D8C6F1', strong: '#7959B0' },
  { name: 'blue', soft: '#AED4F4', strong: '#366EAD' },
  { name: 'mint', soft: '#B6E5CE', strong: '#358363' },
] as const;

export function designAnnotationColor(kind: DesignAnnotation['kind'], scheme: ColorScheme) {
  return annotationColors[kind][scheme];
}

export function designNoteInk(scheme: ColorScheme, fill?: string) {
  return fill ? contrastInk(fill) : noteInk[scheme];
}

export function designNoteTextColor(note: Extract<DesignAnnotation, { kind: 'note' }>, scheme: ColorScheme) {
  return note.typography?.color ?? designNoteInk(scheme, note.style === 'outline' ? undefined : note.color ?? defaultNoteFill);
}

export function designNoteLeaderColor(scheme: ColorScheme, fill?: string) {
  return fill ?? noteLeader[scheme];
}

export function designAnnotationPaint(kind: DesignAnnotation['kind'], color: string | undefined, scale: number): CSSProperties {
  const { light, dark } = annotationColors[kind];
  const fill = color ?? themedColor(annotationColors[kind]);
  const ink = color ? contrastInk(color) : themedColor({ light: contrastInk(light), dark: contrastInk(dark) });
  return {
    '--design-annotation-scale': scale,
    '--design-annotation-fill': fill,
    '--design-annotation-ink': ink,
    '--design-annotation-stroke': kind === 'note' && !color ? themedColor(noteLeader) : fill,
  } as CSSProperties;
}

export function designNoteTypographyPaint(typography?: DesignNoteTypography): CSSProperties {
  const defaults = designAnnotationDefaults.typography;
  return {
    '--design-note-paper': themedColor(designAnnotationOutlinePaper),
    '--design-note-default-ink': themedColor(noteInk),
    '--design-note-font-size': `${typography?.fontSize ?? defaults.fontSize}px`,
    '--design-note-font-weight': typography?.fontWeight ?? defaults.fontWeight,
    '--design-note-line-height': typography?.lineHeight ?? defaults.lineHeight,
    '--design-note-alignment': typography?.textAlign ?? defaults.textAlign,
    '--design-note-text-color': typography?.color,
  } as CSSProperties;
}

export function designAnnotationItemPaint(annotation: DesignAnnotation, scale: number): CSSProperties {
  const paint = designAnnotationPaint(annotation.kind, annotation.color, scale);
  if (annotation.kind === 'note') return { ...paint, ...designNoteTypographyPaint(annotation.typography) };
  if (annotation.kind === 'number') {
    return { ...paint, '--design-marker-diameter': `${annotation.diameter ?? designAnnotationDefaults.diameter}px` } as CSSProperties;
  }
  const defaults = designAnnotationDefaults.highlight;
  return {
    ...paint,
    '--design-highlight-fill-opacity': `${(annotation.fillOpacity ?? defaults.fillOpacity) * 100}%`,
    '--design-highlight-stroke-width': `${annotation.stroke?.width ?? defaults.width}px`,
    '--design-highlight-stroke-style': annotation.stroke?.style ?? defaults.style,
  } as CSSProperties;
}

function themedColor({ light, dark }: Readonly<Record<ColorScheme, string>>) {
  return light === dark ? light : `light-dark(${light}, ${dark})`;
}

function contrastInk(color: string) {
  const linear = (start: number) => {
    const value = Number.parseInt(color.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = linear(1) * 0.2126 + linear(3) * 0.7152 + linear(5) * 0.0722;
  return luminance > 0.179 ? '#000000' : '#ffffff';
}
