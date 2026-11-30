import type { CollaborationAgentSummary } from '@setsuna-desktop/feature-collaboration/contracts';
import { useToast } from '@setsuna-desktop/renderer-ui';
import { useEffect, useSyncExternalStore } from 'react';
import { useCollaborationFeatureActions } from '../../../composition/CollaborationFeatureBoundary.js';

const EMPTY_AGENTS: readonly CollaborationAgentSummary[] = [];

export function useChatAgentMentions(open: boolean): readonly CollaborationAgentSummary[] {
  const { agentRoles, available } = useCollaborationFeatureActions();
  const toast = useToast();
  const agents = useSyncExternalStore(agentRoles.subscribe, agentRoles.snapshot, agentRoles.snapshot);

  useEffect(() => {
    if (!open || !available) return;
    let active = true;
    void agentRoles.load({ refresh: true }).catch((error: unknown) => {
      if (active) toast.error(error instanceof Error ? error.message : String(error));
    });
    return () => { active = false; };
  }, [agentRoles, available, open, toast]);

  return open && available ? agents ?? EMPTY_AGENTS : EMPTY_AGENTS;
}

export function useChatAgentAvatar(role: string) {
  const { agentRoles, available } = useCollaborationFeatureActions();
  const readAvatar = () => agentRoles.snapshot()?.find(({ name }) => name === role)?.avatar;
  const avatar = useSyncExternalStore(agentRoles.subscribe, readAvatar, readAvatar);

  useEffect(() => {
    // Existing references can display without a menu visit. A failed read keeps the generated avatar.
    if (available && agentRoles.snapshot() === undefined) void agentRoles.load().catch(() => undefined);
  }, [agentRoles, available]);

  return avatar;
}
