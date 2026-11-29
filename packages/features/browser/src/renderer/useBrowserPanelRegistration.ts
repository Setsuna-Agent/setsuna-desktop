import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { BrowserDesktopBridge, BrowserWindowOpenMode } from '../contracts/index.js';

/** Bind the window's extension sidebar to a native guest, or prepare a blank guest for a homepage navigation. */
export function useBrowserPanelRegistration(bridge: BrowserDesktopBridge | null, tabId: string, threadId: string | null,
  mode: BrowserWindowOpenMode, webview: RefObject<{ getWebContentsId(): number } | null>, prepareGuest: () => void) {
  const registeredTabIdRef = useRef<string | null>(null);
  const pendingNativeNavigation = useRef(false);
  const [extensionWebContentsId, setExtensionWebContentsId] = useState<number>();
  useEffect(() => {
    if (!bridge || mode !== 'current-tab') return;
    return bridge.onPrepareCurrentTab?.(id => {
      if (id !== tabId) return;
      const guest = webview.current;
      if (guest && registeredTabIdRef.current === id) {
        void bridge.registerTab(id, guest.getWebContentsId(), mode, threadId).catch(() => undefined);
      } else {
        pendingNativeNavigation.current = true;
        prepareGuest();
      }
    });
  }, [bridge, mode, prepareGuest, tabId, threadId, webview]);

  const updateBrowserRegistration = useCallback((id: string, registered: boolean) => {
    if (registered) {
      registeredTabIdRef.current = id;
      setExtensionWebContentsId(webview.current?.getWebContentsId());
      const nativeNavigation = pendingNativeNavigation.current;
      pendingNativeNavigation.current = false;
      return nativeNavigation;
    }
    if (registeredTabIdRef.current === id) {
      registeredTabIdRef.current = null;
      setExtensionWebContentsId(undefined);
    }
    return false;
  }, [webview]);
  return { extensionWebContentsId, registeredTabIdRef, updateBrowserRegistration };
}
