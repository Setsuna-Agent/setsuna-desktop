// Preserve stored assistant preset keys while sharing the subagent avatar designs.
const ASSISTANT_AVATAR_SEEDS = new Map([
  ['bot', 'sun'],
  ['bot-chat', 'flower'],
  ['person', 'circle'],
  ['headset', 'sparkles'],
  ['brain', 'clover'],
  ['sparkles', 'atom'],
  ['idea', 'orbit'],
  ['companion', 'snowflake'],
  ['guardian', 'shell'],
  ['researcher', 'gem'],
  ['coder', 'shapes'],
  ['tutor', 'rainbow'],
  ['cat', 'moon'],
  ['ghost', 'leaf'],
  ['smile', 'heart'],
  ['orbit', 'waves'],
]);

export const ASSISTANT_AVATAR_PRESET_KEYS = [...ASSISTANT_AVATAR_SEEDS.keys()];
export const DEFAULT_ASSISTANT_AVATAR = { type: 'preset', key: 'bot' } as const;

export function assistantAvatarSeed(key: string = DEFAULT_ASSISTANT_AVATAR.key): string {
  return ASSISTANT_AVATAR_SEEDS.get(key) ?? key;
}
