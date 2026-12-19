import type { Bounds } from '../../design-geometry.js';
import { escapeDesignMarkup } from '../design-svg-markup.js';

type Size = Pick<Bounds, 'width' | 'height'>;
const emuPerInch = 914400;

export function xml(value: string) {
  // XML 1.0 only permits tab, LF and CR among the C0 control characters.
  return escapeDesignMarkup(value.replace(/[\p{Cc}\uFFFE\uFFFF]/gu, (ch) => '\t\n\r'.includes(ch) ? ch : ''));
}

export const percentage = (value: number) => Math.round(Math.max(0, Math.min(1, value)) * 100000);
export const angle = (degrees: number) => Math.round(((degrees % 360 + 360) % 360) * 60000) % 21600000;

// PowerPoint has one page size per deck (1–56 inches per side). Use the standard wide long edge when possible.
export function slideSize({ width, height }: Size) {
  if (!(width > 0 && height > 0)) throw new Error('The artboard has no printable area.');
  const scale = Math.min(56 / Math.max(width, height), Math.max(1 / Math.min(width, height), (40 / 3) / Math.max(width, height)));
  const extent = (value: number) => Math.round(Math.max(1, value * scale) * emuPerInch);
  return { width: extent(width), height: extent(height) };
}

export function slideUnits(slide: Size, board: Size) {
  const scale = Math.min(slide.width / board.width, slide.height / board.height);
  const x = (slide.width - board.width * scale) / 2;
  const y = (slide.height - board.height * scale) / 2;
  return {
    emu: (length: number) => Math.round(length * scale),
    // Text sizes, character spacing and absolute line spacing use hundredths of a point.
    points: (length: number) => Math.round(length * scale / 127),
    position: (bounds: Bounds) => ({
      x: Math.round(bounds.x * scale + x), y: Math.round(bounds.y * scale + y),
      width: Math.max(1, Math.round(bounds.width * scale)), height: Math.max(1, Math.round(bounds.height * scale)),
    }),
  };
}

export type SlideUnits = ReturnType<typeof slideUnits>;
