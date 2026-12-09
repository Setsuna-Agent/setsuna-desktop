import type { CreateThreadWorkspaceInput, WorkspaceWorktree } from '@setsuna-desktop/contracts';
import { useState } from 'react';
import { useIdentityRequestGuard } from '../../../shared/hooks/useIdentityRequestGuard.js';
import type { ChatStarterLocationDraft, ChatStarterLocationSelection } from '../conversation/ChatStarterWorkspace.js';
import type { ChatTurnActions } from './useChatTurnActions.js';

/** The choice belongs to this unsent chat; choosing it never creates a workspace. */
export function useChatStarterLocation({ identity, draftLocation, canCreateWorktree, hasThread, loadWorktrees, onLoadError, onSend }: {
  identity: string;
  draftLocation: ChatStarterLocationDraft;
  canCreateWorktree: boolean;
  hasThread: boolean;
  loadWorktrees?: () => Promise<WorkspaceWorktree[]>;
  onLoadError?: (error: string) => void;
  onSend: ChatTurnActions['sendInput'];
}) {
  const [loaded, setLoaded] = useState<{ identity: string; worktrees: WorkspaceWorktree[] } | null>(null);
  const [pendingIdentity, setPendingIdentity] = useState<string | null>(null);
  const requests = useIdentityRequestGuard(JSON.stringify([identity, canCreateWorktree, hasThread]));
  // Keep an explicit choice while Git status loads. Runtime validates it on first send.
  const value = hasThread ? 'local' : draftLocation.value;
  const workspaceInput: CreateThreadWorkspaceInput = typeof value === 'string'
    ? { workspaceMode: value } : { existingWorktreeId: value.id };
  const selection: ChatStarterLocationSelection = {
    value,
    canCreateWorktree,
    disabled: hasThread || pendingIdentity === identity,
    worktrees: canCreateWorktree && loaded?.identity === identity ? loaded.worktrees : typeof value === 'object' ? [value] : [],
    onOpen: () => {
      if (!canCreateWorktree || hasThread || !loadWorktrees) return;
      const isCurrent = requests.begin();
      void loadWorktrees().then((worktrees) => {
        if (isCurrent()) setLoaded({ identity, worktrees });
      }).catch((error: unknown) => {
        if (isCurrent()) onLoadError?.(error instanceof Error ? error.message : String(error));
      });
    },
    onChange: (next) => {
      if (!hasThread && pendingIdentity !== identity && (next === 'local' || canCreateWorktree)) {
        draftLocation.onChange(next);
      }
    },
  };
  const sendInput: ChatTurnActions['sendInput'] = async (input, options) => {
    if (hasThread) return onSend(input, options);
    if (pendingIdentity === identity) return false;
    setPendingIdentity(identity);
    try {
      return await onSend(input, { ...options, ...workspaceInput });
    } finally {
      // An earlier send must not unlock the picker of a different draft being submitted.
      setPendingIdentity((current) => current === identity ? null : current);
    }
  };
  return { selection, workspaceInput, sendInput };
}
