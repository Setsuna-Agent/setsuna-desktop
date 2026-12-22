import type { AvailabilitySlot } from '@setsuna-desktop/renderer-ui';

export const validTime = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);

export function validAvailability(value: unknown): value is AvailabilitySlot[] {
  if (!Array.isArray(value) || value.length > 49) return false;
  const days = new Map<number, AvailabilitySlot[]>();
  for (const slot of value) {
    if (!slot || typeof slot !== 'object' || Object.keys(slot).length !== 3) return false;
    const { day, start, end } = slot;
    if (!Number.isInteger(day) || day < 1 || day > 7 || !validTime(start) || !validTime(end) || start >= end) return false;
    const ranges = days.get(day) ?? [];
    if (ranges.length >= 7 || ranges.some(range => range.start < end && start < range.end)) return false;
    ranges.push(slot);
    days.set(day, ranges);
  }
  return true;
}
