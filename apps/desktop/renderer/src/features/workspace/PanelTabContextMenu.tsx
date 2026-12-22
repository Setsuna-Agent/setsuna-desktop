import { CloseIcon, PanelPlacementIcon, type MenuProps } from '@setsuna-desktop/renderer-ui';
import { useState, type ReactElement } from 'react';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { ContextMenu } from '../../shared/ui/ContextMenu.js';
import type { DesktopPanelTab } from './model.js';

export type PanelTabMenu = (panel: DesktopPanelTab) => MenuProps;

export function PanelTabContextMenu({ children, panel, panels, disabled, getTabMenu, onClosePanels, onMoveToBottom, onOpenChange }: {
  children: ReactElement;
  panel: DesktopPanelTab;
  panels: readonly DesktopPanelTab[];
  disabled?: boolean;
  getTabMenu?: PanelTabMenu;
  onClosePanels(panelIds: readonly string[]): void;
  onMoveToBottom?: () => void;
  onOpenChange(open: boolean): void;
}) {
  const { t } = useI18n();
  const [contentMenu, setContentMenu] = useState<MenuProps>();
  const index = panels.findIndex((item) => item.id === panel.id);
  const actions = [
    ['workspace.panel.closeTab', [panel.id]],
    ['workspace.panel.closeOtherTabs', panels.filter((item) => item.id !== panel.id).map((item) => item.id)],
    ['workspace.panel.closeTabsToRight', panels.slice(index + 1).map((item) => item.id)],
    ['workspace.panel.closeAllTabs', panels.map((item) => item.id)],
  ] as const;

  const items = contentMenu?.items ?? [];
  return <ContextMenu
    trigger={['contextMenu']}
    disabled={disabled || index < 0}
    onOpenChange={(open) => {
      // Build only the requested menu and keep its URL or document fixed while it is open.
      setContentMenu(open ? getTabMenu?.(panel) : undefined);
      onOpenChange(open);
    }}
    onContextMenu={(event) => event.stopPropagation()}
    onCloseAutoFocus={(event) => {
      // Radix restores focus asynchronously. Don't dismiss a menu opened in the meantime.
      if (document.activeElement?.closest('[role="menu"]')) event.preventDefault();
    }}
    menu={{ ...contentMenu, items: [
      ...items,
      items.length > 0 && { type: 'divider' },
      onMoveToBottom ? { key: 'move-bottom', label: t('workspace.panel.moveToBottom'),
        icon: <PanelPlacementIcon placement="bottom" />, onClick: onMoveToBottom } : null,
      ...actions.map(([key, panelIds]) => ({
        key, label: t(key), icon: <CloseIcon size={14} />, disabled: panelIds.length === 0,
        onClick: () => onClosePanels(panelIds),
      })),
    ] }}>
    {children}
  </ContextMenu>;
}
