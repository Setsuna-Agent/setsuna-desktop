import {
  normalizeRuntimeSkillReferences,
  type RuntimeMessage,
  type RuntimeSkillReference,
} from '@setsuna-desktop/contracts';
import type { StoredMessagePatch } from '../../ports/thread-store.js';

type NormalizedRuntimeMessagePatch = StoredMessagePatch & { skillReferences: RuntimeSkillReference[] };

export function normalizeRuntimeMessagePatch(
  message: Pick<RuntimeMessage, 'content' | 'attachments' | 'skillIds' | 'skillReferences'>,
  patch: StoredMessagePatch,
): NormalizedRuntimeMessagePatch {
  const content = patch.content.trim();
  if (!content && !(patch.attachments ?? message.attachments)?.length) throw new Error('Message content is required.');
  const skillIds = [...new Set((patch.skillIds ?? message.skillIds ?? [])
    .map((skillId) => skillId.trim())
    .filter(Boolean))];
  const referenceSource = patch.skillReferences !== undefined
    ? patch.skillReferences
    : content === message.content
      ? message.skillReferences
      : undefined;
  const skillReferences = normalizeRuntimeSkillReferences({
    content,
    references: referenceSource,
    skillIds,
  });
  return {
    content,
    ...(patch.attachments !== undefined ? { attachments: patch.attachments.map((attachment) => ({ ...attachment })) } : {}),
    ...(patch.skillIds !== undefined ? { skillIds } : {}),
    ...(patch.inheritedSkillIds !== undefined ? { inheritedSkillIds: [...patch.inheritedSkillIds] } : {}),
    skillReferences,
  };
}
