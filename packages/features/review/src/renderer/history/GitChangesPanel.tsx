import { Button, DiffViewControls, RefreshIcon } from '@setsuna-desktop/renderer-ui';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { DesktopDiffFile, DesktopGitChangedFile, DesktopGitCommit, DesktopGitRef, DesktopReviewState } from '../../contracts/index.js';
import { useReviewRendererHost } from '../host.js';
import { useReviewCommentSnapshot } from '../hooks/useReviewCommentSnapshot.js';
import { useWorkspaceGitCommitDialog } from '../git/WorkspaceGitCommitDialog.js';
import { GitCommitMessageEditor } from '../git/GitCommitMessageEditor.js';
import { ReviewIconButton } from '../primitives.js';
import { ReviewChangeCounts } from '../ReviewChangeCounts.js';
import { canPreviewReviewTextFile, ReviewFileViewControls, type ReviewFileViewMode } from '../ReviewFileDocument.js';
import type { DesktopReviewDiffLayout, ReviewPathContext } from '../review-types.js';
import { GitChangesFiles, type GitChangesFileGroup } from './GitChangesFiles.js';
import { GitChangesFileNavigation } from './GitChangesFileNavigation.js';
import { GitChangesCommitComposer } from './GitChangesCommitComposer.js';
import { GitChangesMenu } from './GitChangesMenu.js';
import { GitChangesBreadcrumb } from './GitChangesBreadcrumb.js';
import { GitChangesSplit } from './GitChangesSplit.js';
import { GitHistoryDiff, type GitHistoryFileActions } from './GitHistoryDiff.js';
import { GitHistoryGraph } from './GitHistoryGraph.js';
import { GitConflictHistory } from './GitConflictHistory.js';
import { GitHistorySplit } from './GitHistorySplit.js';
import { useGitCommitDetails, useGitCommitFile } from './useGitCommit.js';
import { useGitHistory } from './useGitHistory.js';
import { useGitFileActions } from './useGitFileActions.js';

const EMPTY_COMMITS: DesktopGitCommit[] = [];
const EMPTY_REFS: DesktopGitRef[] = [];
const EMPTY_FILES: DesktopDiffFile[] = [];

export type GitChangesPanelProps = {
  workspaceRoot: string;
  sourceRootPicker?: ReactNode;
  editingMessage?: boolean;
  reviewState: DesktopReviewState | null;
  reviewError: string | null;
  reviewLoading: boolean;
  onRefresh: () => void;
  actions: GitHistoryFileActions;
};

/** Remount only when the workspace changes; browsing commits never changes checkout. */
export function GitChangesPanel(props: GitChangesPanelProps) {
  return <GitChangesWorkspace key={props.workspaceRoot} {...props} />;
}

function GitChangesWorkspace({ workspaceRoot, sourceRootPicker, editingMessage = false, reviewState: latestReviewState, reviewError, reviewLoading, onRefresh, actions }: GitChangesPanelProps) {
  const { bridge, translate: t, ui: { ConflictTaskProgress } } = useReviewRendererHost();
  const { composer, messageEditor, conflictTasks, conflictOpenRequest } = useWorkspaceGitCommitDialog();
  const showMessageEditor = editingMessage && Boolean(messageEditor);
  const history = useGitHistory(workspaceRoot, latestReviewState);
  const fileActions = useGitFileActions(workspaceRoot, onRefresh);
  const [selectedOid, setSelectedOid] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [worktreeSelection, setWorktreeSelection] = useState<{ source: 'staged' | 'unstaged'; path: string | null } | null>(null);
  const { snapshot: reviewState, retainSnapshot } = useReviewCommentSnapshot(
    latestReviewState, JSON.stringify([selectedOid, worktreeSelection?.source, worktreeSelection?.path]),
  );
  const [detailOpen, setDetailOpen] = useState(true);
  const [navigationCollapsed, setNavigationCollapsed] = useState(false);
  const [diffLayout, setDiffLayout] = useState<DesktopReviewDiffLayout>('unified');
  const [lineWrap, setLineWrap] = useState(true);
  const [fileView, setFileView] = useState<ReviewFileViewMode>('source');
  const [compact, setCompact] = useState(false);
  // Opening a panel must not replay a progress request from before it mounted.
  const lastOpenedConflictId = useRef(conflictOpenRequest);
  const [selectedConflictId, setSelectedConflictId] = useState<string | null>(null);
  const conflictTask = conflictTasks.find((task) => task.turnId === selectedConflictId);
  useEffect(() => {
    if (!conflictOpenRequest || lastOpenedConflictId.current === conflictOpenRequest) return;
    const requestedTask = conflictTasks.find((task) => task.turnId === conflictOpenRequest);
    if (!requestedTask) return;
    lastOpenedConflictId.current = conflictOpenRequest;
    if (!requestedTask.archived) {
      setSelectedConflictId(requestedTask.turnId); setDetailOpen(true); setSelectedOid(null);
    }
  }, [conflictOpenRequest, conflictTasks]);
  const details = useGitCommitDetails(workspaceRoot, selectedOid);
  const commitFile = details.data?.files.find((file) => file.path === selectedPath) ?? details.data?.files[0] ?? null;
  const diff = useGitCommitFile(workspaceRoot, selectedOid, commitFile);
  // Follow the same staged-then-unstaged order as the file list, including async loads.
  const source = worktreeSelection?.source ?? (reviewState?.stagedSummary?.files.length ? 'staged' : 'unstaged');
  const worktreeFiles = source === 'staged' ? reviewState?.stagedSummary?.files : reviewState?.unstagedSummary?.files;
  const worktreeFile = worktreeFiles?.find((file) => file.path === worktreeSelection?.path) ?? worktreeFiles?.[0] ?? null;
  const worktreePath = worktreeSelection?.path === null ? null : worktreeFile?.path;
  const files = useMemo(() => {
    if (selectedOid) return diff.data ? [diff.data] : EMPTY_FILES;
    if (worktreePath === null) return worktreeFiles ?? EMPTY_FILES;
    return worktreeFile ? [worktreeFile] : EMPTY_FILES;
  }, [diff.data, selectedOid, worktreeFile, worktreeFiles, worktreePath]);
  const page = history.page;
  const refs = page?.refs ?? EMPTY_REFS;
  const selectCommit = useCallback((oid: string) => {
    setSelectedConflictId(null);
    setSelectedOid(oid);
    setSelectedPath(null);
    setDetailOpen(true);
  }, []);
  const selectRef = useCallback((ref: DesktopGitRef) => {
    history.selectRef(ref.name);
    selectCommit(ref.oid);
  }, [history.selectRef, selectCommit]);
  const closeDetail = useCallback(() => { setDetailOpen(false); setNavigationCollapsed(false); }, []);
  const selectFile = useCallback((group: string, selectedFile: DesktopGitChangedFile) => {
    setSelectedConflictId(null);
    if (group === 'commit') setSelectedPath(selectedFile.path);
    else if (group === 'staged' || group === 'unstaged') setWorktreeSelection({ source: group, path: selectedFile.path });
    setDetailOpen(true);
  }, []);
  const pathContext = useMemo<ReviewPathContext>(() => ({
    workspaceRoot,
    gitRoot: page?.gitRoot ?? reviewState?.gitRoot,
    source: selectedOid ? 'commit' : source,
    ...(details.data ? { revisions: { before: details.data.baseOid, after: details.data.commit.oid } } : {}),
  }), [details.data, page?.gitRoot, reviewState?.gitRoot, selectedOid, source, workspaceRoot]);
  const groups: GitChangesFileGroup[] = selectedOid
    ? [{
      id: 'commit',
      label: details.data?.commit.subject || page?.commits.find((commit) => commit.oid === selectedOid)?.subject || t('feature.review.history.loading'),
      description: selectedOid.slice(0, 8),
      files: details.data?.files ?? [],
    }]
    : [
      { id: 'staged', label: t('feature.review.history.staged'), files: reviewState?.stagedSummary?.files ?? [] },
      { id: 'unstaged', label: t('feature.review.history.changes'), files: reviewState?.unstagedSummary?.files ?? [] },
    ];
  const refreshing = history.loading || reviewLoading;
  const refresh = () => { fileActions.clearError(); onRefresh(); history.refresh(); };
  const retryDiff = () => { if (details.error) details.retry(); else if (selectedOid) diff.retry(); else refresh(); };
  const emptyRepository = page && !page.gitRoot;
  const compactNavigation = !showMessageEditor && !conflictTask && (navigationCollapsed || (compact && detailOpen));
  const selectedFileKey = selectedOid ? 'commit:' + commitFile?.path : worktreePath ? source + ':' + worktreePath : null;
  const showingDiff = !showMessageEditor && !conflictTask;
  const selectedFile = selectedOid ? commitFile : worktreePath ? worktreeFile : null;
  const headerFile = showingDiff ? selectedFile : null;
  const hasTextPreview = showingDiff && files.some((file) => canPreviewReviewTextFile(file, pathContext));
  const toggleNavigation = () => {
    // Closing a group preview's sidebar selects its first file for previous/next navigation.
    if (!compactNavigation && worktreePath === null && !selectedOid && worktreeFile) selectFile(source, worktreeFile);
    setNavigationCollapsed(!compactNavigation);
    setDetailOpen(!(compact && compactNavigation));
  };

  if (!bridge) return <div className="git-history-status">{t('feature.review.git.unsupported')}</div>;
  if (emptyRepository) return (
    <section className="desktop-review-panel git-changes-panel" aria-label={t('feature.review.history.title')}>
      {sourceRootPicker ? <header className="desktop-review-panel__toolbar sd-panel-toolbar">
        <div className="sd-panel-toolbar__surface">{sourceRootPicker}</div>
      </header> : null}
      <div className="git-history-status">{t('feature.review.history.noGit')}</div>
    </section>
  );

  return (
    <section className="desktop-review-panel git-changes-panel" aria-label={t('feature.review.history.title')}>
      <header className="git-changes-toolbar sd-panel-toolbar">
        {showingDiff && detailOpen ? <ReviewIconButton className="git-changes-toolbar__back app-shell-icon-control"
          label={t('feature.review.history.back')} onClick={closeDetail}><ArrowLeft size={15} /></ReviewIconButton> : null}
        {sourceRootPicker || headerFile ? <div className="git-changes-toolbar__path sd-panel-toolbar__surface sd-panel-toolbar__path">
          {sourceRootPicker}
          {sourceRootPicker && headerFile ? <ChevronRight className="git-changes-toolbar__path-separator" aria-hidden="true" size={12} /> : null}
          {headerFile ? <>
            <GitChangesBreadcrumb key={`${selectedOid ?? source}:${headerFile.path}`} file={headerFile}
              files={selectedOid ? details.data?.files ?? EMPTY_FILES : worktreeFiles ?? EMPTY_FILES}
              onSelect={(file) => selectFile(selectedOid ? 'commit' : source, file)} />
            {!files[0]?.contentKind ? <ReviewChangeCounts additions={headerFile.additions} deletions={headerFile.deletions} /> : null}
          </> : null}
        </div> : null}
        <div className="sd-panel-toolbar__surface sd-panel-toolbar__actions">
          {hasTextPreview ? <ReviewFileViewControls mode={fileView} onChange={setFileView} /> : null}
          <div className="sd-panel-toolbar__group">
            <ReviewIconButton tooltip className="app-shell-icon-control" label={t('feature.review.workspace.refresh')}
              onClick={refresh} disabled={refreshing} aria-busy={refreshing}><RefreshIcon size={13} /></ReviewIconButton>
            <GitChangesMenu refs={refs} selectedRef={history.selectedRef} busy={fileActions.busy}
              currentBranch={page?.currentBranch ?? reviewState?.currentBranch ?? null}
              onSelectRef={selectRef} onSelectHead={() => {
                history.selectRef('');
                if (page?.head) selectCommit(page.head);
              }} />
          </div>
        </div>
      </header>
      <GitChangesSplit detailOpen={detailOpen} editingMessage={showMessageEditor} navigationCollapsed={compactNavigation}
        onCompactChange={setCompact} navigation={
        <nav className="git-changes-nav" aria-label={t('feature.review.history.title')}>
          <GitChangesCommitComposer blocked={fileActions.busy} />
          {selectedOid ? <div className="git-changes-nav__workspace">
            <Button variant="ghost" type="button" aria-pressed={!selectedOid} onClick={() => { setSelectedOid(null); setDetailOpen(false); }}>
              <ArrowLeft size={13} /><span>{t('feature.review.history.workspace')}</span>
            </Button>
          </div> : null}
          <GitHistorySplit
            files={(
              <GitChangesFiles
                groups={groups}
                pathContext={pathContext}
                selectedKey={selectedFileKey}
                loading={selectedOid ? details.loading : reviewLoading}
                error={selectedOid ? details.error : fileActions.error ?? reviewError}
                busy={fileActions.busy || Boolean(composer?.busy)}
                onOpen={actions.onOpenProjectFile}
                onOpenGroup={(group) => {
                  if (group !== 'staged' && group !== 'unstaged') return;
                  setSelectedConflictId(null);
                  setWorktreeSelection({ source: group, path: null });
                  setDetailOpen(true);
                }}
                onAction={async (action, selectedFiles) => {
                  if (composer?.busy || !await fileActions.run(action, selectedFiles)) return;
                  setWorktreeSelection((current) => {
                    if (!current || current.path === null || !selectedFiles.some((entry) => entry.path === current.path)) return current;
                    return action === 'discard' ? null : { path: current.path, source: action === 'stage' ? 'staged' : 'unstaged' };
                  });
                }}
                onRetry={selectedOid ? details.retry : refresh}
                onSelect={selectFile}
              />
            )}
            conflicts={conflictTasks.length ? <GitConflictHistory workspaceRoot={workspaceRoot} tasks={conflictTasks} selectedTurnId={selectedConflictId} onSelect={(turnId) => {
              setSelectedConflictId(turnId); setSelectedOid(null); setDetailOpen(Boolean(turnId));
            }} /> : null}
            graph={(
              <GitHistoryGraph
                workspaceRoot={workspaceRoot}
                commits={page?.commits ?? EMPTY_COMMITS}
                refs={refs}
                head={page?.head ?? null}
                selectedOid={selectedOid}
                loading={history.loading || history.loadingMore}
                hasMore={page?.nextSkip != null}
                error={history.error}
                onSelect={selectCommit}
                onSelectRef={selectRef}
                onLoadMore={() => void history.loadMore()}
                onRetry={history.refresh}
              />
            )}
          />
        </nav>
      } overlay={!showMessageEditor && !conflictTask ? <GitChangesFileNavigation
        key={selectedOid ?? 'worktree'} groups={groups} selectedKey={selectedFileKey} onSelect={selectFile}
        pathContext={pathContext} actions={actions}
        viewControls={<DiffViewControls
          layout={diffLayout} wrap={lineWrap} tooltipPlacement="top"
          disabled={!groups.some((group) => group.files.length > 0)}
          layoutLabel={t(diffLayout === 'split' ? 'feature.review.workspace.layout.split' : 'feature.review.workspace.layout.unified')}
          wrapLabel={t(lineWrap ? 'feature.review.workspace.wrap.on' : 'feature.review.workspace.wrap.off')}
          onLayoutChange={setDiffLayout} onWrapChange={setLineWrap}
        />}
        sidebarExpanded={!compactNavigation} onToggleSidebar={toggleNavigation}
      /> : null}>
        {showMessageEditor ? <GitCommitMessageEditor /> : conflictTask ? <ConflictTaskProgress
          key={conflictTask.turnId}
          {...conflictTask}
          workspaceRoot={workspaceRoot}
          onBack={() => { setSelectedConflictId(null); closeDetail(); }}
          onFinished={refresh}
          onOpenWorkspaceFile={actions.onOpenProjectFile}
        /> : <GitHistoryDiff
          files={files}
          retainSnapshot={selectedOid ? undefined : retainSnapshot}
          fileView={fileView}
          diffLayout={diffLayout}
          lineWrap={lineWrap}
          details={details.data}
          pathContext={pathContext}
          selectionKey={JSON.stringify([workspaceRoot, selectedOid ?? source, selectedOid ? commitFile?.path : worktreePath])}
          loading={selectedOid ? details.loading || diff.loading : reviewLoading && !files.length}
          error={selectedOid ? details.error ?? diff.error : reviewError}
          actions={actions}
          onRetry={retryDiff}
        />}
      </GitChangesSplit>
    </section>
  );
}
