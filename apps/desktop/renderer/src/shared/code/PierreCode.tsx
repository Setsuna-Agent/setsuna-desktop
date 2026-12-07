import {
  DEFAULT_VIRTUAL_FILE_METRICS,
  getSingularPatch,
  setLanguageOverride,
  type FileDiff as PierreFileDiff,
  type FileDiffContentsLoader,
  type PostRenderPhase,
} from '@pierre/diffs';
import {
  CodeView,
  File,
  FileDiff,
  Virtualizer,
  type CodeViewHandle,
  type CodeViewItem,
  type CodeViewReactOptions,
  type FileContents,
  type DiffLineAnnotation,
  type FileOptions,
  type FileDiffProps,
} from '@pierre/diffs/react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type ReactNode,
  type RefCallback,
  type RefObject,
} from 'react';
import { useCodeAppearance } from './CodeAppearanceProvider.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { inferPatchLanguageOverride } from './patchLanguage.js';
import { useCodeViewFind } from './useCodeViewFind.js';
import { useDiffFind } from './useDiffFind.js';
import scrollbarCSS from '../styles/scrollbars.css?raw';
import contentFindCSS from '../styles/content-find-highlights.css?raw';
import diffCSS from '../styles/code-diff.css?raw';

type CodeFileViewProps = {
  cacheKey?: string;
  className?: string;
  codeViewLayout?: CodeViewReactOptions<undefined>['layout'];
  containerRef?: RefCallback<HTMLDivElement>;
  contents: string;
  disableBackground?: boolean;
  language?: string;
  lineFocusRequest?: { line: number; version: number };
  name: string;
  showHeader?: boolean;
  showLineNumbers?: boolean;
  style?: CSSProperties;
  unsafeCSS?: string;
  virtualized?: boolean;
  wrap?: boolean;
};

type CodePatchViewProps = {
  children?: ReactNode;
  className?: string;
  layout?: 'split' | 'unified';
  lineAnnotations?: DiffLineAnnotation<ReactNode>[];
  loadDiffFiles?: FileDiffContentsLoader;
  onPostRender?: (
    node: HTMLElement,
    instance: PierreFileDiff<ReactNode>,
    phase: PostRenderPhase,
  ) => unknown;
  patch: string;
  renderGutterUtility?: FileDiffProps<ReactNode>['renderGutterUtility'];
  showHeader?: boolean;
  virtualized?: boolean;
  wrap?: boolean;
};

export const pierreSurfaceStyle = {
  '--diffs-font-family': 'var(--app-code-font-family)',
  '--diffs-header-font-family': 'var(--app-font-family)',
  '--diffs-font-size': '12px',
  '--diffs-line-height': '20px',
} as CSSProperties;

// Match code-diff.css so virtual scrolling uses the visible first-line position.
const pierreDiffMetrics = { ...DEFAULT_VIRTUAL_FILE_METRICS, paddingTop: 0 };

export function CodeFileView({
  cacheKey,
  className,
  codeViewLayout,
  containerRef,
  contents,
  disableBackground = false,
  language,
  lineFocusRequest,
  name,
  showHeader = false,
  showLineNumbers = true,
  style,
  unsafeCSS,
  virtualized = false,
  wrap = false,
}: CodeFileViewProps) {
  const codeViewRef = useRef<CodeViewHandle<undefined>>(null);
  const options = usePierreFileOptions({
    disableBackground,
    layout: codeViewLayout,
    showHeader,
    showLineNumbers,
    unsafeCSS,
    wrap,
  });
  const file = useMemo<FileContents>(() => ({
    cacheKey,
    contents,
    ...(language ? { lang: language } : {}),
    name,
  }), [cacheKey, contents, language, name]);
  const codeViewVersion = useMemo(
    () => cacheKey ? undefined : codeContentsVersion(contents),
    [cacheKey, contents],
  );
  const itemId = cacheKey ?? name;
  const findContainerRef = useCodeViewFind(codeViewRef, itemId, contents);
  const setContainerRef = useCallback((container: HTMLDivElement | null) => {
    findContainerRef(container);
    containerRef?.(container);
  }, [containerRef, findContainerRef]);
  const codeViewItems = useMemo<readonly CodeViewItem<undefined>[]>(() => [{
    id: itemId,
    type: 'file',
    file,
    version: codeViewVersion,
  }], [codeViewVersion, file, itemId]);
  useCodeViewLineFocus(codeViewRef, itemId, lineFocusRequest, virtualized);
  const surface = (
    <File
      className={['setsuna-pierre-surface', className].filter(Boolean).join(' ')}
      disableWorkerPool
      file={file}
      options={options}
      style={style ? { ...pierreSurfaceStyle, ...style } : pierreSurfaceStyle}
    />
  );

  if (typeof window === 'undefined') {
    return <pre className={className}><code>{contents}</code></pre>;
  }
  return virtualized ? (
    <CodeView
      className={['setsuna-pierre-surface', className].filter(Boolean).join(' ')}
      containerRef={setContainerRef}
      disableWorkerPool
      items={codeViewItems}
      options={options}
      ref={codeViewRef}
      style={style ? { ...pierreSurfaceStyle, ...style } : pierreSurfaceStyle}
    />
  ) : surface;
}

export function useCodeViewLineFocus(
  codeViewRef: RefObject<CodeViewHandle<undefined> | null>,
  itemId: string,
  request: { line: number; version: number } | undefined,
  enabled = true,
) {
  useEffect(() => {
    if (!enabled || !request) return;
    codeViewRef.current?.scrollTo({
      type: 'line',
      id: itemId,
      lineNumber: request.line,
      align: 'center',
      behavior: 'instant',
    });
  }, [codeViewRef, enabled, itemId, request?.line, request?.version]);
}

export function CodePatchView({
  children,
  className,
  layout = 'unified',
  lineAnnotations,
  loadDiffFiles,
  onPostRender,
  patch,
  renderGutterUtility,
  showHeader = false,
  virtualized = false,
  wrap = false,
}: CodePatchViewProps) {
  const surface = (
    <CodePatchSurface
      className={className}
      key={loadDiffFiles ? patch : undefined}
      layout={layout}
      lineAnnotations={lineAnnotations}
      loadDiffFiles={loadDiffFiles}
      onPostRender={onPostRender}
      patch={patch}
      renderGutterUtility={renderGutterUtility}
      showHeader={showHeader}
      wrap={wrap}
    />
  );

  if (typeof window === 'undefined') {
    return (
      <>
        <pre className={className}><code>{patch}</code></pre>
        {children}
      </>
    );
  }
  return (
    <>
      {virtualized ? <Virtualizer className="setsuna-pierre-virtualizer">{surface}</Virtualizer> : surface}
      {children}
    </>
  );
}

function CodePatchSurface({ className, layout, lineAnnotations, loadDiffFiles, onPostRender, patch, renderGutterUtility, showHeader, wrap }:
  Omit<CodePatchViewProps, 'children' | 'virtualized'>) {
  const fileDiff = useMemo(() => {
    const parsed = getSingularPatch(patch);
    // The patch includes the Git blob IDs. Same-path reviews can have different highlights and context.
    parsed.cacheKey = patch;
    const language = inferPatchLanguageOverride(parsed.name, patch);
    return language ? setLanguageOverride(parsed, language) : parsed;
  }, [patch]);
  // Read the nearest virtualizer here, including CodePatchView's optional wrapper.
  const findPostRender = useDiffFind(fileDiff);
  const postRender = useCallback<NonNullable<CodePatchViewProps['onPostRender']>>((node, instance, phase) => {
    findPostRender(node, instance, phase);
    onPostRender?.(node, instance, phase);
  }, [findPostRender, onPostRender]);
  const options = usePierreDiffOptions<ReactNode>({ enableGutterUtility: Boolean(renderGutterUtility), layout, loadDiffFiles, onPostRender: postRender, showHeader, wrap });
  return <FileDiff className={['setsuna-pierre-surface', className].filter(Boolean).join(' ')}
    disableWorkerPool fileDiff={fileDiff} lineAnnotations={lineAnnotations} metrics={pierreDiffMetrics} options={options}
    renderAnnotation={(annotation) => annotation.metadata} renderGutterUtility={renderGutterUtility} style={pierreSurfaceStyle} />;
}

export function usePierreFileOptions({
  disableBackground = false,
  layout,
  showHeader = false,
  showLineNumbers = true,
  unsafeCSS,
  wrap = false,
}: {
  disableBackground?: boolean;
  layout?: CodeViewReactOptions<undefined>['layout'];
  showHeader?: boolean;
  showLineNumbers?: boolean;
  unsafeCSS?: string;
  wrap?: boolean;
} = {}): FileOptions<undefined> & CodeViewReactOptions<undefined> {
  const appearance = useCodeAppearance();
  return useMemo<FileOptions<undefined> & CodeViewReactOptions<undefined>>(() => ({
    disableBackground,
    disableFileHeader: !showHeader,
    disableLineNumbers: !showLineNumbers,
    lineHoverHighlight: 'both',
    ...(layout ? { layout } : {}),
    overflow: wrap ? 'wrap' : 'scroll',
    theme: appearance.themes,
    themeType: appearance.resolvedTheme,
    // Shadow DOM needs the shared rules too; viewport-specific CSS may still hide a mirrored scrollbar.
    unsafeCSS: `${scrollbarCSS}\n${contentFindCSS}\n${unsafeCSS ?? ''}`,
  }), [appearance.resolvedTheme, appearance.themes, disableBackground, layout, showHeader, showLineNumbers, unsafeCSS, wrap]);
}

export function usePierreDiffOptions<LAnnotation = undefined>({
  enableGutterUtility = false,
  layout = 'unified',
  loadDiffFiles,
  onPostRender,
  showHeader = false,
  wrap = false,
}: {
  enableGutterUtility?: boolean;
  layout?: 'split' | 'unified';
  loadDiffFiles?: FileDiffContentsLoader;
  onPostRender?: (
    node: HTMLElement,
    instance: PierreFileDiff<LAnnotation>,
    phase: PostRenderPhase,
  ) => unknown;
  showHeader?: boolean;
  wrap?: boolean;
} = {}): NonNullable<FileDiffProps<LAnnotation>['options']> {
  const appearance = useCodeAppearance();
  const { t } = useI18n();
  return useMemo(() => ({
    diffIndicators: 'bars' as const,
    diffStyle: layout,
    enableGutterUtility,
    disableFileHeader: !showHeader,
    ...(loadDiffFiles ? { loadDiffFiles, expansionLineCount: 50, collapsedContextThreshold: 0 } : {}),
    hunkSeparators: 'line-info' as const,
    hunkSeparatorLabels: {
      formatLines: (count: number | undefined) => count === undefined ? t('code.diff.unknownUnmodifiedLines')
        : t(count === 1 ? 'code.diff.unmodifiedLine' : 'code.diff.unmodifiedLines', { count }),
      expandDown: t('code.diff.expandDown'),
      expandUp: t('code.diff.expandUp'),
      expandAll: t('code.diff.expandAll'),
    },
    lineDiffType: 'none' as const,
    lineHoverHighlight: 'both' as const,
    onPostRender,
    overflow: wrap ? 'wrap' as const : 'scroll' as const,
    theme: appearance.themes,
    themeType: appearance.resolvedTheme,
    unsafeCSS: `${scrollbarCSS}\n${contentFindCSS}\n${diffCSS}`,
  }), [appearance.resolvedTheme, appearance.themes, enableGutterUtility, layout, loadDiffFiles, onPostRender, showHeader, t, wrap]);
}

function codeContentsVersion(contents: string): number {
  let hash = 2_166_136_261;
  for (let index = 0; index < contents.length; index += 1) {
    hash = Math.imul(hash ^ contents.charCodeAt(index), 16_777_619);
  }
  return hash >>> 0;
}
