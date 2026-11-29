import type { RuntimeEvent } from '@setsuna-desktop/contracts';
import {
  BrowserFavicon,
  BrowserExtensionPanelHost,
  BrowserFeatureIcon,
  BrowserWorkspacePanelHostProvider,
  latestBrowserOpenRequest,
  type BrowserNotify,
  type BrowserScreenshotAttachmentHandler,
  type BrowserWorkspacePanelBinding,
  type BrowserWorkspacePanelHost,
} from '@setsuna-desktop/feature-browser/renderer';
import { useCallback, useEffect, type ReactNode } from 'react';
import { useToast } from '../app/providers/ToastProvider.js';

export type {
  BrowserNotify,
  BrowserScreenshotAttachmentHandler,
  BrowserWorkspacePanelBinding,
  BrowserWorkspacePanelHost,
};

export { BrowserFavicon, BrowserFeatureIcon };
export { BrowserQuickLinks, BrowserStartPageSearch } from '@setsuna-desktop/feature-browser/renderer';
export { BrowserSettingsNavigationProvider } from '@setsuna-desktop/feature-browser/renderer';

export function BrowserWindowFeatureBoundary({ children, visibleThreadId }: { children: ReactNode; visibleThreadId: string | null }) {
  const toast = useToast();
  const notify = useCallback<BrowserNotify>((tone, message) => toast.show(message, { tone }), [toast]);
  const bridge = window.setsunaDesktop?.browser;
  useEffect(() => {
    // A hot-reloaded renderer can run before either the preload or the main IPC handler has been updated.
    void bridge?.setActiveThread?.(visibleThreadId).catch(() => undefined);
  }, [bridge, visibleThreadId]);
  return <BrowserExtensionPanelHost bridge={bridge ?? null} notify={notify}>{children}</BrowserExtensionPanelHost>;
}

export function BrowserWorkspaceFeatureBoundary({
  children,
  host,
}: Readonly<{
  children: ReactNode;
  host: BrowserWorkspacePanelHost;
}>) {
  return <BrowserWorkspacePanelHostProvider host={host}>{children}</BrowserWorkspacePanelHostProvider>;
}

export function latestBrowserFeatureOpenRequest(events: RuntimeEvent[]) {
  return latestBrowserOpenRequest(events);
}
