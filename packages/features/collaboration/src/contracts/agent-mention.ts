const ROLE_NAME = /^[a-z][a-z0-9_-]{0,63}$/u;
export const COLLABORATION_DISPLAY_NAME_MAX_LENGTH = 64;

export function isCollaborationRoleName(value: unknown): value is string {
  return typeof value === 'string' && ROLE_NAME.test(value);
}

export function isCollaborationDisplayName(value: unknown): value is string {
  return typeof value === 'string' && value.length <= COLLABORATION_DISPLAY_NAME_MAX_LENGTH
    && Boolean(value.trim()) && !/\p{Cc}/u.test(value);
}

/** Preserve the exact role key in message text and drafts without embedding role settings. */
export function collaborationAgentMentionText(role: string, displayName = role): string {
  const label = displayName.replace(/[[\]\\]/gu, '\\$&');
  return `[@${label}](agent://${role})`;
}

export function parseCollaborationAgentMentions(content: string) {
  const mentions: Array<{ role: string; displayName: string; start: number; end: number }> = [];
  const pattern = /\[@((?:[^\\[\]\p{Cc}]|\\[\\[\]]){1,64})\]\(agent:\/\/([a-z][a-z0-9_-]{0,63})\)/gu;
  for (const match of content.matchAll(pattern)) {
    const displayName = match[1].replace(/\\([\\[\]])/gu, '$1');
    if (!isCollaborationDisplayName(displayName)) continue;
    mentions.push({ role: match[2], displayName, start: match.index, end: match.index + match[0].length });
  }
  return mentions;
}
