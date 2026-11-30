import { designColorWithAlpha } from '../../contracts/design-color.js';

export type SketchObject = Record<string, unknown>;
export type ReadSketchImage = (reference: unknown) => Promise<string | undefined>;

export function sketchObject(value: unknown): SketchObject | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as SketchObject : undefined;
}

export function sketchObjects(value: unknown): SketchObject[] {
  return Array.isArray(value) ? value.map(sketchObject).filter((entry) => entry !== undefined) : [];
}

export function sketchNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function sketchUnit(value: unknown, fallback = 1): number {
  return Math.max(0, Math.min(1, sketchNumber(value, fallback)));
}

export function sketchPoint(value: unknown) {
  if (typeof value !== 'string' || value.length > 128) return;
  const match = /^\{\s*([^,]+),\s*([^}]+)\}$/u.exec(value);
  if (!match || !match[1].trim() || !match[2].trim()) return;
  const x = Number(match[1]);
  const y = Number(match[2]);
  if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
}

export function sketchColor(value: unknown): string | undefined {
  const color = sketchObject(value);
  if (!color || typeof color.red !== 'number' || typeof color.green !== 'number' || typeof color.blue !== 'number') return;
  const rgb = [color.red, color.green, color.blue].map((channel) => Math.round(sketchUnit(channel, 0) * 255).toString(16).padStart(2, '0'));
  return designColorWithAlpha('#' + rgb.join(''), sketchUnit(color.alpha));
}

export function sketchFrame(value: unknown, scale = { x: 1, y: 1 }) {
  const frame = sketchObject(value);
  return { x: sketchNumber(frame?.x) * scale.x, y: sketchNumber(frame?.y) * scale.y,
    width: Math.max(0.01, sketchNumber(frame?.width, 1) * scale.x), height: Math.max(0.01, sketchNumber(frame?.height, 1) * scale.y) };
}
