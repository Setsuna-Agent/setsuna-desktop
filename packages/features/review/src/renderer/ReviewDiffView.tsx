import { Button } from '@setsuna-desktop/renderer-ui';
import { Virtualizer, type DiffLineAnnotation } from '@pierre/diffs/react';
import { getDocumentPreviewFormat, type RuntimeReviewFinding } from '@setsuna-desktop/contracts';
import { resolveWorkspaceApp, type DesktopWorkspaceApp } from '@setsuna-desktop/feature-workspace-apps/contracts';
import { Code2, FileDiff, PanelRightOpen } from 'lucide-react';
import {
  useCallback,
  useEffect,
  memo,
  useMemo,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefCallback,
} from 'react';
import type {
  DesktopDiffFile,
  DesktopDiffSummary,
  DesktopReviewFocusRequest,
} from '../contracts/index.js';
import {
  useReviewRendererHost,
  type ReviewFileContextTarget,
} from './host.js';
import {
  ReviewActionTooltip as ActionTooltip,
  ReviewIconButton as IconButton,
} from './primitives.js';
import {
  normalizeReviewFocusPath,
  reviewFilePathParts,
  reviewWorkspaceFilePath,
} from './review-paths.js';
import type { DesktopReviewDiffLayout, ReviewFileExpansionRequest, ReviewPathContext } from './review-types.js';
import { ReviewChangeCounts } from './ReviewChangeCounts.js';
import { canPreviewReviewTextFile, ReviewFileDocument, type ReviewFileViewMode } from './ReviewFileDocument.js';
import { ReviewFileIcon, ReviewFilePath } from './ReviewFileVisuals.js';
import { ReviewDocumentDiff } from './ReviewDocumentDiff.js';
import {
  reviewFindingKey,
  reviewPathsMatch,
  resolveReviewFile,
  resolveReviewFindingTarget,
  resolveReviewFindingTargets,
  type ReviewFindingTarget,
} from './review-findings.js';
import {
  reviewFileNavigationTargetKey,
  reviewFindingNavigationTargetKey,
  useReviewNavigation,
  type ReviewDiffNavigationRegistration,
} from './hooks/useReviewNavigation.js';
import { useReviewFilePreviews, useReviewFilePreviewRequest, type RequestReviewFilePreview } from './hooks/useReviewFilePreviews.js';
import { useReviewDiffFiles } from './hooks/useReviewDiffFiles.js';

const reviewFilePathCollator = new Intl.Collator('en', {
  numeric: true,
  sensitivity: 'base',
});
const REVIEW_FOCUS_HIGHLIGHT_MS = 1_400;

export function ReviewSummarySection({
  diffLayout,
  fileView = 'source',
  emptyText,
  fileExpansionRequest,
  findings,
  focusRequest,
  lineWrap,
  pathContext,
  retainSnapshot,
  singleFileViewport = false,
  showFileActions = true,
  showFileHeaders = true,
  summary: sourceSummary,
  workspaceApp,
  workspaceApps,
  onAddFileToConversation,
  onCopyFilePath,
  onExternalOpenFile,
  onOpenFileWithApp,
  onOpenProjectFile,
  onRevealFile,
}: {
  diffLayout: DesktopReviewDiffLayout;
  fileView?: ReviewFileViewMode;
  emptyText: { title: string; description: string };
  fileExpansionRequest: ReviewFileExpansionRequest;
  findings: RuntimeReviewFinding[];
  focusRequest?: DesktopReviewFocusRequest | null;
  lineWrap: boolean;
  pathContext: ReviewPathContext;
  retainSnapshot?: () => () => void;
  singleFileViewport?: boolean;
  showFileActions?: boolean;
  showFileHeaders?: boolean;
  summary: DesktopDiffSummary | null;
  workspaceApp?: DesktopWorkspaceApp | null;
  workspaceApps: DesktopWorkspaceApp[];
  onAddFileToConversation: (filePath: string) => void;
  onCopyFilePath: (filePath: string) => void;
  onExternalOpenFile: (filePath?: string | null, line?: number) => void;
  onOpenFileWithApp: (
    appId: string,
    filePath: string,
    line?: number,
  ) => void;
  onOpenProjectFile: (filePath: string, line?: number) => void;
  onRevealFile: (filePath: string) => void;
}) {
  const { summary, requestPreview } = useReviewFilePreviews(sourceSummary);
  const files = useMemo(() => [...(summary?.files ?? [])].sort((left, right) => (
    reviewFilePathCollator.compare(left.path, right.path)
  )), [summary?.files]);
  const scrollFileBody = singleFileViewport && files.length === 1;
  const findingTargets = useMemo(
    () => resolveReviewFindingTargets(summary, findings),
    [findings, summary],
  );
  const focusedFindingTarget = useMemo(
    () => focusRequest?.finding
      ? resolveReviewFindingTarget(summary, focusRequest.finding)
      : null,
    [focusRequest?.finding, summary],
  );
  // The focus request carries provider/workspace coordinates while diff files
  // are keyed by repository paths. Resolve before navigation so target keys
  // match the registered file cards even when git root ≠ workspace root.
  const resolvedFocusRequest = useMemo(() => {
    if (!focusRequest?.path) return focusRequest ?? null;
    const resolvedPath = resolveReviewFile(summary, focusRequest.path)?.path;
    return resolvedPath && resolvedPath !== focusRequest.path
      ? { ...focusRequest, path: resolvedPath }
      : focusRequest;
  }, [focusRequest, summary]);
  const { getDiffTargetRegistration, getTargetRef } = useReviewNavigation({
    findingTarget: focusedFindingTarget,
    focusRequest: resolvedFocusRequest,
  });
  const unanchoredFindingTarget = focusedFindingTarget
    && (!focusedFindingTarget.file || !focusedFindingTarget.anchor)
    ? focusedFindingTarget
    : null;
  const resolveReviewWorkspaceFile = useCallback((filePath: string) => {
    // Provider output can be workspace-relative while git paths are rooted at
    // the repository. Resolve through the displayed diff before translating
    // the path into the active project's coordinate space.
    const resolvedFilePath = resolveReviewFile(summary, filePath)?.path ?? filePath;
    return reviewWorkspaceFilePath(resolvedFilePath, pathContext);
  }, [pathContext, summary]);
  const openReviewFile = useCallback((filePath: string, line?: number) => {
    const targetPath = resolveReviewWorkspaceFile(filePath);
    if (!targetPath) return;
    if (workspaceApp) {
      onExternalOpenFile(targetPath, line);
      return;
    }
    onOpenProjectFile(targetPath, line);
  }, [onExternalOpenFile, onOpenProjectFile, resolveReviewWorkspaceFile, workspaceApp]);
  return (
    <section className={'desktop-review-section' + (scrollFileBody ? ' desktop-review-section--single-file' : '')}>
      {unanchoredFindingTarget ? (
        <div className="desktop-review-unanchored-findings">
          <ReviewUnanchoredFindingCard
            focusRequest={focusRequest}
            locationAvailable={Boolean(
              resolveReviewWorkspaceFile(unanchoredFindingTarget.finding.path),
            )}
            onOpenWorkspaceFile={openReviewFile}
            target={unanchoredFindingTarget}
            targetRef={getTargetRef(
              reviewFindingNavigationTargetKey(unanchoredFindingTarget),
            )}
            workspaceRoot={pathContext.workspaceRoot}
            projectId={pathContext.projectId}
            rootId={pathContext.rootId}
          />
        </div>
      ) : null}
      {files.length ? (
        <div className="desktop-review-file-list">
          {files.map((file) => (
            <ReviewFileCard
              diffLayout={diffLayout}
              fileView={fileView}
              fileExpansionRequest={fileExpansionRequest}
              file={file}
              findingTargets={findingTargets}
              fileTargetRef={getTargetRef(
                reviewFileNavigationTargetKey(file.path),
              )}
              focusRequest={focusRequest}
              getDiffTargetRegistration={getDiffTargetRegistration}
              getNavigationTargetRef={getTargetRef}
              key={file.path}
              lineWrap={lineWrap}
              pathContext={pathContext}
              requestPreview={requestPreview}
              retainSnapshot={retainSnapshot}
              scrollBody={scrollFileBody}
              showFileActions={showFileActions}
              showHeader={showFileHeaders}
              workspaceApp={workspaceApp}
              workspaceApps={workspaceApps}
              onAddFileToConversation={onAddFileToConversation}
              onCopyFilePath={onCopyFilePath}
              onExternalOpenFile={onExternalOpenFile}
              onOpenFileWithApp={onOpenFileWithApp}
              onOpenProjectFile={onOpenProjectFile}
              onOpenWorkspaceFile={openReviewFile}
              onRevealFile={onRevealFile}
            />
          ))}
        </div>
      ) : (
        <div className="desktop-review-empty">
          <FileDiff size={28} strokeWidth={1.75} aria-hidden="true" />
          <div className="desktop-review-empty__copy">
            <strong>{emptyText.title}</strong>
            <span>{emptyText.description}</span>
          </div>
        </div>
      )}
    </section>
  );
}

const ReviewFileCard = memo(function ReviewFileCard({
  diffLayout,
  fileView,
  fileExpansionRequest,
  file,
  findingTargets,
  fileTargetRef,
  focusRequest,
  getDiffTargetRegistration,
  getNavigationTargetRef,
  lineWrap,
  pathContext,
  requestPreview,
  retainSnapshot,
  scrollBody,
  showFileActions,
  showHeader,
  workspaceApp: preferredWorkspaceApp,
  workspaceApps,
  onAddFileToConversation,
  onCopyFilePath,
  onExternalOpenFile,
  onOpenFileWithApp,
  onOpenProjectFile,
  onOpenWorkspaceFile,
  onRevealFile,
}: {
  diffLayout: DesktopReviewDiffLayout;
  fileView: ReviewFileViewMode;
  fileExpansionRequest: ReviewFileExpansionRequest;
  file: DesktopDiffFile;
  findingTargets: ReviewFindingTarget[];
  fileTargetRef: RefCallback<HTMLElement>;
  focusRequest?: DesktopReviewFocusRequest | null;
  getDiffTargetRegistration: (
    key: string,
  ) => ReviewDiffNavigationRegistration;
  getNavigationTargetRef: (key: string) => RefCallback<HTMLElement>;
  lineWrap: boolean;
  pathContext: ReviewPathContext;
  requestPreview: RequestReviewFilePreview;
  retainSnapshot?: () => () => void;
  scrollBody: boolean;
  showFileActions: boolean;
  showHeader: boolean;
  workspaceApp?: DesktopWorkspaceApp | null;
  workspaceApps: DesktopWorkspaceApp[];
  onAddFileToConversation: (filePath: string) => void;
  onCopyFilePath: (filePath: string) => void;
  onExternalOpenFile: (filePath?: string | null, line?: number) => void;
  onOpenFileWithApp: (
    appId: string,
    filePath: string,
    line?: number,
  ) => void;
  onOpenProjectFile: (filePath: string, line?: number) => void;
  onOpenWorkspaceFile: (filePath: string, line?: number) => void;
  onRevealFile: (filePath: string) => void;
}) {
  const {
    buildPatch,
    captureTextContextMenuTarget,
    translate: t,
    ui: { CodePatchView, FileContextMenu },
  } = useReviewRendererHost();
  const imagePreview = file.contentKind === 'image';
  const documentFormat = getDocumentPreviewFormat(file.path);
  const textFilePreview = fileView === 'preview' && canPreviewReviewTextFile(file, pathContext);
  const htmlPreview = textFilePreview && /\.html?$/i.test(file.path);
  // CSV keeps its source diff so annotations and line navigation use the same path as Markdown.
  const documentDiffPreview = Boolean(documentFormat) && (documentFormat !== 'csv' || textFilePreview);
  const unsupportedPreview = file.contentKind === 'binary';
  const [expanded, setExpanded] = useState(fileExpansionRequest.expanded);
  const preview = useReviewFilePreviewRequest(file.changeReference, expanded, requestPreview);
  const [lineContextMenu, setLineContextMenu] = useState<
    ReviewFileContextTarget | null
  >(null);
  const workspaceFilePath = reviewWorkspaceFilePath(file.path, pathContext);
  const beforePath = file.previousPath ? reviewWorkspaceFilePath(file.previousPath, pathContext) : workspaceFilePath;
  const workspaceApp = resolveWorkspaceApp(workspaceApps, preferredWorkspaceApp, workspaceFilePath);
  const textDocumentPreview = !documentFormat && textFilePreview;
  const canOpenFile = Boolean(workspaceFilePath);
  const focusedByRequest = Boolean(
    focusRequest
      && reviewPathsMatch(file.path, focusRequest.path),
  );
  const fileFocusHighlighted = useTransientReviewFocusHighlight(
    focusedByRequest && !focusRequest?.finding
      ? focusRequest?.version
      : undefined,
  );
  const focusedFindingKey = focusRequest?.finding
    ? reviewFindingKey(focusRequest.finding)
    : null;
  const visibleLines = file.lines;
  const fileFindingTargets = useMemo(
    () => findingTargets.filter((target) => (
      target.anchor && target.file
        && target.file === file
    )),
    [file, findingTargets],
  );
  const lineAnnotations = useMemo<DiffLineAnnotation<ReactNode>[]>(() => (
    fileFindingTargets.flatMap((target) => {
      if (!target.anchor) return [];
      return [{
        ...target.anchor,
        metadata: (
          <ReviewFindingAnnotation
            finding={target.finding}
            focusVersion={focusedFindingKey === target.key
              ? focusRequest?.version
              : undefined}
            key={target.key}
            locationAvailable={canOpenFile}
            onOpenWorkspaceFile={onOpenWorkspaceFile}
            targetRef={getNavigationTargetRef(
              reviewFindingNavigationTargetKey(target),
            )}
            workspaceRoot={pathContext.workspaceRoot}
            projectId={pathContext.projectId}
            rootId={pathContext.rootId}
          />
        ),
      }];
    })
  ), [
    fileFindingTargets,
    focusedFindingKey,
    focusRequest?.version,
    getNavigationTargetRef,
    onOpenWorkspaceFile,
    pathContext.workspaceRoot,
    pathContext.projectId,
    pathContext.rootId,
  ]);
  // Keep collapsed files cheap; Pierre/Shiki only receives a patch after expansion.
  const patch = useMemo(() => {
    if (!expanded || imagePreview || documentDiffPreview || unsupportedPreview) return '';
    // A raw patch cannot be sliced safely. Rebuild valid hunks from the retained
    // lines so truncated previews remain parseable and syntax-highlighted.
    if (file.truncated) return buildPatch(file);
    return file.patch ?? buildPatch(file);
  }, [buildPatch, expanded, file, imagePreview, documentDiffPreview, unsupportedPreview]);
  const loadDiffFiles = useReviewDiffFiles(file, pathContext, beforePath, patch ? workspaceFilePath : null);
  const root = pathContext.workspaceRoot?.replace(/[\\/]+$/u, '') ?? '';

  useEffect(() => {
    setExpanded(fileExpansionRequest.expanded);
  }, [fileExpansionRequest.expanded, fileExpansionRequest.version]);
  useEffect(() => {
    if (!focusedByRequest || focusRequest?.version === undefined) {
      return undefined;
    }
    setExpanded(true);
    return undefined;
  }, [focusedByRequest, focusRequest?.version]);

  const openDiffLineContextMenu = (event: MouseEvent) => {
    if (event.defaultPrevented || !workspaceFilePath) return;
    const textTarget = captureTextContextMenuTarget(event.nativeEvent);
    if (textTarget?.editable) return;
    event.preventDefault();
    event.stopPropagation();
    setLineContextMenu({
      filePath: workspaceFilePath,
      textTarget,
      line: pierreLineNumberFromEvent(event),
      x: event.clientX,
      y: event.clientY,
    });
  };
  const openPanelLabel = canOpenFile
    ? t('feature.review.workspace.file.openPanel')
    : t('feature.review.workspace.file.outsideProject');
  const openInAppLabel = !canOpenFile
    ? t('feature.review.workspace.file.outsideProject')
    : workspaceApp
      ? t('feature.review.workspace.file.openInApp', { app: workspaceApp.label })
      : t('feature.review.workspace.file.noApp');

  return (
    <>
      <article
        className={[
          'desktop-review-file-card',
          expanded ? 'is-open' : '',
          fileFocusHighlighted ? 'is-focused' : '',
        ].filter(Boolean).join(' ')}
        data-review-file-path={normalizeReviewFocusPath(file.path) ?? file.path}
        ref={fileTargetRef}
      >
        {showHeader ? <header
          className="desktop-review-file-card__summary"
          data-context-menu-open={lineContextMenu?.triggerId === 'file-header' ? '' : undefined}
          onContextMenu={(event) => {
            if (!workspaceFilePath) return;
            event.preventDefault();
            setLineContextMenu({
              filePath: workspaceFilePath,
              triggerId: 'file-header',
              x: event.clientX,
              y: event.clientY,
            });
          }}
        >
          <Button variant="ghost"
            className="desktop-review-file-card__path-main"
            type="button"
            aria-expanded={expanded}
            aria-label={t(
              expanded
                ? 'feature.review.workspace.file.collapse'
                : 'feature.review.workspace.file.expand',
              { path: file.path, action: file.action },
            )}
            onClick={() => setExpanded((value) => !value)}
          >
            <ReviewFileIcon className="desktop-review-file-card__icon" path={file.path} />
            <span className="desktop-review-file-card__file-info">
              <ReviewFilePath path={file.path} />
              {!file.contentKind ? (
                <ReviewChangeCounts
                  additions={file.additions}
                  deletions={file.deletions}
                />
              ) : null}
            </span>
          </Button>
          {showFileActions ? <div className="desktop-review-file-card__meta">
            <ActionTooltip title={openPanelLabel}>
              <IconButton
                disabled={!canOpenFile}
                label={openPanelLabel}
                title=""
                variant="ghost"
                onClick={() => {
                  if (workspaceFilePath) {
                    onOpenProjectFile(workspaceFilePath);
                  }
                }}
              >
                <PanelRightOpen size={13} />
              </IconButton>
            </ActionTooltip>
            <ActionTooltip title={openInAppLabel}>
              <IconButton
                disabled={!workspaceApp || !canOpenFile}
                label={openInAppLabel}
                title=""
                variant="ghost"
                onClick={() => {
                  if (workspaceFilePath) {
                    onExternalOpenFile(workspaceFilePath);
                  }
                }}
              >
                <Code2 size={13} />
              </IconButton>
            </ActionTooltip>
          </div> : null}
        </header> : null}
        <ReviewFileContent scrollable={scrollBody && !htmlPreview}>
          {preview.loading || preview.error ? (
            <div className="desktop-review-document-status" role={preview.error ? 'alert' : 'status'}>
              {preview.error ?? t('feature.review.workspace.file.documentLoading')}
            </div>
          ) : expanded && documentDiffPreview ? (
            <ReviewDocumentDiff file={file} pathContext={pathContext} />
          ) : expanded && textDocumentPreview && workspaceFilePath ? (
            <ReviewFileDocument file={file} filePath={workspaceFilePath} pathContext={pathContext}
              onOpenFile={onOpenProjectFile} />
          ) : imagePreview ? (
            <ReviewImageDiffPreview
              diffLayout={diffLayout}
              file={file}
              filePath={workspaceFilePath}
              pathContext={pathContext}
              visible={expanded}
            />
          ) : unsupportedPreview && expanded ? (
            <div className="desktop-review-unsupported-preview">
              <strong>{t('feature.review.workspace.file.unsupportedTitle')}</strong>
              <span>{t('feature.review.workspace.file.unsupportedDescription')}</span>
            </div>
          ) : expanded && visibleLines.length ? (
            <div
              className="desktop-review-diff-shell"
              data-text-context-menu=""
              onContextMenu={openDiffLineContextMenu}
            >
              <CodePatchView
                key={JSON.stringify([
                  pathContext.source, pathContext.source === 'branch' ? pathContext.baseRef : null,
                  pathContext.revisions?.before, pathContext.revisions?.after,
                ])}
                commentPaths={pathContext.workspaceRoot && beforePath && workspaceFilePath
                  ? { workspaceRoot: pathContext.workspaceRoot, before: `${root}/${beforePath}`, after: `${root}/${workspaceFilePath}` } : undefined}
                className={[
                  'desktop-review-diff',
                  `desktop-review-diff--${diffLayout}`,
                  lineWrap ? 'desktop-review-diff--wrap' : '',
                ].filter(Boolean).join(' ')}
                layout={diffLayout}
                lineAnnotations={lineAnnotations}
                loadDiffFiles={loadDiffFiles}
                onPostRender={getDiffTargetRegistration(
                  reviewFileNavigationTargetKey(file.path),
                )}
                patch={patch}
                retainSnapshot={retainSnapshot}
                wrap={lineWrap}
              />
              {file.truncated ? (
                <div className="desktop-review-truncated">
                  {t('feature.review.workspace.file.truncated')}
                </div>
              ) : null}
            </div>
          ) : expanded && file.truncated ? (
            <div className="desktop-review-truncated">
              {t('feature.review.workspace.file.truncated')}
            </div>
          ) : null}
        </ReviewFileContent>
      </article>
      <FileContextMenu
        selectedWorkspaceApp={workspaceApp ?? null}
        target={lineContextMenu}
        workspaceApps={workspaceApps}
        onAddToConversation={onAddFileToConversation}
        onClose={() => setLineContextMenu(null)}
        onCopyPath={onCopyFilePath}
        onOpenWithApp={onOpenFileWithApp}
        onReveal={onRevealFile}
      />
    </>
  );
});

function ReviewFileContent({ children, scrollable }: { children: ReactNode; scrollable: boolean }) {
  // Single-file panels scroll below the header; multi-file reviews share their outer virtualizer.
  return scrollable ? (
    <Virtualizer className="desktop-review-panel__sections" contentClassName="desktop-review-panel__sections-content">
      {children}
    </Virtualizer>
  ) : children;
}

type ReviewImagePreviewSide = 'before' | 'after';

function ReviewImageDiffPreview({
  diffLayout,
  file,
  filePath,
  pathContext,
  visible,
}: {
  diffLayout: DesktopReviewDiffLayout;
  file: DesktopDiffFile;
  filePath: string | null;
  pathContext: ReviewPathContext;
  visible: boolean;
}) {
  const { translate: t } = useReviewRendererHost();
  if (!visible) return null;
  const sides = reviewImagePreviewSides(file.action, diffLayout, pathContext.source);
  if (!sides.length) {
    return (
      <div className="desktop-review-image-preview__status is-error" role="status">
        {t('feature.review.workspace.file.imageUnavailable')}
      </div>
    );
  }
  const split = diffLayout === 'split';
  return (
    <div className={`desktop-review-image-preview ${split ? 'is-split' : ''}`}>
      {sides.map((side) => {
        const sideFilePath = side === 'before' && file.previousPath
          ? reviewWorkspaceFilePath(file.previousPath, pathContext)
          : filePath;
        const label = t(side === 'before'
          ? 'feature.review.workspace.file.imageBefore'
          : 'feature.review.workspace.file.imageAfter');
        return (
          <ReviewImageVersion
            filePath={sideFilePath}
            fileVersion={file}
            key={`${pathContext.source}:${pathContext.baseRef ?? ''}:${side}:${sideFilePath ?? file.path}`}
            label={label}
            path={side === 'before' ? file.previousPath ?? file.path : file.path}
            pathContext={pathContext}
            side={side}
          />
        );
      })}
    </div>
  );
}

function ReviewImageVersion({
  filePath,
  fileVersion,
  label,
  path,
  pathContext,
  side,
}: {
  filePath: string | null;
  fileVersion: DesktopDiffFile;
  label: string;
  path: string;
  pathContext: ReviewPathContext;
  side: ReviewImagePreviewSide;
}) {
  const { bridge, translate: t } = useReviewRendererHost();
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    setPreviewUrl(null);
    setPreviewError(null);
    if (!pathContext.workspaceRoot || !filePath) {
      setPreviewError(t('feature.review.workspace.file.imageUnavailable'));
      return undefined;
    }
    const createPreview = bridge?.createImagePreview.bind(bridge);
    const releasePreview = bridge?.releaseFilePreview.bind(bridge);
    if (!createPreview) {
      setPreviewError(t('feature.review.workspace.file.imageUnavailable'));
      return undefined;
    }
    let cancelled = false;
    let previewId: string | null = null;
    void createPreview(pathContext.workspaceRoot, {
      baseRef: pathContext.baseRef,
      revisions: pathContext.revisions,
      filePath,
      side,
      source: pathContext.source,
    })
      .then((result) => {
        if (result.ok) {
          if (cancelled) {
            void releasePreview?.(result.previewId).catch(() => undefined);
            return;
          }
          previewId = result.previewId;
          setPreviewUrl(result.url);
        } else {
          setPreviewError(t('feature.review.workspace.file.imageUnavailable'));
        }
      })
      .catch(() => {
        if (!cancelled) setPreviewError(t('feature.review.workspace.file.imageUnavailable'));
      });
    return () => {
      cancelled = true;
      if (previewId) void releasePreview?.(previewId).catch(() => undefined);
    };
  }, [
    bridge,
    filePath,
    fileVersion,
    pathContext.baseRef,
    pathContext.revisions,
    pathContext.source,
    pathContext.workspaceRoot,
    side,
    t,
  ]);

  return (
    <div className="desktop-review-image-preview__version">
      <div className="desktop-review-image-preview__canvas">
        {previewUrl ? (
          <img
            alt={t('feature.review.workspace.file.imageVersionAlt', { label, path })}
            draggable={false}
            src={previewUrl}
          />
        ) : (
          <div className={`desktop-review-image-preview__status ${previewError ? 'is-error' : ''}`} role="status">
            {previewError ?? t('feature.review.workspace.file.imageLoading')}
          </div>
        )}
      </div>
    </div>
  );
}

function reviewImagePreviewSides(
  action: string,
  diffLayout: DesktopReviewDiffLayout,
  source: ReviewPathContext['source'],
): ReviewImagePreviewSide[] {
  const beforeAvailable = source !== 'latest' && action !== 'Created';
  const afterAvailable = action !== 'Deleted';
  if (diffLayout === 'split') {
    return [
      ...(beforeAvailable ? ['before' as const] : []),
      ...(afterAvailable ? ['after' as const] : []),
    ];
  }
  if (afterAvailable) return ['after'];
  return beforeAvailable ? ['before'] : [];
}

function ReviewUnanchoredFindingCard({
  focusRequest,
  locationAvailable,
  onOpenWorkspaceFile,
  projectId,
  rootId,
  target,
  targetRef,
  workspaceRoot,
}: {
  focusRequest?: DesktopReviewFocusRequest | null;
  locationAvailable: boolean;
  onOpenWorkspaceFile: (filePath: string, line?: number) => void;
  projectId?: string;
  rootId?: string;
  target: ReviewFindingTarget;
  targetRef: RefCallback<HTMLElement>;
  workspaceRoot?: string | null;
}) {
  return (
    <div className="desktop-review-unanchored-finding">
      <ReviewFindingAnnotation
        finding={target.finding}
        focusVersion={focusRequest?.version}
        locationAvailable={locationAvailable}
        onOpenWorkspaceFile={onOpenWorkspaceFile}
        projectId={projectId}
        rootId={rootId}
        targetRef={targetRef}
        workspaceRoot={workspaceRoot}
      />
    </div>
  );
}

function ReviewFindingAnnotation({
  finding,
  focusVersion,
  locationAvailable,
  onOpenWorkspaceFile,
  projectId,
  rootId,
  targetRef,
  workspaceRoot,
}: {
  finding: RuntimeReviewFinding;
  focusVersion?: number;
  locationAvailable: boolean;
  onOpenWorkspaceFile: (filePath: string, line?: number) => void;
  projectId?: string;
  rootId?: string;
  targetRef: RefCallback<HTMLElement>;
  workspaceRoot?: string | null;
}) {
  const {
    translate: t,
    ui: { FindingMarkdown },
  } = useReviewRendererHost();
  const focusHighlighted = useTransientReviewFocusHighlight(focusVersion);
  const lineLabel = finding.endLine && finding.endLine !== finding.startLine
    ? `${finding.startLine}-${finding.endLine}`
    : String(finding.startLine);
  return (
    <article
      className={[
        'desktop-review-finding',
        focusHighlighted ? 'is-focused' : '',
      ].filter(Boolean).join(' ')}
      data-review-finding-line={finding.startLine}
      data-review-finding-path={normalizeReviewFocusPath(finding.path) ?? finding.path}
      ref={targetRef}
    >
      <header className="desktop-review-finding__header">
        <strong>[{finding.priority}] {finding.title}</strong>
        {locationAvailable ? (
          <Button variant="ghost"
            className="desktop-review-finding__location"
            title={`${finding.path}:${lineLabel}`}
            type="button"
            onClick={() => onOpenWorkspaceFile(finding.path, finding.startLine)}
          >
            {reviewFilePathParts(finding.path).filename}:{lineLabel}
          </Button>
        ) : (
          <span
            className="desktop-review-finding__location is-unavailable"
            title={`${finding.path}:${lineLabel} · ${t('feature.review.workspace.file.outsideProject')}`}
          >
            {reviewFilePathParts(finding.path).filename}:{lineLabel}
          </span>
        )}
      </header>
      {finding.body ? (
        <div className="desktop-review-finding__body">
          <FindingMarkdown
            content={finding.body}
            projectId={projectId}
            rootId={rootId}
            workspaceRoot={workspaceRoot ?? undefined}
            onOpenWorkspaceFile={onOpenWorkspaceFile}
          />
        </div>
      ) : null}
    </article>
  );
}

function useTransientReviewFocusHighlight(
  focusVersion: number | undefined,
): boolean {
  const [highlightVersion, setHighlightVersion] = useState<number | null>(null);
  useEffect(() => {
    if (focusVersion === undefined) return undefined;
    setHighlightVersion(focusVersion);
    const timer = window.setTimeout(() => {
      setHighlightVersion((current) => (
        current === focusVersion ? null : current
      ));
    }, REVIEW_FOCUS_HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [focusVersion]);
  return focusVersion !== undefined && highlightVersion === focusVersion;
}

function pierreLineNumberFromEvent(event: MouseEvent): number | undefined {
  for (const target of event.nativeEvent.composedPath()) {
    if (!(target instanceof HTMLElement)) continue;
    const line = Number(target.dataset.line);
    if (Number.isSafeInteger(line) && line > 0) return line;
  }
  return undefined;
}
