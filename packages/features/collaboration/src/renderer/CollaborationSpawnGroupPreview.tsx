import type { ChatToolResultGroupPreviewProps } from '@setsuna-desktop/renderer-contracts/chat';
import type { CollaborationAgentIdentity, CollaborationSpawnResult } from '../contracts/index.js';
import { AgentAvatar } from './AgentAvatar.js';

const AVATAR_LIMIT = 5;

export function CollaborationSpawnGroupPreview({ payloads }: ChatToolResultGroupPreviewProps<CollaborationSpawnResult>) {
  const identities = new Map<string, CollaborationAgentIdentity>();
  for (const { childThreadId, identity } of payloads) {
    identities.set(childThreadId, identity);
    if (identities.size === AVATAR_LIMIT) break;
  }
  if (!identities.size) return null;

  return (
    <span className="collaboration-spawn-group-preview" aria-hidden="true">
      {[...identities].map(([childThreadId, identity]) => (
        <span key={childThreadId} title={identity.displayName}>
          <AgentAvatar identity={identity} size={14} />
        </span>
      ))}
    </span>
  );
}
