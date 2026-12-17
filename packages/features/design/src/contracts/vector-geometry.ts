import { MAX_DESIGN_SVG_BYTES } from '@setsuna-desktop/contracts';

export const minDesignPolygonSides = 3;
export const maxDesignPolygonSides = 32;
export const defaultDesignPolygonSides = 5;
export const maxDesignPathAnchors = 512;
export const maxDesignSvgPaths = 512;
export const designSvgNumberPattern = '[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?';
export const designBrushPresets = ['tapered', 'flat', 'dry'] as const;
export const designPencilPresets = ['smooth', 'wavy', 'rough'] as const;
export const designFreehandPresets = [...designBrushPresets, ...designPencilPresets] as const;

export const designIconNames = [
  'heart', 'star', 'house', 'search', 'user', 'users', 'bell', 'mail', 'message-circle',
  'check', 'x', 'plus', 'arrow-right', 'arrow-left', 'chevron-down', 'menu', 'settings',
  'camera', 'image', 'shopping-bag', 'shopping-cart', 'map-pin', 'calendar', 'clock',
  'folder', 'file-text', 'download', 'upload', 'link', 'lock', 'eye', 'sparkles',
  'globe', 'bookmark', 'circle-help', 'circle-play', 'trash-2',
] as const;

export type DesignIconName = (typeof designIconNames)[number];
export type DesignVectorPoint = Readonly<{ x: number; y: number }>;
export type DesignPathAnchor = DesignVectorPoint & Readonly<{ incoming?: DesignVectorPoint; outgoing?: DesignVectorPoint }>;
export type DesignFreehandStyle = Readonly<{ preset: (typeof designFreehandPresets)[number]; width: number }>;
export type DesignPathGeometry = Readonly<{
  kind: 'path'; anchors: readonly DesignPathAnchor[]; closed: boolean; freehand?: DesignFreehandStyle; endMarker?: 'arrow';
}>;
export type DesignSvgMatrix = readonly [number, number, number, number, number, number];
export type DesignSvgViewBox = DesignVectorPoint & Readonly<{ width: number; height: number }>;
export type DesignSvgPath = Readonly<{
  data: string;
  transform?: DesignSvgMatrix;
  fillRule?: 'nonzero' | 'evenodd';
  fillFromStroke?: boolean;
  lineCap?: 'butt' | 'round' | 'square';
  dash?: readonly number[];
  dashOffset?: number;
}>;
export type DesignSvgGeometry = Readonly<{ kind: 'svg'; viewBox: DesignSvgViewBox; paths: readonly DesignSvgPath[]; icon?: string }>;
export type DesignVectorGeometry = DesignPathGeometry
  | Readonly<{ kind: 'polygon'; sides: number }>
  | Readonly<{ kind: 'icon'; icon: DesignIconName }>
  | DesignSvgGeometry;

export function rotatePoint(point: DesignVectorPoint, degrees: number): DesignVectorPoint {
  if (!degrees) return point;
  const radians = degrees * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { x: point.x * cos - point.y * sin, y: point.x * sin + point.y * cos };
}

export function isStraightDesignPath({ anchors, closed, freehand }: DesignPathGeometry): boolean {
  if (closed || freehand || anchors.length !== 2) return false;
  const [start, end] = anchors;
  return !start.incoming && !start.outgoing && !end.incoming && !end.outgoing && (start.x !== end.x || start.y !== end.y);
}

export function parseDesignSvgNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 10_000_000) return value;
  throw new Error('Invalid SVG coordinate.');
}

/** Source is inert document data. Rendering and export only consume decoded paths and paint. */
export function parseDesignSvgMarkup(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_DESIGN_SVG_BYTES
    || new TextEncoder().encode(value).length > MAX_DESIGN_SVG_BYTES || /<!DOCTYPE\b|<!ENTITY\b|<\?xml-stylesheet\b/iu.test(value)) {
    throw new Error('Invalid SVG source. Use static SVG markup up to 512 KiB without a DTD or external stylesheet.');
  }
  return value;
}

export function parseDesignSvgPathData(value: unknown): string {
  const data = typeof value === 'string' ? value.trim() : '';
  if (data.length > MAX_DESIGN_SVG_BYTES || !/^[Mm][MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]+$/u.test(data)) {
    throw new Error('Invalid SVG path data.');
  }
  for (const match of data.matchAll(new RegExp(designSvgNumberPattern, 'gu'))) parseDesignSvgNumber(Number(match[0]));
  return data;
}

export function designPathData(anchors: readonly DesignPathAnchor[], closed = false) {
  if (!anchors.length) return '';
  const coordinates = ({ x, y }: DesignVectorPoint) => `${Number(x.toFixed(4))} ${Number(y.toFixed(4))}`;
  const commands = [`M${coordinates(anchors[0])}`];
  for (let index = 0; index < anchors.length - (closed ? 0 : 1); index++) {
    const from = anchors[index];
    const to = anchors[(index + 1) % anchors.length];
    if (from.outgoing || to.incoming) commands.push(`C${coordinates(from.outgoing ?? from)} ${coordinates(to.incoming ?? to)} ${coordinates(to)}`);
    else if (index < anchors.length - 1) commands.push(`L${coordinates(to)}`);
  }
  if (closed) commands.push('Z');
  return commands.join(' ');
}

export function designRoundedRectPath(width: number, height: number, radius: number | readonly number[]) {
  const [tl, tr, br, bl] = typeof radius === 'number' ? [radius, radius, radius, radius] : radius;
  return [
    `M${tl} 0H${width - tr}`, corner(tr, width, tr), `V${height - br}`, corner(br, width - br, height),
    `H${bl}`, corner(bl, 0, height - bl), `V${tl}`, corner(tl, tl, 0), 'Z',
  ].join('');
}

function corner(radius: number, x: number, y: number) {
  return radius ? `A${radius} ${radius} 0 0 1 ${x} ${y}` : `L${x} ${y}`;
}
