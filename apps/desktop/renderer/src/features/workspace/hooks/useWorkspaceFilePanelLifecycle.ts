import { useCallback, useEffect, useRef } from 'react';
import type { ChatComposerTargetIdentity } from '../../chat/hooks/useChatComposerSession.js';
import { isFileWorkspacePanel, type DesktopPanelSlot } from '../model.js';
import { workspaceEntryParent } from '../workspaceEntryPaths.js';
import type { DesktopWorkspacePanelsState } from './useDesktopWorkspacePanels.js';
import type { ProjectWorkspaceState } from './useProjectWorkspace.js';
import { useWorkspaceEntriesSync } from './useWorkspaceEntriesSync.js';

/** Bind the shared document to tab identity, including selection changes caused by closing or restoring tabs. */
export function useWorkspaceFilePanelLifecycle({ panels, workspace, projectId, workspaceRoot, rootId, targetIdentity }: {
  panels: DesktopWorkspacePanelsState;
  workspace: ProjectWorkspaceState;
  projectId: string | null;
  workspaceRoot?: string;
  rootId?: string;
  targetIdentity: ChatComposerTargetIdentity;
}) {
  const activeFilePanel = [panels.sideActivePanel, panels.bottomActivePanel]
    .find((panel) => panel && isFileWorkspacePanel(panel));
  const activeFilePath = activeFilePanel?.type === 'file' ? activeFilePanel.filePath : undefined;
  const previewIsOpen = [...panels.sidePanelSlot.panels, ...panels.bottomPanelSlot.panels]
    .some((panel) => panel.type === 'file' && panel.filePath === workspace.filePreview?.path && panel.rootId === workspace.filePreview?.rootId);
  const latest = useRef({ panels, workspace, projectId, targetIdentity });
  latest.current = { panels, workspace, projectId, targetIdentity };

  useEffect(() => {
    const current = latest.current.workspace;
    if (projectId && activeFilePath) {
      if (current.filePreview?.projectId !== projectId || current.filePreview.path !== activeFilePath || current.filePreview.rootId !== activeFilePanel?.rootId) {
        // Loading an existing selection must not reveal a restored or newly collapsed panel.
        void current.openRootFile(activeFilePath, undefined, activeFilePanel?.rootId, { revealPanel: false });
      }
    } else if (!previewIsOpen && current.filePreview) {
      current.clearFilePreview();
    }
    // A read for a closed tab must never reopen that tab when its response arrives.
    return current.cancelFilePreviewRequests;
  }, [activeFilePanel?.id, activeFilePath, previewIsOpen, projectId, rootId, targetIdentity]);

  const watchEntries = useCallback((paths: string[], changed: () => void) => {
    if (!workspaceRoot) return () => undefined;
    return window.setsunaDesktop?.desktop?.watchWorkspaceEntries?.(workspaceRoot, paths, changed)
      ?? (() => undefined);
  }, [workspaceRoot]);
  useWorkspaceEntriesSync({
    enabled: Boolean(workspaceRoot && activeFilePath && workspace.filePreview?.path === activeFilePath)
      && !workspace.fileDraft.dirty && !workspace.fileDraft.saving && !workspace.entryOperationPending,
    identity: JSON.stringify([targetIdentity, projectId, rootId, activeFilePath]),
    directoryPaths: activeFilePath ? [workspaceEntryParent(activeFilePath)] : [],
    watchEntries,
    refresh: workspace.refreshFilePreview,
  });

  const closePanels = useCallback(async (slot: DesktopPanelSlot, panelIds?: readonly string[]) => {
    const current = latest.current;
    const slotState = slot === 'side' ? current.panels.sidePanelSlot : current.panels.bottomPanelSlot;
    const ids = panelIds ? new Set(panelIds) : null;
    const closing = ids ? slotState.panels.filter((panel) => ids.has(panel.id)) : slotState.panels;
    if (!closing.length) return;
    const { projectId, targetIdentity } = current;
    const files = closing.flatMap((panel) => panel.type === 'file' && panel.filePath && projectId
      ? [{ projectId, rootId: panel.rootId, path: panel.filePath }] : []);
    const isCurrent = () => latest.current.targetIdentity === targetIdentity && latest.current.projectId === projectId;
    if (files.length && !await current.workspace.fileDraft.confirmDiscardChanges(files, isCurrent)) return;
    if (!isCurrent()) return;
    if (panelIds) current.panels.closeDesktopPanelItems(slot, closing.map((panel) => panel.id));
    else current.panels.closeDesktopPanelSlot(slot);
  }, []);

  const closeDesktopPanelItem = useCallback((slot: DesktopPanelSlot, panelId: string) => closePanels(slot, [panelId]), [closePanels]);
  const closeDesktopPanelItems = useCallback((slot: DesktopPanelSlot, panelIds: readonly string[]) => closePanels(slot, panelIds), [closePanels]);
  const closeDesktopPanelSlot = useCallback((slot: DesktopPanelSlot) => closePanels(slot), [closePanels]);
  const closeActiveSidePanel = useCallback(() => {
    const current = latest.current.panels;
    if (current.sidePanelVisible && current.sideActivePanel) return closePanels('side', [current.sideActivePanel.id]);
  }, [closePanels]);

  return { closeDesktopPanelItem, closeDesktopPanelItems, closeDesktopPanelSlot, closeActiveSidePanel };
}
