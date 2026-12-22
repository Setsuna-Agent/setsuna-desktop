type Range = { min?: number; max?: number; step?: number };

export function acceptsRating(value: unknown, max = 5) {
  return Number.isInteger(max) && max >= 1 && max <= 10 &&
    typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max;
}

// NumberInput uses step for the spinner. A typed or initial value can be anywhere
// in range. Slider and AdaptiveStepper restrict the set of selectable values to discrete steps.
export function acceptsNumber(tag: 'NumberInput' | 'Slider' | 'AdaptiveStepper', value: unknown, { min, max, step }: Range) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1e15 ||
      value < (min ?? -Infinity) || value > (max ?? Infinity) || (step ?? 1) <= 0) return false;
  // beUI clamps its final increment to max even if the last interval is shorter.
  if (tag === 'NumberInput' || tag === 'AdaptiveStepper' && value === max) return true;
  const steps = (value - (min ?? 0)) / (step ?? 1);
  return Math.abs(steps - Math.round(steps)) < 1e-6;
}
