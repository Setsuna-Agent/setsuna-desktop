import { useCallback, useEffect } from 'react';
import type { BrowserChildThreadKind, BrowserOpenNewTabRequest } from '@setsuna-desktop/feature-browser/contracts';
import { useSideConversationFeatureService } from '../../../composition/SideConversationFeatureBoundary.js';
import { chatComposerTargetIdentity } from '../../chat/session/chatComposerIdentity.js';
import { addPanelToSlotState, createBrowserPanel, type DesktopPanelSlot, type DesktopPanelTab } from '../model.js';
import type { DesktopWorkspacePanelLayout, useDesktopWorkspacePanelSession } from './useDesktopWorkspacePanelSession.js';

export function createBrowserPanelTab(url?: string, tabId?: string): DesktopPanelTab {
  return createBrowserPanel(tabId ?? `browser-${crypto.randomUUID()}`, url);
}

function appendBrowser(layout: DesktopWorkspacePanelLayout, panel: DesktopPanelTab): DesktopWorkspacePanelLayout {
  return { ...layout, sidePanelExpanded: true, sidePanelSlot: addPanelToSlotState(layout.sidePanelSlot, panel) };
}

export function useWorkspaceBrowserPanels(
  addPanel: (slot: DesktopPanelSlot, panel: DesktopPanelTab) => void,
  closeMenus: () => void,
  { removePanels, updateLayoutForIdentity, updateLayoutContainingPanel }: Pick<ReturnType<typeof useDesktopWorkspacePanelSession>,
    'removePanels' | 'updateLayoutForIdentity' | 'updateLayoutContainingPanel'>,
) {
  const sideConversations = useSideConversationFeatureService();
  useEffect(() => sideConversations.onDiscarded(id => removePanels(panel => panel.browserOwnerThreadId === id)), [removePanels, sideConversations]);
  const openBrowserPanel = useCallback((url?: string, slot: DesktopPanelSlot = 'side', tabId?: string) => {
    closeMenus();
    addPanel(slot, createBrowserPanelTab(url, tabId));
  }, [addPanel, closeMenus]);

  const openThreadBrowserPanel = useCallback((threadId: string, url: string, tabId?: string, layoutThreadId?: string,
    ownerKind: BrowserChildThreadKind = 'side') => {
    const panel = createBrowserPanelTab(url, tabId);
    if (layoutThreadId && layoutThreadId !== threadId) {
      panel.browserOwnerThreadId = threadId;
      panel.browserOwnerKind = ownerKind;
    }
    updateLayoutForIdentity(chatComposerTargetIdentity(layoutThreadId ?? threadId, null), layout => appendBrowser(layout, panel), 'append');
  }, [updateLayoutForIdentity]);

  const openRequestedBrowserPanel = useCallback((request: BrowserOpenNewTabRequest, showChat: () => void) => {
    const { openerTabId, threadId, layoutThreadId, ownerKind, url, tabId } = request;
    if (openerTabId) {
      const panel = createBrowserPanelTab(url, tabId);
      // Resolve against the latest layout: an opener can move from a draft into a thread or close before IPC arrives.
      updateLayoutContainingPanel(openerTabId, (layout, source) => appendBrowser(layout, {
        ...panel, browserOwnerThreadId: source.browserOwnerThreadId, browserOwnerKind: source.browserOwnerKind,
      }));
    } else if (threadId) {
      openThreadBrowserPanel(threadId, url, tabId, layoutThreadId, ownerKind);
    } else if (request.openerWebContentsId === 0 || openerTabId === null) {
      // Only an explicit window action can navigate the foreground. An unknown guest has no safe fallback.
      openBrowserPanel(url, 'side', tabId);
      showChat();
    }
  }, [openBrowserPanel, openThreadBrowserPanel, updateLayoutContainingPanel]);
  return { openBrowserPanel, openRequestedBrowserPanel, openThreadBrowserPanel };
}
