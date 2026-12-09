import type { RuntimeThreadSummary, WorkspaceProject } from '@setsuna-desktop/contracts';
import { useMemo } from 'react';
import { isPrimaryConversationThread } from '../../services/runtime-client/runtimeThreadRelations.js';

export function useThreadGroups(threads: RuntimeThreadSummary[]) {
  return useMemo(() => {
    // 子代理 child 线程不属于主对话，永远不进入侧栏分组。
    const primaryThreads = threads.filter(isPrimaryConversationThread);
    const globalThreads = primaryThreads.filter((thread) => !thread.projectId);
    const threadsByProjectId = new Map<string, RuntimeThreadSummary[]>();
    for (const thread of primaryThreads) {
      if (!thread.projectId) continue;
      const list = threadsByProjectId.get(thread.projectId) ?? [];
      list.push(thread);
      threadsByProjectId.set(thread.projectId, list);
    }
    return { globalThreads, threadsByProjectId };
  }, [threads]);
}

export function listSidebarThreads(
  projects: readonly WorkspaceProject[],
  threadsByProjectId: ReadonlyMap<string, RuntimeThreadSummary[]>,
  globalThreads: readonly RuntimeThreadSummary[] = [],
): RuntimeThreadSummary[] {
  return [
    ...globalThreads,
    ...projects.flatMap((project) => threadsByProjectId.get(project.id) ?? []),
  ].filter((thread) => !thread.archived);
}

export function compareThreadActivity(a: RuntimeThreadSummary, b: RuntimeThreadSummary): number {
  return b.updatedAt.localeCompare(a.updatedAt)
    || b.createdAt.localeCompare(a.createdAt)
    || a.id.localeCompare(b.id);
}

export function mostRecentChatProjectId(
  projects: readonly WorkspaceProject[],
  threadsByProjectId: ReadonlyMap<string, RuntimeThreadSummary[]>,
): string | undefined {
  let latest: RuntimeThreadSummary | undefined;
  for (const thread of listSidebarThreads(projects, threadsByProjectId)) {
    if (!latest || compareThreadActivity(thread, latest) < 0) latest = thread;
  }
  return latest?.projectId;
}
