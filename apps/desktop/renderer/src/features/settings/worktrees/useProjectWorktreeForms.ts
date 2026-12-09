import type { DesktopRuntimeClient, WorkspaceWorktreeEnvironment, WorkspaceWorktreeSettings, WorktreeSettingState } from '@setsuna-desktop/contracts';
import { useCallback } from 'react';
import { useWorktreeForm } from './useWorktreeForm.js';

export type WorktreeFormClient = Pick<DesktopRuntimeClient,
  'getProjectWorktreeSettings' | 'saveProjectWorktreeSettings' | 'getProjectWorktreeEnvironment' | 'saveProjectWorktreeEnvironment'>;

export function useProjectWorktreeForms(client: WorktreeFormClient, projectId: string) {
  const readPolicy = useCallback(() => client.getProjectWorktreeSettings(projectId), [client, projectId]);
  const writePolicy = useCallback((input: WorktreeSettingState<WorkspaceWorktreeSettings>) =>
    client.saveProjectWorktreeSettings(projectId, input), [client, projectId]);
  const policy = useWorktreeForm(`worktree-policy:${projectId}`, readPolicy, writePolicy);

  const readEnvironment = useCallback(() => client.getProjectWorktreeEnvironment(projectId), [client, projectId]);
  const writeEnvironment = useCallback((input: WorktreeSettingState<WorkspaceWorktreeEnvironment>) =>
    client.saveProjectWorktreeEnvironment(projectId, input), [client, projectId]);
  const environment = useWorktreeForm(`worktree-environment:${projectId}`, readEnvironment, writeEnvironment);

  async function flush() {
    // A previous visit may still be saving while the newly mounted fields load.
    const results = await Promise.all([policy.flush(), environment.flush()]);
    return results.every(Boolean);
  }
  return { policy: policy.form, environment: environment.form, flush };
}
