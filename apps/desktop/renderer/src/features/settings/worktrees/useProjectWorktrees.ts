import type { DesktopRuntimeClient, WorkspaceWorktree, WorkspaceWorktreeArchive } from '@setsuna-desktop/contracts';
import { useToast } from '@setsuna-desktop/renderer-ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useIdentityRequestGuard } from '../../../shared/hooks/useIdentityRequestGuard.js';

export type ProjectWorktreeClient = Pick<DesktopRuntimeClient,
  'createProjectWorktree' | 'getWorkspaceStatus' | 'listProjectWorktrees' | 'removeProjectWorktree'
  | 'listProjectWorktreeArchives' | 'restoreProjectWorktree'>;

type Inventory = { worktrees: WorkspaceWorktree[]; archives: WorkspaceWorktreeArchive[]; canCreate: boolean };
type Operation = 'create' | 'remove' | 'restore' | 'chat';

export function useProjectWorktrees(client: ProjectWorktreeClient, projectId: string, flushSettings: () => Promise<boolean>) {
  const toast = useToast();
  const requests = useIdentityRequestGuard(projectId);
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const [loading, setLoading] = useState(true);
  const [operation, setOperation] = useState<Operation | null>(null);
  const running = useRef(false);

  const refresh = useCallback(async () => {
    const isCurrent = requests.begin();
    setLoading(true);
    try {
      const [worktrees, archives, status] = await Promise.all([
        client.listProjectWorktrees(projectId),
        client.listProjectWorktreeArchives(projectId),
        client.getWorkspaceStatus({ projectId }),
      ]);
      if (isCurrent()) setInventory({ worktrees, archives, canCreate: Boolean(status.gitRoot && status.exists && status.readable) });
    } catch (error) {
      if (isCurrent()) toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [client, projectId, requests, toast]);
  useEffect(() => { void refresh(); }, [refresh]);

  const mutate = async (kind: Operation, action: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    setOperation(kind);
    try {
      // Checkout mutations consume the project's scripts and rules in the runtime.
      if (kind !== 'chat' && !await flushSettings()) return;
      await action();
      if (kind !== 'chat') await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      running.current = false;
      setOperation(null);
    }
  };

  return {
    inventory, busy: loading || operation !== null, creating: operation === 'create', refresh,
    create: () => mutate('create', () => client.createProjectWorktree(projectId)),
    remove: (id: string) => mutate('remove', () => client.removeProjectWorktree(projectId, id)),
    restore: (id: string) => mutate('restore', () => client.restoreProjectWorktree(projectId, id)),
    startChat: (open: () => Promise<void>) => mutate('chat', open),
  };
}

export type ProjectWorktreeInventory = ReturnType<typeof useProjectWorktrees>;
