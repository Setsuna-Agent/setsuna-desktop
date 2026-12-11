import { useLayoutEffect, useRef, useState } from 'react';
import type { WorkspaceFileFocusRequest } from '../model.js';
import { FILE_TREE_MIN_WIDTH } from '../workspaceFileTree.js';
import type { WorkspaceFileRevealRequest } from './useWorkspaceFileTree.js';

export const FILE_PREVIEW_MIN_WIDTH = 280;
const SPLIT_MIN_WIDTH = FILE_PREVIEW_MIN_WIDTH + FILE_TREE_MIN_WIDTH;

export function useWorkspaceFilePanelLayout({
  enabled, panelKey, directoryOnly, preferredTreeVisible, revealTarget, focusRequest, onToggleTree,
}: {
  enabled: boolean;
  panelKey: string;
  directoryOnly: boolean;
  preferredTreeVisible: boolean;
  revealTarget: WorkspaceFileRevealRequest | null;
  focusRequest: WorkspaceFileFocusRequest | null;
  onToggleTree(): void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  const [narrow, setNarrow] = useState(false);
  const [compactView, setCompactView] = useState(() => ({
    panelKey, revealTarget, focusRequest, showTree: Boolean(revealTarget && !focusRequest),
  }));

  // Keep the directory open until a different file actually opens. A reveal request can also open it in place.
  const fileChanged = compactView.panelKey !== panelKey;
  const revealRequested = Boolean(revealTarget && compactView.revealTarget !== revealTarget);
  const lineRequested = Boolean(focusRequest && compactView.focusRequest !== focusRequest);
  if (fileChanged || revealRequested || lineRequested) {
    setCompactView({
      panelKey, revealTarget, focusRequest,
      showTree: revealRequested || (fileChanged && Boolean(revealTarget && !focusRequest)),
    });
  }

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!enabled || !panel) return;
    const measure = () => {
      const width = panel.clientWidth;
      if (width > 0) setNarrow(width < SPLIT_MIN_WIDTH);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [enabled]);

  const compact = enabled && narrow;
  const treeVisible = compact ? directoryOnly || compactView.showTree : preferredTreeVisible;
  const showFilePreview = () => {
    setCompactView((current) => current.showTree ? { ...current, showTree: false } : current);
  };
  const toggleTreeVisible = () => {
    if (compact) setCompactView((current) => ({ ...current, showTree: !current.showTree }));
    else onToggleTree();
  };
  return { panelRef, compact, treeVisible, toggleTreeVisible, showFilePreview };
}
