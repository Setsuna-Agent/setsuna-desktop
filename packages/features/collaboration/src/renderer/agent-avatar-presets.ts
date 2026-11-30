import { COLLABORATION_AVATAR_KEYS, type CollaborationAvatarKey } from '../contracts/index.js';

export function agentAvatarKey(seed: string): CollaborationAvatarKey {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  return COLLABORATION_AVATAR_KEYS[hash % COLLABORATION_AVATAR_KEYS.length]!;
}
