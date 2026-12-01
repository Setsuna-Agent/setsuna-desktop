import type { RuntimeToolRun } from '@setsuna-desktop/contracts';
import { useMemo } from 'react';
import {
  collaborationAgentIdentity, readCollaborationSpawnResult,
  useCollaborationFeatureNavigation, useCollaborationFeatureState,
  type CollaborationDispatchApprovalRun, type CollaborationSpawnResult,
} from '../../../composition/CollaborationFeatureBoundary.js';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { useChatThreadId } from '../conversation/ChatThreadProvider.js';
import { useChatAgentRoles } from '../mentions/useChatAgentMentions.js';
import { collaborationDispatchMembers } from './collaborationDispatchGroups.js';
import { concisePreview } from './runtimeToolRunPresentationUtils.js';

const decisionLabels = {
  approved: 'toolRun.collaboration.approved',
  rejected: 'toolRun.status.rejected',
  cancelled: 'toolRun.status.cancelled',
} as const;

export function useCollaborationDispatchMembers(run: CollaborationDispatchApprovalRun, peers: readonly RuntimeToolRun[]) {
  const { t } = useI18n();
  const threadId = useChatThreadId();
  const { state } = useCollaborationFeatureState(threadId);
  const navigation = useCollaborationFeatureNavigation();
  const approvalStatus = run.approvalStatus ?? (run.status === 'rejected' || run.status === 'cancelled' ? run.status : undefined);
  const approved = approvalStatus === 'approved';
  const decisionLabel = approvalStatus && approvalStatus !== 'pending' ? t(decisionLabels[approvalStatus]) : undefined;
  const members = useMemo(() => collaborationDispatchMembers(run), [run]);
  const executions = useMemo(() => {
    const results = new Map<string, { spawn?: CollaborationSpawnResult; error?: string }>();
    if (!approved) return results;
    for (const peer of peers) {
      if (peer.status === 'error') {
        results.set(peer.id, { error: concisePreview(peer.resultPreview ?? '') });
      } else if (peer.name === 'spawn_agent' && !peer.plugin && peer.data) {
        results.set(peer.id, { spawn: readCollaborationSpawnResult(peer.data) });
      }
    }
    return results;
  }, [approved, peers]);
  const roles = useChatAgentRoles(members.some((member) => member.toolName === 'spawn_agent' && !executions.get(member.toolCallId)?.spawn));
  // Later children must not rename a past request, even when its proposed agents never started.
  const assignedNames = state.tasks.filter((task) => !run.startedAt || task.createdAt < run.startedAt)
    .map((task) => task.identity.displayName);
  return members.map(({ target, toolName, toolCallId, task }) => {
    const { spawn, error } = executions.get(toolCallId) ?? {};
    const childId = 'thread_id' in target ? target.thread_id : spawn?.childThreadId;
    // Forks can display a historical identity, but may only open children of their current parent.
    const child = childId && (!spawn || spawn.parentThreadId === threadId)
      ? state.tasks.find((candidate) => candidate.childThreadId === childId) : undefined;
    let identity = child?.identity ?? spawn?.identity;
    if (!identity && 'role' in target && target.role) {
      const role = roles.find(({ name }) => name === target.role);
      identity = { ...collaborationAgentIdentity(role ?? { name: target.role }, target.name, assignedNames, toolCallId), avatar: role?.avatar };
    }
    if (toolName === 'spawn_agent' && identity) assignedNames.push(identity.displayName);
    const requestKey = toolName === 'spawn_agent' ? 'toolRun.collaboration.requestJoin' : 'toolRun.collaboration.requestResume';
    return {
      toolCallId, task, error,
      request: decisionLabel ?? t(requestKey),
      identity: identity ?? { displayName: t('toolRun.collaboration.agent'), avatarSeed: toolCallId },
      openTask: approved && child && threadId && navigation ? () => navigation.openTask(threadId, child) : undefined,
    };
  });
}
