import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DesktopDiffFile, DesktopDiffSummary, DesktopReviewFocusRequest } from '../../contracts/index.js';
import { resolveReviewFile } from '../review-findings.js';

const EMPTY_FILES: DesktopDiffFile[] = [];
const reviewFilePathCollator = new Intl.Collator('en', {
  numeric: true,
  sensitivity: 'base',
});

type FileSelection = {
  path: string;
  navigation?: { previousFocusKey: string | null; request: DesktopReviewFocusRequest };
};

/** A navigator click and an incoming review finding both use the diff's file navigation. */
export function useReviewFileSelection({ summary, selectionKey, focusRequest }: {
  summary: DesktopDiffSummary | null;
  selectionKey: string;
  focusRequest?: DesktopReviewFocusRequest | null;
}) {
  const [selectionByKey, setSelectionByKey] = useState<Record<string, FileSelection>>({});
  const sourceFiles = summary?.files ?? EMPTY_FILES;
  const files = useMemo(
    () => [...sourceFiles].sort((left, right) => reviewFilePathCollator.compare(left.path, right.path)),
    [sourceFiles],
  );
  const saved = selectionByKey[selectionKey];
  const focusKey = focusRequest ? JSON.stringify([focusRequest.path, focusRequest.version]) : null;
  // A tree selection takes precedence until a new request arrives from the conversation.
  const navigation = saved?.navigation;
  const navigatorRequest = navigation?.previousFocusKey === focusKey ? navigation.request : null;
  const externalFile = useMemo(() => (
    focusRequest?.path ? resolveReviewFile(summary, focusRequest.path) : null
  ), [focusRequest?.path, summary]);
  const savedFile = saved && files.find((file) => file.path === saved.path);
  const focusedFile = navigatorRequest ? savedFile : externalFile;
  const selectedFile = focusedFile ?? savedFile ?? files[0] ?? null;
  const selectedFocusRequest = navigatorRequest ?? focusRequest;
  const externalFocusPath = navigatorRequest ? undefined : externalFile?.path;

  useEffect(() => {
    if (!externalFocusPath) return;
    setSelectionByKey((current) => {
      const previous = current[selectionKey];
      if (previous?.path === externalFocusPath && !previous.navigation) return current;
      return { ...current, [selectionKey]: { path: externalFocusPath } };
    });
  }, [externalFocusPath, selectionKey]);

  const selectFile = useCallback((filePath: string) => {
    setSelectionByKey((current) => {
      // Keep repeated tree clicks distinct from the host's positive focus versions.
      const version = (current[selectionKey]?.navigation?.request.version ?? 0) - 1;
      const request = { path: filePath, version };
      return {
        ...current,
        [selectionKey]: { path: filePath, navigation: { previousFocusKey: focusKey, request } },
      };
    });
  }, [focusKey, selectionKey]);

  return {
    files,
    selectedFile,
    selectedFocusRequest: focusedFile || selectedFocusRequest?.finding ? selectedFocusRequest : null,
    selectFile,
  };
}
