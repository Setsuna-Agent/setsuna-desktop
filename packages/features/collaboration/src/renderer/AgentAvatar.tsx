import { BlobatarAvatar } from '@setsuna-desktop/renderer-ui';
import type { CollaborationAgentIdentity } from '../contracts/index.js';
import { agentAvatarKey } from './agent-avatar-presets.js';
import './collaboration.css';

/** Configured avatars are captured on identity; older tasks retain their seeded fallback. */
export function AgentAvatar({ identity, size = 28 }: Readonly<{
  identity: CollaborationAgentIdentity;
  size?: number;
}>) {
  const { avatar, avatarSeed } = identity;
  return (
    <span className="subagent-avatar" aria-hidden="true" style={{ height: size, width: size }}>
      {avatar?.type === 'custom' ? <img src={avatar.dataUrl} alt="" draggable={false} /> : (
        <BlobatarAvatar seed={avatar?.key ?? agentAvatarKey(avatarSeed)} color={avatar?.color} size={size} />
      )}
    </span>
  );
}
