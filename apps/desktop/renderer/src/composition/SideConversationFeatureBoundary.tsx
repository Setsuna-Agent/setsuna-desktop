import type { BrowserDesktopBridge } from '@setsuna-desktop/feature-browser/contracts';
import type { SideConversationRendererHost, SideConversationRendererService } from '@setsuna-desktop/feature-side-conversation/contracts';
import {
  SideConversationRendererProvider,
  useSideConversationRendererService,
} from '@setsuna-desktop/feature-side-conversation/renderer';
import type { ReactNode } from 'react';

export function createSideConversationHost(threads: SideConversationRendererHost, browser?: Pick<BrowserDesktopBridge, 'setSideThreadParent'>): SideConversationRendererHost {
  // Wait for the window binding before the first turn. A disabled browser still permits ordinary side conversations.
  const setParent = (id: string, parent: string | null) => browser?.setSideThreadParent?.(id, parent).catch(() => undefined);
  return {
    async getThread(id) {
      const thread = await threads.getThread(id);
      if (thread.kind === 'side' && thread.forkedFromId) await setParent(thread.id, thread.forkedFromId);
      return thread;
    },
    async deleteThread(id) {
      await threads.deleteThread(id);
      await setParent(id, null);
    },
  };
}

/** Keeps the side conversation service behind the renderer composition boundary. */
export function SideConversationFeatureServiceBoundary({
  children,
  service,
}: Readonly<{
  children: ReactNode;
  service: SideConversationRendererService;
}>) {
  return (
    <SideConversationRendererProvider service={service}>
      {children}
    </SideConversationRendererProvider>
  );
}

export function useSideConversationFeatureService(): SideConversationRendererService {
  return useSideConversationRendererService();
}
