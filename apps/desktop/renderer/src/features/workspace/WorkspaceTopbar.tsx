import type { WorkspaceProject } from '@setsuna-desktop/contracts';
import type { ReactNode } from 'react';
import { DesktopPanelHeader, type DesktopPanelPlacement } from './DesktopPanelHeader.js';
import type { PanelTabMenu } from './PanelTabContextMenu.js';
import type { DesktopPanelDropPlacement, DesktopPanelTab } from './model.js';

export function WorkspaceTopbar({
  actions,
  activePanelId,
  panels,
  project,
  unsavedFilePath,
  isFileDirty,
  bottomPanelOpen,
  getTabMenu,
  onClosePanel,
  onClosePanels,
  onOpenOverview,
  onMovePanel,
  onSelectPanel,
  onReorderPanels,
  onToggleTerminal,
  onToggleWorkspace,
}: {
  actions?: ReactNode;
  activePanelId: string | null;
  panels: DesktopPanelTab[];
  project?: WorkspaceProject;
  unsavedFilePath?: string | null;
  isFileDirty?: (path: string, rootId?: string) => boolean;
  bottomPanelOpen: boolean;
  getTabMenu: PanelTabMenu;
  onClosePanel: (panelId: string) => void;
  onClosePanels: (panelIds: readonly string[]) => void;
  onOpenOverview: () => void;
  onMovePanel: (
    panelId: string,
    targetPlacement: DesktopPanelPlacement,
    targetPanelId: string | null,
    placement: DesktopPanelDropPlacement,
  ) => void;
  onSelectPanel: (panelId: string) => void;
  onReorderPanels: (panelId: string, targetPanelId: string, placement: DesktopPanelDropPlacement) => void;
  onToggleTerminal: () => void;
  onToggleWorkspace: () => void;
}) {
  const activePanel = panels.find((panel) => panel.id === activePanelId) ?? panels[0] ?? null;

  if (!activePanel) return null;

  return (
    <div className="desktop-workspace-toolbar">
      <DesktopPanelHeader
        actions={actions}
        activePanel={activePanel.type}
        activePanelId={activePanel.id}
        bottomBarActive={bottomPanelOpen}
        getTabMenu={getTabMenu}
        onClose={onToggleWorkspace}
        onClosePanel={onClosePanel}
        onClosePanels={onClosePanels}
        onMovePanel={onMovePanel}
        onAddPanel={onOpenOverview}
        onReorderPanels={onReorderPanels}
        onSelectPanel={onSelectPanel}
        onToggleBottomTerminal={onToggleTerminal}
        panels={panels}
        placement="side"
        project={project}
        unsavedFilePath={unsavedFilePath}
        isFileDirty={isFileDirty}
      />
    </div>
  );
}
