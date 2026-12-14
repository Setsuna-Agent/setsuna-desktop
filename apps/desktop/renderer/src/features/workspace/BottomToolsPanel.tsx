import type { WorkspaceProject } from '@setsuna-desktop/contracts';
import { ResizeHandle } from '@setsuna-desktop/renderer-ui';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { DesktopPanelHeader } from './DesktopPanelHeader.js';
import type {
  DesktopPanelDropPlacement,
  DesktopPanelSlot,
  DesktopPanelTab,
} from './model.js';

export function BottomToolsPanel({
  activePanel,
  children,
  panels,
  project,
  unsavedFilePath,
  isFileDirty,
  onActivatePanel,
  onClosePanel,
  onHide,
  onMovePanel,
  onNewTerminal,
  onReorderPanels,
  onResizeStep,
  onResizeStart,
  resizeMax,
  resizeMin,
  resizeValue,
}: {
  activePanel: DesktopPanelTab;
  children?: ReactNode;
  panels: DesktopPanelTab[];
  project?: WorkspaceProject;
  unsavedFilePath?: string | null;
  isFileDirty?: (path: string, rootId?: string) => boolean;
  onActivatePanel: (panelId: string) => void;
  onClosePanel: (panelId: string) => void;
  onHide: () => void;
  onMovePanel: (
    panelId: string,
    targetPlacement: DesktopPanelSlot,
    targetPanelId: string | null,
    placement: DesktopPanelDropPlacement,
  ) => void;
  onNewTerminal: () => void;
  onReorderPanels: (panelId: string, targetPanelId: string, placement: DesktopPanelDropPlacement) => void;
  onResizeStep: (delta: number) => void;
  onResizeStart: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  resizeMax: number;
  resizeMin: number;
  resizeValue: number;
}) {
  const { t } = useI18n();

  return (
    <section className="bottom-panel" data-workspace-panel-slot="bottom" aria-label={t('workspace.bottom.tools')}>
      <ResizeHandle
        className="bottom-panel__resize-handle"
        type="button"
        role="separator"
        aria-orientation="horizontal"
        aria-label={t('workspace.bottom.resize')}
        aria-valuemin={resizeMin}
        aria-valuemax={resizeMax}
        aria-valuenow={resizeValue}
        title={t('workspace.bottom.resizeHint')}
        onPointerDown={onResizeStart}
        onKeyDown={(event) => {
          if (event.key === 'ArrowUp') {
            event.preventDefault();
            onResizeStep(16);
          } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            onResizeStep(-16);
          }
        }}
      />
      <DesktopPanelHeader
        activePanel={activePanel.type}
        activePanelId={activePanel.id}
        panels={panels}
        placement="bottom"
        project={project}
        unsavedFilePath={unsavedFilePath}
        isFileDirty={isFileDirty}
        onClose={onHide}
        onClosePanel={onClosePanel}
        onMovePanel={onMovePanel}
        onAddPanel={onNewTerminal}
        onReorderPanels={onReorderPanels}
        onSelectPanel={onActivatePanel}
      />
      <div className="bottom-panel__body" role="tabpanel">
        {children}
      </div>
    </section>
  );
}
