import { getDocumentPreviewFormat, type WorkspaceFileRead } from '@setsuna-desktop/contracts';
import { isDesignDocumentPath } from '@setsuna-desktop/feature-design/contracts';
import { useMemo, useState } from 'react';
import { readBrowserStorageValue, writeBrowserStorageValue } from '../../../shared/preferences/browserStorage.js';
import type { WorkspaceFileFocusRequest } from '../model.js';

export type WorkspaceFileViewMode = 'source' | 'preview';

export function useWorkspaceFileViewMode(file: WorkspaceFileRead | null, focus: WorkspaceFileFocusRequest | null) {
  const format = file && getDocumentPreviewFormat(file.path);
  const hasSource = file && (!file.preview || file.preview.kind === 'text') && !isDesignDocumentPath(file.path)
    && (!format || format === 'csv');
  const canPreview = Boolean(hasSource && /\.(md|markdown|mdown|mkd|csv|html?)$/i.test(file.path));
  // A request to reveal a source line must leave preview, even in the same file.
  const revealLine = Boolean(file && focus?.path === file.path);
  const key = JSON.stringify([file?.projectId, file?.rootId, file?.path, revealLine ? focus?.version : null]);
  const [selection, setSelection] = useState<{ key: string; mode: WorkspaceFileViewMode } | null>(null);
  const mode = !canPreview ? 'source'
    : selection?.key === key ? selection.mode : revealLine ? 'source' : 'preview';
  return { canPreview, mode, showingSource: Boolean(hasSource && mode === 'source'),
    setMode: (next: WorkspaceFileViewMode) => setSelection({ key, mode: next }) };
}

export function useWorkspaceFileLineWrap(projectId: string | undefined) {
  const key = projectId ? `setsuna-desktop:file-line-wrap:${projectId}` : null;
  const saved = useMemo(() => key ? readBrowserStorageValue(key) : null, [key]);
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const enabled = (key ? choices[key] : undefined) ?? (saved !== 'nowrap');
  function toggle() {
    if (!key) return;
    setChoices((current) => ({ ...current, [key]: !enabled }));
    writeBrowserStorageValue(key, enabled ? 'nowrap' : 'wrap');
  }
  return { enabled, toggle };
}
