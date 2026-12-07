import { useCallback, useState, type RefObject, type SetStateAction } from 'react';
import { useDesktopPanelResize } from '../../features/workspace/hooks/useDesktopPanelResize.js';
import { isConversationView } from '../mainViews.js';
import type { MainView } from '../types.js';
import { shouldCollapseSidebar, useDesktopSidebarAutoCollapse } from './useDesktopSidebarAutoCollapse.js';

/** Coordinates sidebar intent and workspace sizing so each layout change has one owner. */
export function useDesktopWorkbenchLayout(shellRef: RefObject<HTMLDivElement | null>, {
  activeView, bottomPanelVisible, workspaceVisible,
}: {
  activeView: MainView;
  bottomPanelVisible: boolean;
  workspaceVisible: boolean;
}) {
  const [sidebarIntent, setSidebarIntent] = useState<'collapsed' | 'expanded' | null>(null);
  const sidebarManuallyCollapsed = sidebarIntent === 'collapsed';
  const sidebarManuallyExpanded = sidebarIntent === 'expanded';
  const workspaceWithinContent = isConversationView(activeView);
  const resize = useDesktopPanelResize(shellRef, {
    bottomPanelVisible, sidebarManuallyCollapsed, sidebarManuallyExpanded, workspaceWithinContent, workspaceVisible,
  });
  const { fitWorkspaceForExpandedSidebar, sidebarWidth, workspaceLayoutWidth, workspaceNeedsSidebarSpace } = resize;
  const sidebarCanExpand = useDesktopSidebarAutoCollapse({
    shellRef,
    sidebarWidth,
    workspaceVisible: workspaceVisible && !workspaceWithinContent,
    workspaceWidth: workspaceLayoutWidth,
  });
  const sidebarCollapsed = (workspaceWithinContent && workspaceNeedsSidebarSpace) || shouldCollapseSidebar({
    canExpand: sidebarCanExpand,
    manuallyCollapsed: sidebarManuallyCollapsed,
    manuallyExpanded: sidebarManuallyExpanded,
  });
  const setSidebarCollapsed = useCallback((value: SetStateAction<boolean>) => {
    const nextCollapsed = typeof value === 'function' ? value(sidebarCollapsed) : value;
    if (!nextCollapsed && workspaceWithinContent) fitWorkspaceForExpandedSidebar();
    setSidebarIntent(nextCollapsed ? 'collapsed' : 'expanded');
  }, [fitWorkspaceForExpandedSidebar, sidebarCollapsed, workspaceWithinContent]);

  return { ...resize, sidebarCollapsed, setSidebarCollapsed };
}
