type Range = { min?: number; max?: number; step?: number };

// NumberInput uses step for the spinner. A typed or initial value can be anywhere
// in range. Only Slider restricts the set of selectable values to discrete steps.
export function acceptsNumber(tag: 'NumberInput' | 'Slider', value: unknown, { min, max, step }: Range) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1e15 ||
      value < (min ?? -Infinity) || value > (max ?? Infinity) || (step ?? 1) <= 0) return false;
  if (tag === 'NumberInput') return true;
  const steps = (value - (min ?? 0)) / (step ?? 1);
  return Math.abs(steps - Math.round(steps)) < 1e-6;
}
