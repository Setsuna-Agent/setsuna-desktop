export const designLayoutChecks = ['outOfBounds', 'textOverflow', 'lowContrast', 'occludedText', 'possibleOverlap', 'fillInHug'] as const;
export const designQuickChecks = ['outOfBounds', 'textOverflow', 'fillInHug'] as const;
export const designAuditPresets = ['quick', 'full'] as const;
export const designTrialValidations = ['layout', 'audit', 'full', 'stress'] as const;

export function designChecks(requested: unknown, preset: unknown) {
  if (preset !== undefined && requested !== undefined) throw new Error('Choose preset or checks, not both.');
  if (preset === 'quick') return [...designQuickChecks];
  if (preset === 'full') return [...designLayoutChecks];
  if (preset !== undefined) throw new Error('Choose preset quick or full.');
  if (requested === undefined) return designLayoutChecks.filter((check) => check !== 'possibleOverlap');
  if (!Array.isArray(requested) || !requested.length || requested.some((check) => !designLayoutChecks.includes(check))) {
    throw new Error('checks must contain one or more of: ' + designLayoutChecks.join(', '));
  }
  return designLayoutChecks.filter((check) => requested.includes(check));
}
