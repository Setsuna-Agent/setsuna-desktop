import { WorkspaceOverviewPanel } from './WorkspaceOverviewPanel.js';
import { FileTreeToggle, FileTreeSurface, FileTreeChildren, FileTreeRow, LineWrapToggle, ResizeHandle, TextField, Button, Dropdown, IconButton, type MenuProps } from '@setsuna-desktop/renderer-ui';

import {
  WORKSPACE_TEXT_FILE_EDIT_MAX_BYTES,
  getDocumentPreviewFormat,
  workspaceFileKey,
  workspaceTarget,
  type WorkspaceEntry,
  type WorkspaceEntryCreateInput,
  type WorkspaceEntrySearchItem,
  type WorkspaceFileRead,
  type WorkspaceProject,
  type RuntimeReviewFinding,
} from '@setsuna-desktop/contracts';
import type { DesktopReviewSource } from '@setsuna-desktop/feature-review/contracts';
import { isDesignDocumentPath } from '@setsuna-desktop/feature-design/contracts';
import { WorkspaceDesignFile } from '../../composition/design/DesignFeatureBoundary.js';
import { workspaceOpenWithMenu } from '../../composition/workspace-apps-feature-adapter.js';
import { Code2, Ellipsis, Eye, Folders, Search, WrapText } from 'lucide-react';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { GitChangesFeaturePanel, ReviewFeaturePanel } from '../../composition/review-feature-panel-adapter.js';
import { CodeFileView } from '../../shared/code/PierreCode.js';
import { readonlySelectedLines, type SourceLineRange } from '../../shared/code/fileLineSelection.js';
import { WorkspaceContentFind } from './WorkspaceContentFind.js';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { captureTextContextMenuTarget } from '../../shared/lib/textContextMenu.js';
import { EmptyState } from '../../shared/ui/primitives.js';
import {
  useWorkspaceCodeViewSurface,
  workspaceCodeViewLayout,
  workspaceCodeViewUnsafeCSS,
} from './editor/useWorkspaceCodeViewSurface.js';
import { WorkspaceCodeViewScrollbar } from './editor/WorkspaceCodeViewScrollbar.js';
import type { WorkspaceFileTreeState } from './hooks/useWorkspaceFileTree.js';
import { FILE_PREVIEW_MIN_WIDTH, useWorkspaceFilePanelLayout } from './hooks/useWorkspaceFilePanelLayout.js';
import type { SearchWorkspaceEntries } from './hooks/useWorkspaceBreadcrumbDirectory.js';
import { useWorkspaceEntryDrag } from './hooks/useWorkspaceEntryDrag.js';
import { useWorkspaceImageCopy } from './hooks/useWorkspaceImageCopy.js';
import { isWorkspaceImagePath } from './media/workspaceImageClipboard.js';
import { workspaceEntryParent } from './workspaceEntryPaths.js';
import { FILE_TREE_MIN_WIDTH, FILE_TREE_MAX_WIDTH, normalizeProjectTreePath } from './workspaceFileTree.js';
import type { WorkspaceFileDraftState } from './hooks/useWorkspaceFileDraft.js';
import { useWorkspaceFileViewMode, type WorkspaceFileViewMode } from './hooks/useWorkspaceFileViewMode.js';
import type {
  DesktopDiffSummary,
  DesktopPanelSlot,
  DesktopPanelTab,
  DesktopReviewFocusRequest,
  DesktopReviewState,
  DesktopWorkspaceApp,
  ProjectTreeNode,
  WorkspaceFileFocusRequest,
} from './model.js';
import {
  WorkspaceFileContextMenu,
  type WorkspaceFileContextTarget,
  type WorkspaceSourceContextMenuHandler,
} from './WorkspaceFileContextMenu.js';
import { WorkspaceFileIcon } from './WorkspaceFileIcon.js';
import { WorkspaceFileBreadcrumb } from './WorkspaceFileBreadcrumb.js';
import { WorkspaceFileOpenWith } from './WorkspaceFileOpenWith.js';
import { WorkspaceEntryDialog, type WorkspaceEntryDialogRequest } from './WorkspaceEntryDialog.js';
import { WorkspaceDocumentPreview } from './documents/WorkspaceDocumentPreview.js';
import {
  workspaceDirectoryMentionEntry,
  workspaceFileMentionEntry,
} from './workspaceFileMention.js';

const LazyEditableWorkspaceFile = lazy(async () => {
  const module = await import('./editor/EditableWorkspaceFile.js');
  return { default: module.EditableWorkspaceFile };
});

const LazyWorkspaceMarkdownPreview = lazy(async () => {
  const module = await import('./markdown/WorkspaceMarkdownPreview.js');
  return { default: module.WorkspaceMarkdownPreview };
});

const LazyWorkspaceVideoPreview = lazy(() => import('./media/WorkspaceVideoPreview.js'));

const LazyWorkspaceHtmlPreview = lazy(async () => {
  const module = await import('./html/WorkspaceHtmlPreview.js');
  return { default: module.WorkspaceHtmlPreview };
});

export function WorkspacePanel({
  activePanel,
  placement = 'side',
  activeProject,
  entryOperationPending,
  sourceRootPicker,
  fileDraft,
  fileLineWrap,
  fileTree,
  fileFocusRequest,
  filePreview: workspaceFilePreview,
  latestReviewSummary,
  latestReviewFindings,
  reviewError,
  reviewFocusRequest,
  reviewLoading,
  reviewState,
  selectedWorkspaceApp,
  workspaceApps,
  onAddFileToConversation,
  onCopyFilePath,
  onCreateEntry,
  onRenameEntry,
  onMoveEntry,
  onDeleteEntry,
  onExternalOpenFile,
  onOpenFileWithApp,
  onOpenEntry,
  onSearchProjectEntries,
  onSearchProjectText,
  onOpenProjectFile,
  onOpenFilesPanel,
  onOpenBrowser,
  onOpenConversationDebug,
  onOpenReviewPanel,
  onOpenChangesPanel,
  onOpenSideChat,
  onOpenTerminalPanel,
  onReviewRefresh,
  onReviewBaseRefChange,
  onReviewSourceChange,
  onRevealFile,
}: {
  activePanel: DesktopPanelTab;
  placement?: DesktopPanelSlot;
  activeProject?: WorkspaceProject;
  sourceRootPicker?: ReactNode;
  entryOperationPending: boolean;
  fileDraft: WorkspaceFileDraftState;
  fileLineWrap: { enabled: boolean; toggle(): void };
  fileTree: WorkspaceFileTreeState;
  fileFocusRequest: WorkspaceFileFocusRequest | null;
  filePreview: WorkspaceFileRead | null;
  latestReviewSummary: DesktopDiffSummary | null;
  latestReviewFindings: RuntimeReviewFinding[];
  reviewError: string | null;
  reviewFocusRequest: DesktopReviewFocusRequest | null;
  reviewLoading: boolean;
  reviewState: DesktopReviewState | null;
  selectedWorkspaceApp: DesktopWorkspaceApp | null;
  workspaceApps: DesktopWorkspaceApp[];
  onAddFileToConversation: (entry: WorkspaceEntrySearchItem, selectedLines?: SourceLineRange) => void;
  onCopyFilePath: (filePath: string) => void;
  onCreateEntry: (input: WorkspaceEntryCreateInput) => Promise<WorkspaceEntry | null>;
  onRenameEntry: (entryPath: string, name: string) => Promise<WorkspaceEntry | null>;
  onMoveEntry: (entryPath: string, parentPath: string) => Promise<WorkspaceEntry | null>;
  onDeleteEntry: (entryPath: string) => Promise<boolean>;
  onExternalOpenFile: (filePath?: string | null, line?: number) => void;
  onOpenFileWithApp: (appId: string, filePath: string, line?: number) => void;
  onOpenEntry: (entry: WorkspaceEntry) => void;
  onSearchProjectEntries: SearchWorkspaceEntries;
  onSearchProjectText: () => void;
  onOpenProjectFile: (filePath: string, line?: number) => void;
  onOpenFilesPanel: () => void;
  onOpenBrowser: (url?: string) => void;
  onOpenConversationDebug?: () => void;
  onOpenReviewPanel?: () => void;
  onOpenChangesPanel?: () => void;
  onOpenSideChat: () => void;
  onOpenTerminalPanel: () => void;
  onReviewRefresh: () => void;
  onReviewBaseRefChange: (baseRef: string) => void;
  onReviewSourceChange: (source: DesktopReviewSource) => void;
  onRevealFile: (filePath: string) => void;
}) {
  const { t } = useI18n();
  const copyImage = useWorkspaceImageCopy();
  const {
    tree, expandedPaths, loadingDirectoryPaths, treeError, treeQuery, treeSearching,
    treeTruncated, treeWidth, query, toggleDirectory, updateTreeQuery,
    setTreeWidth, fileListRef, onFileListScroll, consumeReveal,
  } = fileTree;
  const treeLayoutDependency = useMemo(() => ({ tree, expandedPaths, query }), [tree, expandedPaths, query]);
  const [contextMenu, setContextMenu] = useState<WorkspaceFileContextTarget | null>(null);
  const [entryDialog, setEntryDialog] = useState<WorkspaceEntryDialogRequest | null>(null);
  const entryDrag = useWorkspaceEntryDrag({
    projectId: activeProject?.id,
    workspaceRoot: activeProject?.path,
    disabled: entryOperationPending || treeSearching || !activeProject,
    entries: fileTree.treeEntries,
    moveEntry: onMoveEntry,
    onMoved: fileTree.applyEntryChange,
  });
  const showsFileExplorer = activePanel.type === 'files' || activePanel.type === 'file';
  const request = fileTree.revealTarget;
  const revealTarget = request && activePanel.type === 'file' && request.path === activePanel.filePath
    && request.workspaceKey === JSON.stringify([activeProject?.id, activeProject?.path]) ? request : null;
  const { panelRef, compact, treeVisible, toggleTreeVisible, showFilePreview } = useWorkspaceFilePanelLayout({
    enabled: showsFileExplorer,
    panelKey: JSON.stringify([fileTree.workspaceKey, activePanel.id]),
    directoryOnly: activePanel.type === 'files',
    preferredTreeVisible: fileTree.treeVisible,
    revealTarget,
    focusRequest: activePanel.type === 'file' && fileFocusRequest?.path === activePanel.filePath ? fileFocusRequest : null,
    onToggleTree: fileTree.toggleTreeVisible,
  });
  const browsingFiles = compact && treeVisible;
  const revealedFileRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!treeVisible || !revealTarget) return;
    revealedFileRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    revealedFileRef.current?.focus({ preventScroll: true });
    consumeReveal(revealTarget);
  }, [consumeReveal, revealTarget, treeVisible]);
  // Selection can change before its file read settles. Never render another tab's document or draft here.
  const filePreview = workspaceFilePreview && activePanel.type === 'file' && activePanel.filePath === workspaceFilePreview.path
    && activeProject?.id === workspaceFilePreview.projectId && activePanel.rootId === workspaceFilePreview.rootId ? workspaceFilePreview : null;
  const fileView = useWorkspaceFileViewMode(filePreview, fileFocusRequest);
  const activeProjectLabel = activeProject?.name ?? t('workspace.files.noProject');
  const openFileEntry = (entry: WorkspaceEntry) => {
    // The navigation result switches views for another file. Re-selecting the loaded file keeps the same tab.
    if (browsingFiles && entry.type === 'file' && entry.path === filePreview?.path) showFilePreview();
    onOpenEntry(entry);
  };
  const addReviewFileToConversation = useCallback(
    (filePath: string) => onAddFileToConversation(workspaceFileMentionEntry(filePath)),
    [onAddFileToConversation],
  );

  const openFileContextMenu: WorkspaceSourceContextMenuHandler = (event, selectedLines) => {
    if (!filePreview || event.defaultPrevented) return;
    event.preventDefault();
    setContextMenu({
      filePath: filePreview.path,
      textTarget: window.setsunaDesktop?.windowControls?.executeTextEdit
        ? captureTextContextMenuTarget(event.nativeEvent) : null,
      image: filePreview.preview?.kind === 'image'
        ? { filePath: filePreview.path, dataUrl: `data:${filePreview.preview.mimeType};base64,${filePreview.preview.base64}` } : undefined,
      line: workspaceFileLineNumberFromEvent(event),
      selectedLines,
      x: event.clientX,
      y: event.clientY,
    });
  };

  const startTreeResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const startX = event.clientX;
    const surface = event.currentTarget.parentElement;
    const startWidth = surface?.clientWidth || treeWidth;
    const scale = (surface?.getBoundingClientRect().width || startWidth) / startWidth;
    const handlePointerMove = (moveEvent: PointerEvent) => {
      setTreeWidth(startWidth + (startX - moveEvent.clientX) / scale);
    };
    const stopResize = () => {
      document.body.classList.remove('desktop-file-tree-resizing');
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', stopResize);
      window.removeEventListener('pointercancel', stopResize);
    };
    document.body.classList.add('desktop-file-tree-resizing');
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', stopResize);
    window.addEventListener('pointercancel', stopResize);
  };

  const renderTreeNode = (node: ProjectTreeNode, level = 0): ReactNode => {
    const directory = node.type === 'directory';
    const normalizedPath = normalizeProjectTreePath(node.path);
    const expanded = Boolean(query) || expandedPaths.has(normalizedPath);
    const loading = loadingDirectoryPaths.has(normalizedPath);
    const selected = activePanel.type === 'file' && activePanel.filePath === node.path;
    return (
      <div className={`desktop-file-tree-node ${directory && entryDrag.dropPath === node.path ? 'is-drop-target' : ''}`} key={node.path}>
        <FileTreeRow
          ref={node.path === revealTarget?.path ? revealedFileRef : undefined}
          className={`desktop-file-row ${entryDrag.draggingPath === node.path ? 'is-dragging' : ''}`}
          depth={level}
          animateEntry={level > 0}
          expanded={directory ? expanded : undefined}
          selected={selected}
          data-context-menu-open={contextMenu?.triggerId === `tree:${node.path}` ? '' : undefined}
          label={node.name}
          icon={directory ? undefined : <WorkspaceFileIcon path={node.path} type={node.type} />}
          extra={loading ? <span className="sd-spinner" aria-hidden="true" /> : undefined}
          aria-busy={loading || undefined}
          type="button"
          title={node.path}
          disabled={entryOperationPending}
          draggable={!entryOperationPending && !treeSearching}
          onDragStart={(event) => entryDrag.startDrag(event, node.entry)}
          onDragEnd={entryDrag.endDrag}
          onDragOver={(event) => entryDrag.dragOver(event, directory ? node.path : workspaceEntryParent(node.path))}
          onDragLeave={entryDrag.clearDropTarget}
          onDrop={(event) => entryDrag.drop(event, directory ? node.path : workspaceEntryParent(node.path))}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setContextMenu({ filePath: node.path, type: node.type, triggerId: `tree:${node.path}`, x: event.clientX, y: event.clientY,
              image: !directory && activeProject && isWorkspaceImagePath(node.path)
                ? { filePath: node.path, workspace: workspaceTarget(activeProject.id, activePanel.rootId) } : undefined,
            });
          }}
          onClick={() => (directory ? toggleDirectory(node.path) : openFileEntry(node.entry))}
        />
        {directory && expanded ? (
          <FileTreeChildren parentDepth={level}>
            {node.children.map((child) => renderTreeNode(child, level + 1))}
          </FileTreeChildren>
        ) : null}
      </div>
    );
  };

  const viewModeLabel = t(fileView.mode === 'source' ? 'workspace.files.viewPreview' : 'workspace.files.viewSource');
  const toggleFileView = () => fileView.setMode(fileView.mode === 'source' ? 'preview' : 'source');
  const searchTextButton = <IconButton className="app-shell-icon-control" label={t('workspace.files.searchText')}
    disabled={!activeProject} onClick={onSearchProjectText}><Search size={16} /></IconButton>;
  const compactActions: MenuProps['items'] = compact && !browsingFiles && filePreview ? [
    { key: 'search-text', label: t('workspace.files.searchText'), icon: <Search size={14} />, onClick: onSearchProjectText },
    workspaceOpenWithMenu({ label: t('workspace.fileMenu.openWith'), apps: workspaceApps, filePath: filePreview.path,
      onOpen: (appId) => onOpenFileWithApp(appId, filePreview.path) }),
    fileView.showingSource && { key: 'line-wrap', label: t('workspace.files.wrap.toggle'), icon: <WrapText size={14} />,
      checked: fileLineWrap.enabled, onClick: fileLineWrap.toggle },
  ] : undefined;
  const fileEditorHeader = showsFileExplorer ? (
    <header className="desktop-editor__crumb sd-panel-toolbar">
      <div className="sd-panel-toolbar__path sd-panel-toolbar__surface">
        <WorkspaceFileBreadcrumb workspaceKey={JSON.stringify([activeProject?.id, activeProject?.path, activePanel.rootId])}
          rootLabel={activeProjectLabel} path={activePanel.type === 'file' ? activePanel.filePath ?? '' : ''}
          disabled={!activeProject || entryOperationPending} searchEntries={onSearchProjectEntries} onOpenEntry={openFileEntry} />
      </div>
      <span className="desktop-editor__crumb-actions sd-panel-toolbar__actions">
        {!compact ? <span className="desktop-editor__file-actions sd-panel-toolbar__group">
          <span className="sd-panel-toolbar__surface">
            {fileView.canPreview ? (
              <Button variant="ghost" size="small" type="button" className="sd-panel-toolbar__text-button"
                onClick={toggleFileView}>
                {viewModeLabel}
              </Button>
            ) : null}
            {searchTextButton}
          </span>
          {filePreview ? (
            <WorkspaceFileOpenWith key={workspaceFileKey(filePreview)} filePath={filePreview.path}
              selectedApp={selectedWorkspaceApp} apps={workspaceApps} onOpen={onOpenFileWithApp} />
          ) : null}
        </span> : null}
        <span className="sd-panel-toolbar__group">
          <span className="sd-panel-toolbar__surface">
            {compact ? <>
              {!browsingFiles && fileView.canPreview ? (
                <IconButton className="app-shell-icon-control" label={viewModeLabel} onClick={toggleFileView}>
                  {fileView.mode === 'source' ? <Eye size={16} /> : <Code2 size={16} />}
                </IconButton>
              ) : null}
              {compactActions && filePreview ? (
                <Dropdown key={workspaceFileKey(filePreview)} placement="bottomRight" menu={{ items: compactActions }}>
                  <IconButton className="app-shell-icon-control" label={t('workspace.files.actions')}><Ellipsis size={16} /></IconButton>
                </Dropdown>
              ) : searchTextButton}
            </> : fileView.showingSource ? <LineWrapToggle
              className="app-shell-icon-control app-shell-icon-control--icon-state"
              wrap={fileLineWrap.enabled}
              label={t(fileLineWrap.enabled ? 'workspace.files.wrap.on' : 'workspace.files.wrap.off')}
              onToggle={fileLineWrap.toggle}
            /> : null}
            {!compact || activePanel.type === 'file' ? <FileTreeToggle
              className="app-shell-icon-control"
              label={t(treeVisible ? 'workspace.files.collapseTree' : 'workspace.files.expandTree')}
              expanded={treeVisible}
              onToggle={toggleTreeVisible}
            /> : null}
          </span>
        </span>
      </span>
    </header>
  ) : null;

  const mainPanel =
    activePanel.type === 'overview' ? (
      <WorkspaceOverviewPanel
        activeProject={activeProject}
        isGitRepository={reviewState?.isGitRepository === true}
        onOpenFilesPanel={onOpenFilesPanel}
        onOpenBrowser={onOpenBrowser}
        onOpenConversationDebug={onOpenConversationDebug}
        onOpenReviewPanel={onOpenReviewPanel}
        onOpenChangesPanel={onOpenChangesPanel}
        onOpenSideChat={onOpenSideChat}
        onOpenTerminalPanel={onOpenTerminalPanel}
      />
    ) : (activePanel.type === 'changes' || activePanel.type === 'commit-message') && activeProject?.path ? (
      <GitChangesFeaturePanel
        sourceRootPicker={sourceRootPicker}
        editingMessage={activePanel.type === 'commit-message'}
        workspaceRoot={activeProject.path}
        reviewState={reviewState}
        reviewError={reviewError}
        reviewLoading={reviewLoading}
        onRefresh={onReviewRefresh}
        actions={{
          workspaceApp: selectedWorkspaceApp,
          workspaceApps,
          onAddFileToConversation: addReviewFileToConversation,
          onCopyFilePath,
          onExternalOpenFile,
          onOpenFileWithApp,
          onOpenProjectFile,
          onRevealFile,
        }}
      />
    ) : activePanel.type === 'review' ? (
      <ReviewFeaturePanel
        sourceRootPicker={sourceRootPicker}
        activeProject={activeProject}
        error={reviewError}
        focusRequest={reviewFocusRequest}
        latestSummary={latestReviewSummary}
        findings={latestReviewFindings}
        loading={reviewLoading}
        reviewState={reviewState}
        workspaceApp={selectedWorkspaceApp}
        workspaceApps={workspaceApps}
        onAddFileToConversation={addReviewFileToConversation}
        onCopyFilePath={onCopyFilePath}
        onExternalOpenFile={onExternalOpenFile}
        onOpenFileWithApp={onOpenFileWithApp}
        onOpenProjectFile={onOpenProjectFile}
        onRefresh={onReviewRefresh}
        onSelectBaseRef={onReviewBaseRefChange}
        onSourceChange={onReviewSourceChange}
        onRevealFile={onRevealFile}
      />
    ) : (
      <section
        className={`desktop-editor ${filePreview && fileDraft.errorMessage ? 'has-save-error' : ''}`}
        data-text-context-menu={filePreview && (!filePreview.preview || filePreview.preview.kind === 'text'
          || filePreview.preview.kind === 'document') ? '' : undefined}
        onContextMenu={openFileContextMenu}
      >
        {filePreview && fileDraft.errorMessage ? (
          <div className="desktop-editor__save-error" role="alert">
            {fileDraft.errorMessage}
          </div>
        ) : null}
        {filePreview ? (
          <WorkspaceFilePreviewContent
            file={filePreview}
            workspaceRoot={activeProject?.path}
            fileDraft={fileDraft}
            fileFocusRequest={fileFocusRequest}
            viewMode={fileView.mode}
            wrap={fileLineWrap.enabled}
            onOpenFile={onOpenProjectFile}
            onSourceContextMenu={openFileContextMenu}
          />
        ) : (
          <div className="desktop-editor__empty">
            <Folders size={28} strokeWidth={1.75} aria-hidden="true" />
            <EmptyState title={t('workspace.files.noneOpen')} body={t('workspace.files.noneOpenDescription')} />
          </div>
        )}
      </section>
    );

  return (
    <>
      <aside ref={panelRef}
        className={`desktop-workspace-panel${showsFileExplorer ? ' desktop-workspace-panel--files' : ''}${placement === 'bottom' ? ' desktop-workspace-panel--bottom-embedded' : ''}`}>
        <div
          className={`desktop-workspace-body ${showsFileExplorer ? 'desktop-workspace-body--file-explorer' : 'desktop-workspace-body--single'}`}
          data-compact={compact || undefined}
          data-tree-visible={showsFileExplorer ? treeVisible : undefined}
          style={showsFileExplorer ? ({
            '--desktop-file-tree-width': `${treeWidth}px`,
            '--desktop-file-preview-min-width': `${FILE_PREVIEW_MIN_WIDTH}px`,
          } as CSSProperties) : undefined}
        >
          {fileEditorHeader}
          <WorkspaceContentFind key={activePanel.id} placement={placement} hidden={browsingFiles}>{mainPanel}</WorkspaceContentFind>
          {showsFileExplorer ? (
            <section className={`desktop-file-explorer ${treeVisible ? '' : 'desktop-file-explorer--tree-collapsed'}`}>
              <div className="desktop-file-tree" aria-hidden={!treeVisible || undefined} aria-busy={entryOperationPending}
                {...{ inert: treeVisible ? undefined : '' }}>
                <ResizeHandle
                  className="desktop-file-tree__resize-handle"
                  type="button"
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={t('workspace.files.resizeTree')}
                  aria-valuemin={FILE_TREE_MIN_WIDTH}
                  aria-valuemax={FILE_TREE_MAX_WIDTH}
                  aria-valuenow={treeWidth}
                  title={t('workspace.files.resizeTreeHint')}
                  onPointerDown={startTreeResize}
                  onKeyDown={(event) => {
                    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                    event.preventDefault();
                    const width = event.currentTarget.parentElement?.clientWidth || treeWidth;
                    setTreeWidth(width + (event.key === 'ArrowRight' ? 16 : -16));
                  }}
                />
                <div className="desktop-file-tree__controls">
                  {sourceRootPicker}
                  <TextField
                    appearance="search"
                    leadingIcon={<Search size={13} />}
                    aria-label={t('workspace.files.filter')}
                    value={treeQuery}
                    disabled={entryOperationPending}
                    onChange={(event) => updateTreeQuery(event.target.value)}
                    placeholder={t('workspace.files.filter')}
                  />
                </div>
                {activeProject ? (
                  <FileTreeSurface className={`desktop-file-list ${entryDrag.dropPath === '' ? 'is-drop-target' : ''}`} ref={fileListRef} onScroll={onFileListScroll}
                    layoutDependency={treeLayoutDependency}
                    onDragOver={(event) => entryDrag.dragOver(event, '')}
                    onDragLeave={entryDrag.clearDropTarget}
                    onDrop={(event) => entryDrag.drop(event, '')}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      setContextMenu({ filePath: '', type: 'directory', x: event.clientX, y: event.clientY });
                    }}
                  >
                    {treeSearching ? <div className="desktop-file-tree__empty">{t('workspace.files.searching')}</div> : null}
                    {treeError ? <div className="desktop-file-tree__empty">{treeError}</div> : null}
                    {!treeSearching && !treeError && tree.length ? (
                      tree.map((node) => renderTreeNode(node))
                    ) : !treeSearching && !treeError && query ? (
                      <div className="desktop-file-tree__empty">{t('workspace.files.noMatch')}</div>
                    ) : !treeSearching && !treeError ? (
                      <EmptyState title={t('workspace.files.empty')} />
                    ) : null}
                    {!treeSearching && !treeError && treeTruncated ? (
                      <div className="desktop-file-tree__empty">
                        {t(query ? 'workspace.files.searchLimit' : 'workspace.files.scanLimit')}
                      </div>
                    ) : null}
                  </FileTreeSurface>
                ) : (
                  <EmptyState title={t('workspace.files.noProject')} body={t('workspace.files.addProject')} />
                )}
              </div>
            </section>
          ) : null}
        </div>
      </aside>
      <WorkspaceFileContextMenu
        selectedWorkspaceApp={selectedWorkspaceApp}
        target={contextMenu}
        workspaceApps={workspaceApps}
        onAddToConversation={(entryPath, type, selectedLines) => type === 'directory'
          ? onAddFileToConversation(workspaceDirectoryMentionEntry(entryPath))
          : onAddFileToConversation(workspaceFileMentionEntry(entryPath), selectedLines)}
        onClose={() => setContextMenu(null)}
        onCopyPath={onCopyFilePath}
        onCopyImage={copyImage}
        entryActionsDisabled={treeSearching || entryOperationPending || !activeProject}
        onCreateEntry={(parentPath, type) => setEntryDialog({ mode: 'create', parentPath, type })}
        onRenameEntry={(entryPath, type) => setEntryDialog({ mode: 'rename', entry: {
          name: entryPath.split('/').pop() ?? entryPath, path: entryPath, type,
        } })}
        onDeleteEntry={async (entryPath) => {
          if (await onDeleteEntry(entryPath)) fileTree.applyEntryDeletion(entryPath);
        }}
        onOpenWithApp={onOpenFileWithApp}
        onReveal={onRevealFile}
      />
      {entryDialog ? (
        <WorkspaceEntryDialog request={entryDialog} onClose={() => setEntryDialog(null)}
          onSubmit={async (name) => {
            const entry = entryDialog.mode === 'create'
              ? await onCreateEntry({
                parentPath: entryDialog.parentPath, type: entryDialog.type === 'directory' ? 'directory' : 'file', name,
              })
              : await onRenameEntry(entryDialog.entry.path, name);
            if (!entry) return;
            fileTree.applyEntryChange(entry, entryDialog.mode === 'rename' ? entryDialog.entry.path : undefined);
            setEntryDialog(null);
            if (entryDialog.mode === 'create' && entry.type === 'file') onOpenProjectFile(entry.path);
          }}
        />
      ) : null}
    </>
  );
}

export function WorkspaceFilePreviewContent({
  file,
  workspaceRoot,
  fileDraft,
  fileFocusRequest,
  viewMode = 'source',
  wrap = true,
  onOpenFile,
  onSourceContextMenu,
}: {
  file: WorkspaceFileRead;
  workspaceRoot?: string;
  fileDraft?: WorkspaceFileDraftState;
  fileFocusRequest?: WorkspaceFileFocusRequest | null;
  viewMode?: WorkspaceFileViewMode;
  wrap?: boolean;
  onOpenFile?: (path: string, line?: number) => void;
  onSourceContextMenu?: WorkspaceSourceContextMenuHandler;
}) {
  const { t } = useI18n();
  if (isDesignDocumentPath(file.path)) return <WorkspaceDesignFile file={file} workspaceRoot={workspaceRoot} />;
  const activeFocusRequest = fileFocusRequest?.path === file.path
    ? fileFocusRequest
    : undefined;
  const documentFormat = getDocumentPreviewFormat(file.path);
  if (documentFormat && documentFormat !== 'csv') {
    return <WorkspaceDocumentPreview file={file} workspaceRoot={workspaceRoot} />;
  }
  if (file.preview?.kind === 'video') {
    return <Suspense fallback={<div role="status">{t('workspace.files.loadingPreview')}</div>}>
      <LazyWorkspaceVideoPreview file={file} workspaceRoot={workspaceRoot} />
    </Suspense>;
  }
  if (file.preview?.kind === 'image') {
    return (
      <div className="desktop-file-preview desktop-file-preview--image">
        <img
          className="desktop-file-preview__image"
          src={`data:${file.preview.mimeType};base64,${file.preview.base64}`}
          alt={t('workspace.files.previewAlt', { path: file.path })}
          draggable={false}
        />
      </div>
    );
  }
  if (file.preview?.kind === 'unsupported') {
    const imageTooLarge = file.preview.reason === 'image-too-large';
    return (
      <div className="desktop-file-preview desktop-file-preview--unsupported">
        <EmptyState
          title={t(imageTooLarge ? 'workspace.files.imageTooLarge' : 'workspace.files.binaryUnsupported')}
          body={t('workspace.files.openExternally')}
        />
      </div>
    );
  }
  const previewing = viewMode === 'preview';
  const codePreview = <CodeEditorPreview file={file} fileFocusRequest={activeFocusRequest} onSourceContextMenu={onSourceContextMenu} wrap={wrap} />;
  const source = fileDraft?.editing ? (
    <Suspense fallback={codePreview}>
      <LazyEditableWorkspaceFile
        key={workspaceFileKey(file)}
        content={fileDraft.content}
        file={file}
        fileFocusRequest={activeFocusRequest}
        active={!previewing}
        wrap={wrap}
        onSourceContextMenu={onSourceContextMenu}
        onChange={fileDraft.updateContent}
        onSave={fileDraft.save}
      />
    </Suspense>
  ) : codePreview;
  return (
    <div className="desktop-file-document">
      {/* Keep the editor and its measured viewport alive, including undo and caret state. */}
      <div className="desktop-file-document__source" aria-hidden={previewing || undefined}
        style={{ visibility: previewing ? 'hidden' : undefined }}>
        {source}
      </div>
      {previewing ? (
        <Suspense fallback={<div className="desktop-markdown-preview" role="status">{t('workspace.files.loadingPreview')}</div>}>
          {/\.html?$/i.test(file.path) ? <div className="desktop-file-document__preview">
            <LazyWorkspaceHtmlPreview file={file} workspaceRoot={workspaceRoot}
              content={fileDraft?.editing ? fileDraft.content : undefined} />
          </div> : documentFormat === 'csv' ? <div className="desktop-file-document__preview">
            <WorkspaceDocumentPreview file={file} workspaceRoot={workspaceRoot}
              content={fileDraft?.editing ? fileDraft.content : !file.truncated ? file.content : undefined} />
          </div> : <LazyWorkspaceMarkdownPreview key={workspaceFileKey(file)} file={file}
            content={fileDraft?.editing ? fileDraft.content : file.content} onOpenFile={onOpenFile} />}
        </Suspense>
      ) : null}
    </div>
  );
}

function CodeEditorPreview({
  file,
  fileFocusRequest,
  onSourceContextMenu,
  wrap,
}: {
  file: WorkspaceFileRead;
  fileFocusRequest?: WorkspaceFileFocusRequest;
  onSourceContextMenu?: WorkspaceSourceContextMenuHandler;
  wrap: boolean;
}) {
  const { t } = useI18n();
  const codeViewSurface = useWorkspaceCodeViewSurface();
  return (
    <div
      className="desktop-code-editor desktop-code-editor--code-view"
      role="region"
      aria-label={file.path}
      onContextMenu={onSourceContextMenu && ((event) => onSourceContextMenu(event, readonlySelectedLines(event.nativeEvent)))}
    >
      <div className="desktop-code-editor__viewport">
        <CodeFileView
          cacheKey={`${workspaceFileKey(file)}:${file.revision ?? file.modifiedAt ?? file.size}`}
          className="desktop-code-editor__pierre"
          codeViewLayout={workspaceCodeViewLayout}
          containerRef={codeViewSurface.codeViewContainerRef}
          contents={file.content}
          lineFocusRequest={fileFocusRequest}
          name={file.path}
          unsafeCSS={workspaceCodeViewUnsafeCSS}
          virtualized
          wrap={wrap}
        />
        <WorkspaceCodeViewScrollbar surface={codeViewSurface} />
        {file.truncated ? (
          <div className="desktop-code-editor__truncated-notice" role="status">
            {t('workspace.files.previewTruncated', {
              limit: `${WORKSPACE_TEXT_FILE_EDIT_MAX_BYTES / (1024 * 1024)} MB`,
            })}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function workspaceFileLineNumberFromEvent(event: ReactMouseEvent<HTMLElement>): number | undefined {
  for (const target of event.nativeEvent.composedPath()) {
    if (!(target instanceof HTMLElement)) continue;
    const line = Number(target.dataset.line ?? target.dataset.workspaceFileLine);
    if (Number.isSafeInteger(line) && line > 0) return line;
  }
  return undefined;
}
