import { splitDesignColor } from '../../../contracts/design-color.js';
import type { DesignNode, DesignPaint, DesignShadow, DesignStroke } from '../../../contracts/document.js';
import type { Bounds } from '../../design-geometry.js';
import { compositeDesignColor } from '../../design-paint.js';
import { designGradientGeometry } from '../../styles/design-gradient-geometry.js';
import { designGradientStops, hasLayeredDesignPaint, visibleDesignFills } from '../../styles/design-gradients.js';
import { angle, percentage, type SlideUnits } from './pptx-values.js';

type Size = Pick<Bounds, 'width' | 'height'>;

function color(hex: string, opacity: number) {
  const paint = splitDesignColor(hex);
  const alpha = percentage(paint.opacity * opacity);
  return `<a:srgbClr val="${paint.color.slice(1).toUpperCase()}">${alpha === 100000 ? '' : `<a:alpha val="${alpha}"/>`}</a:srgbClr>`;
}

export function solidFill(hex: string, opacity: number) {
  return `<a:solidFill>${color(hex, opacity)}</a:solidFill>`;
}

export function layerFills(node: DesignNode): readonly DesignPaint[] {
  const fills = visibleDesignFills(node);
  if (fills.length < 2 || hasLayeredDesignPaint(node) || fills.some((fill) => fill.gradient)) return fills;
  const { red, green, blue, alpha } = compositeDesignColor(node);
  return [{ color: '#' + [red, green, blue].map((channel) => channel.toString(16).padStart(2, '0')).join(''), opacity: alpha }];
}

// Undefined means the appearance needs the canvas renderer. An explicit noFill is a native transparent paint.
export function paintXml(paint: DesignPaint | undefined, size: Size, opacity: number): string | undefined {
  if (!paint) return '<a:noFill/>';
  if (paint.shader || paint.image || (paint.blendMode && paint.blendMode !== 'normal')) return;
  if (!paint.gradient) return solidFill(paint.color, opacity * (paint.opacity ?? 1));
  if (paint.gradient.kind !== 'linear') return;
  const { width, height } = size;
  const { start, radius, radians } = designGradientGeometry(paint.gradient, { x: 0, y: 0, width, height });
  // DrawingML spans the full projection of the shape. Rebase the canvas handles onto that axis.
  const dx = Math.cos(radians), dy = Math.sin(radians);
  const span = Math.abs(width * dx) + Math.abs(height * dy);
  const origin = (start.x - width / 2) * dx + (start.y - height / 2) * dy + span / 2;
  const stops: string[] = [];
  for (const stop of designGradientStops(paint)) {
    const offset = (origin + radius * stop.offset) / span;
    if (offset < -1e-6 || offset > 1 + 1e-6) return;
    stops.push(`<a:gs pos="${percentage(offset)}">${color(stop.color, opacity)}</a:gs>`);
  }
  return `<a:gradFill><a:gsLst>${stops.join('')}</a:gsLst><a:lin ang="${angle(radians * 180 / Math.PI)}" scaled="0"/></a:gradFill>`;
}

export function lineXml(stroke: DesignStroke | undefined, size: Size, opacity: number, units: SlideUnits,
  cap: 'round' | 'square' | 'butt' = 'butt'): string | undefined {
  if (!stroke) return '<a:ln><a:noFill/></a:ln>';
  const paint = paintXml(stroke, size, opacity);
  if (!paint || stroke.alignment === 'outside') return;
  const join = stroke.join === 'round' ? '<a:round/>' : stroke.join === 'bevel' ? '<a:bevel/>' : '<a:miter lim="1000000"/>';
  const end = cap === 'round' ? 'rnd' : cap === 'square' ? 'sq' : 'flat';
  const alignment = stroke.alignment === 'inside' ? 'in' : 'ctr';
  return `<a:ln w="${Math.min(20116800, units.emu(stroke.width))}" cap="${end}" algn="${alignment}">${paint}${join}</a:ln>`;
}

export function shadowXml(shadow: DesignShadow | undefined, opacity: number, units: SlideUnits) {
  if (!shadow || shadow.hidden || shadow.opacity === 0) return '';
  const { blur, x, y } = shadow;
  const direction = angle(Math.atan2(y, x) * 180 / Math.PI);
  return `<a:effectLst><a:outerShdw blurRad="${units.emu(blur)}" dist="${units.emu(Math.hypot(x, y))}" dir="${direction}" algn="ctr" rotWithShape="0">`
    + color(shadow.color, (shadow.opacity ?? 0.38) * opacity) + '</a:outerShdw></a:effectLst>';
}
