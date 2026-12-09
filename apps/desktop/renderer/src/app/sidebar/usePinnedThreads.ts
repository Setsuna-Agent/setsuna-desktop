import type { RuntimeThreadSummary, WorkspaceProject } from '@setsuna-desktop/contracts';
import { useCallback, useMemo } from 'react';
import { useStoredSidebarIds } from './useStoredSidebarIds.js';
import { listSidebarThreads } from './useThreadGroups.js';

export const PINNED_THREADS_STORAGE_KEY = 'setsuna-pinned-threads-v1';

export function usePinnedThreads(
  projects: WorkspaceProject[],
  threadsByProjectId: Map<string, RuntimeThreadSummary[]>,
  globalThreads: RuntimeThreadSummary[],
) {
  const { ids: pinnedThreadIds, toggle } = useStoredSidebarIds(PINNED_THREADS_STORAGE_KEY, 'sidebar.pinSaveFailed');
  const togglePinnedThread = useCallback((thread: RuntimeThreadSummary) => toggle(thread.id), [toggle]);

  const pinnedThreads = useMemo(() => {
    const availableThreads = new Map(listSidebarThreads(projects, threadsByProjectId, globalThreads)
      .map((thread) => [thread.id, thread]));
    // Only project the current sidebar snapshot. Do not discard saved IDs while
    // threads are loading; pinning never changes a conversation's projectId.
    return [...pinnedThreadIds].flatMap((id) => {
      const thread = availableThreads.get(id);
      return thread ? [thread] : [];
    });
  }, [globalThreads, pinnedThreadIds, projects, threadsByProjectId]);

  return { pinnedThreadIds, pinnedThreads, togglePinnedThread };
}

export type PinnedThreadsState = ReturnType<typeof usePinnedThreads>;
