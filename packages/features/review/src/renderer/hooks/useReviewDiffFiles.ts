import type { FileDiffContentsLoader } from '@pierre/diffs';
import { useEffect, useMemo, useRef } from 'react';
import type { DesktopDiffFile } from '../../contracts/index.js';
import { useReviewRendererHost } from '../host.js';
import type { ReviewPathContext } from '../review-types.js';

export function useReviewDiffFiles(file: DesktopDiffFile, pathContext: ReviewPathContext, beforePath: string | null, afterPath: string | null) {
  const { bridge, notifyError, translate: t } = useReviewRendererHost();
  const { baseRef, revisions, source, workspaceRoot } = pathContext;
  const activeLoader = useRef<FileDiffContentsLoader>();
  const loader = useMemo<FileDiffContentsLoader | undefined>(() => {
    // Recorded tool excerpts and truncated patches cannot identify both complete versions.
    if (!bridge || !workspaceRoot || !file.patch || file.truncated || source === 'latest' || !beforePath || !afterPath) return;
    const read = async (side: 'before' | 'after', filePath: string, expectedObjectId?: string) => {
      const result = await bridge.readTextFile(workspaceRoot, { source, baseRef, revisions, side, filePath, expectedObjectId });
      if (!result.ok) throw new Error(result.error);
      return { name: filePath, contents: result.content };
    };
    const load: FileDiffContentsLoader = async (diff) => {
      try {
        const [oldFile, newFile] = await Promise.all([
          read('before', beforePath, diff.prevObjectId),
          read('after', afterPath, diff.newObjectId),
        ]);
        return { oldFile, newFile };
      } catch (error) {
        if (activeLoader.current === load) notifyError(t('feature.review.workspace.file.documentUnavailable'));
        throw error;
      }
    };
    return load;
  }, [afterPath, baseRef, beforePath, bridge, file.patch, file.truncated, notifyError, revisions, source, t, workspaceRoot]);
  useEffect(() => {
    activeLoader.current = loader;
    return () => { activeLoader.current = undefined; };
  }, [loader]);
  return loader;
}
