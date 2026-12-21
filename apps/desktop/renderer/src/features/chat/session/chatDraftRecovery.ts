import { APP_BUILDER_PLUGIN_ID, parsePluginMentions, type RuntimeSkillReference, type WorkspaceWorktree } from '@setsuna-desktop/contracts';
import { readSessionRecord } from '../../../shared/preferences/sessionStorage.js';
import type { ChatComposerTargetIdentity } from './chatComposerIdentity.js';
import { normalizeWorkspaceDraftReferences, type WorkspaceDraftReference } from './chatDraftReferences.js';

export type ChatStarterLocationChoice = 'local' | 'worktree' | WorkspaceWorktree;
export type SavedChatDraft = {
  draft: string;
  /** Restore this draft only when its own history entry is selected. */
  prefilled?: boolean;
  skillReferences: RuntimeSkillReference[];
  workspaceReferences: WorkspaceDraftReference[];
  starterLocation?: ChatStarterLocationChoice;
};

export function readChatDraft(windowKey: string | null, identity: ChatComposerTargetIdentity): SavedChatDraft {
  const value = readSessionRecord(windowKey, 'draft', identity) as Partial<SavedChatDraft> | null;
  if (!value || typeof value.draft !== 'string') return { draft: '', skillReferences: [], workspaceReferences: [] };
  const draft = value.draft;
  const prefilled = identity.startsWith('new-thread-draft:') &&
    (typeof value.prefilled === 'boolean' ? value.prefilled : isLegacyAppPrefill(draft));
  const skillReferences = Array.isArray(value.skillReferences) ? value.skillReferences.filter((reference) =>
    reference && typeof reference.skillId === 'string' && reference.skillId.length > 0
    && Number.isInteger(reference.start) && Number.isInteger(reference.end)
    && reference.start >= 0 && reference.end > reference.start && reference.end <= draft.length,
  ).map(({ skillId, start, end }) => ({ skillId, start, end })) : [];
  return { draft, prefilled, skillReferences, workspaceReferences: normalizeWorkspaceDraftReferences(draft, value.workspaceReferences),
    starterLocation: restoreStarterLocation(value.starterLocation) };
}

// Old templates changed names and translations but always started with the same builder reference.
function isLegacyAppPrefill(draft: string): boolean {
  const [first] = parsePluginMentions(draft);
  return first?.start === 0 && first.pluginId === APP_BUILDER_PLUGIN_ID && !first.contributionId;
}

function restoreStarterLocation(value: SavedChatDraft['starterLocation']): ChatStarterLocationChoice | undefined {
  if (value === 'worktree' || value === 'local') return value;
  if (value && typeof value === 'object' && typeof value.id === 'string' && value.id
    && typeof value.path === 'string' && typeof value.gitRoot === 'string' && typeof value.head === 'string'
    && (value.branch === undefined || typeof value.branch === 'string') && typeof value.canRemove === 'boolean') return value;
}
