import type { ThreadMenuState } from '../thread-menu/useThreadMenu.js';
import { Button, useListChangeLayout } from '@setsuna-desktop/renderer-ui';
import type { RuntimeThreadSummary, WorkspaceProject } from '@setsuna-desktop/contracts';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { SidebarThreadRow } from './SidebarThreadRow.js';
import { useSidebarOrder } from './SidebarOrderProvider.js';
import { useSidebarReorder, type SidebarReorder } from './useSidebarReorder.js';
import { compareThreadActivity, listSidebarThreads } from './useThreadGroups.js';

const PROJECT_CONVERSATION_BATCH_SIZE = 5;
const GLOBAL_CONVERSATION_BATCH_SIZE = 20;

export function minimumSidebarVisibleCount<T extends { id: string }>(
  items: T[],
  batchSize: number,
  pinnedIds: Array<string | null | undefined>,
): number {
  return pinnedIds.reduce((minimum, id) => {
    if (!id) return minimum;
    const index = items.findIndex((item) => item.id === id);
    return index < 0 ? minimum : Math.max(minimum, index + 1);
  }, batchSize);
}

export function nextSidebarVisibleCount(
  expandedVisibleCount: number,
  minimumVisibleCount: number,
  batchSize: number,
  totalCount: number,
): number {
  return Math.min(Math.max(expandedVisibleCount, minimumVisibleCount) + batchSize, totalCount);
}

type ThreadListProps = {
  menuThreadId: string | null;
  runningThreadId?: string | null;
  selectedThreadId?: string | null;
  onArchive: (thread: RuntimeThreadSummary) => void;
  threadMenu: ThreadMenuState;
  onOpenInNewWindow: (threadId: string) => void;
  onRename: (thread: RuntimeThreadSummary) => void;
  onSelect: (threadId: string) => void;
  onToggleMenu: (threadId: string) => void;
  onTogglePin: (thread: RuntimeThreadSummary) => void;
};

type GroupThreadListProps = ThreadListProps & {
  project?: WorkspaceProject;
  threads: RuntimeThreadSummary[];
  variant: 'global' | 'project';
};

export function SidebarThreadList({ threads, project, variant, ...rowProps }: GroupThreadListProps) {
  // Creation time remains the default until this group is manually reordered.
  const defaultThreads = useMemo(() => [...threads].sort((left, right) => right.createdAt.localeCompare(left.createdAt)), [threads]);
  const scope = variant === 'project' ? `threads:project:${project?.id ?? ''}` : `threads:${variant}`;
  const order = useSidebarOrder(scope, defaultThreads);
  const reorder = useSidebarReorder(order.items.map((thread) => thread.id), order.move);
  return <SidebarThreadRows {...rowProps} project={project} variant={variant} threads={order.items} reorder={reorder} />;
}

export function RecentSidebarThreadList({ globalThreads, threadsByProjectId, projects, pinnedThreadIds, scrollRoot, ...rowProps }: ThreadListProps & {
  globalThreads: RuntimeThreadSummary[];
  threadsByProjectId: Map<string, RuntimeThreadSummary[]>;
  projects: WorkspaceProject[];
  pinnedThreadIds: ReadonlySet<string>;
  scrollRoot: RefObject<HTMLDivElement>;
}) {
  const { t } = useI18n();
  const projectsById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects]);
  const threads = useMemo(
    () => listSidebarThreads(projects, threadsByProjectId, globalThreads).sort((a, b) => {
      const pinOrder = Number(pinnedThreadIds.has(b.id)) - Number(pinnedThreadIds.has(a.id));
      return pinOrder || compareThreadActivity(a, b);
    }),
    [globalThreads, pinnedThreadIds, projects, threadsByProjectId],
  );
  if (!threads.length) return <div className="desktop-agent-sidebar__empty">{t('sidebar.emptyGlobalChats')}</div>;
  return <SidebarThreadRows {...rowProps} variant="recent" threads={threads}
    projectsById={projectsById} pinnedThreadIds={pinnedThreadIds} scrollRoot={scrollRoot} />;
}

function SidebarThreadRows({
  menuThreadId, project, projectsById, pinnedThreadIds, runningThreadId, selectedThreadId, threads, variant, reorder, scrollRoot, ...actions
}: Omit<GroupThreadListProps, 'variant'> & {
  variant: GroupThreadListProps['variant'] | 'recent';
  projectsById?: ReadonlyMap<string, WorkspaceProject>;
  pinnedThreadIds?: ReadonlySet<string>;
  reorder?: SidebarReorder;
  scrollRoot?: RefObject<HTMLDivElement>;
}) {
  const { t } = useI18n();
  const listRef = useRef<HTMLDivElement>(null);
  const rootRef = reorder?.rootRef ?? listRef;
  const batchSize = variant === 'project' ? PROJECT_CONVERSATION_BATCH_SIZE : GLOBAL_CONVERSATION_BATCH_SIZE;
  const minimumVisibleCount = minimumSidebarVisibleCount(
    threads,
    batchSize,
    [selectedThreadId, runningThreadId, menuThreadId],
  );
  const [expansion, setExpansion] = useState({ variant, visibleCount: batchSize });
  const expandedVisibleCount = expansion.variant === variant ? expansion.visibleCount : batchSize;
  const visibleCount = Math.max(expandedVisibleCount, minimumVisibleCount);
  const visibleThreads = threads.slice(0, visibleCount);
  const remainingCount = threads.length - visibleThreads.length;
  const nextCount = nextSidebarVisibleCount(expandedVisibleCount, minimumVisibleCount, batchSize, threads.length);
  const showMore = useCallback(() => setExpansion({ variant, visibleCount: nextCount }), [nextCount, variant]);
  // 时间列表随活动变化平移；手动排序已有拖动动画，只为增删行播放过渡。
  const manualOrder = Boolean(reorder);
  const changeKey = useMemo(() => {
    const ids = threads.map((thread) => thread.id);
    return (manualOrder ? ids.sort() : ids).join('\n');
  }, [manualOrder, threads]);
  useListChangeLayout(rootRef, {
    layoutKey: visibleThreads.map((thread) => thread.id).join('\n'),
    changeKey,
    enabled: !reorder?.dragging,
  });

  return (
    <div ref={rootRef} className="sidebar-reorder-list app-sidebar__list">
      {visibleThreads.map((thread) => (
        <SidebarThreadRow
          key={thread.id}
          {...actions}
          menuOpen={menuThreadId === thread.id}
          pinned={pinnedThreadIds?.has(thread.id)}
          project={project ?? (thread.projectId ? projectsById?.get(thread.projectId) : undefined)}
          running={runningThreadId === thread.id}
          selected={selectedThreadId === thread.id}
          thread={thread}
          reorder={reorder}
          variant={variant}
        />
      ))}
      {remainingCount > 0 && (scrollRoot ? <ScrollLoadMore root={scrollRoot} onLoadMore={showMore} /> : (
        <Button variant="ghost"
          className="desktop-agent-thread-list__show-more"
          type="button"
          aria-label={t('sidebar.showMoreLabel', { count: Math.min(batchSize, remainingCount) })}
          onClick={showMore}
        >
          {t('sidebar.showMore')}
        </Button>
      ))}
    </div>
  );
}

function ScrollLoadMore({ root, onLoadMore }: { root: RefObject<HTMLDivElement>; onLoadMore(): void }) {
  const marker = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!root.current || !marker.current) return;
    let active = true;
    const observer = new IntersectionObserver((entries) => {
      if (active && entries.some((entry) => entry.isIntersecting)) {
        active = false;
        onLoadMore();
      }
    }, { root: root.current, rootMargin: '0px 0px 96px 0px' });
    observer.observe(marker.current);
    // 每批显示后重新观察末尾，高窗口里列表尚未填满时也能继续加载。
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [onLoadMore, root]);
  return <div ref={marker} className="desktop-agent-thread-list__page-end" aria-hidden="true" />;
}
