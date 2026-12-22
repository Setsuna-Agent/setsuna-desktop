import type { CollaborationAgentSummary } from './agents.js';
import { isBuiltinCollaborationRole } from './agent-role-text.js';
import type { CollaborationAgentIdentity } from './state.js';

/** The approval card and the eventual child use the same name and generated avatar. */
export function collaborationAgentIdentity(
  role: CollaborationAgentSummary,
  requestedName: string | undefined,
  assignedNames: readonly string[],
  generatedAvatarSeed: string,
): Pick<CollaborationAgentIdentity, 'displayName' | 'avatarSeed'> {
  return {
    displayName: role.displayName ?? availableAgentName(requestedName, assignedNames),
    // Parallel instances of a built-in role need distinct identities. Custom roles keep their stable avatar.
    avatarSeed: isBuiltinCollaborationRole(role.name) && !role.avatar ? generatedAvatarSeed : role.name,
  };
}

function availableAgentName(requestedName: string | undefined, assignedNames: readonly string[]): string {
  const requested = requestedName?.trim().slice(0, 24);
  const existingNames = new Set(assignedNames);
  if (requested) {
    if (!existingNames.has(requested)) return requested;
    let suffix = 2;
    while (existingNames.has(`${requested} ${suffix}`)) suffix += 1;
    return `${requested} ${suffix}`;
  }
  let index = assignedNames.length + 1;
  while (existingNames.has(`Agent ${index}`)) index += 1;
  return `Agent ${index}`;
}
