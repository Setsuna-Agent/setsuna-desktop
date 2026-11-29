import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { DesktopPanelTab } from '../../workspace/model.js';
import { BrowserTabMentionsProvider } from './BrowserTabReference.js';
import { browserTabReferences, type BrowserTabMentionCandidate } from './chatMentionItems.js';

const empty: readonly BrowserTabMentionCandidate[] = [];
const TabsByThread = createContext<ReadonlyMap<string | null, readonly BrowserTabMentionCandidate[]>>(new Map());

export function WorkspaceBrowserMentions({ side, bottom, primaryThreadId, children }: {
  side: DesktopPanelTab[]; bottom: DesktopPanelTab[]; primaryThreadId: string | null; children: ReactNode;
}) {
  const tabs = useMemo(() => {
    const owners = new Map<string | null, BrowserTabMentionCandidate[]>();
    for (const panel of [...side, ...bottom]) {
      if (panel.type !== 'browser') continue;
      const [candidate] = browserTabReferences([panel]);
      if (!candidate) continue;
      const owner = panel.browserOwnerThreadId ?? primaryThreadId;
      const group = owners.get(owner);
      if (group) group.push(candidate);
      else owners.set(owner, [candidate]);
    }
    return owners;
  }, [side, bottom, primaryThreadId]);
  return <TabsByThread.Provider value={tabs}>
    <BrowserTabMentionsProvider value={tabs.get(primaryThreadId) ?? empty}>{children}</BrowserTabMentionsProvider>
  </TabsByThread.Provider>;
}

export function ChildBrowserMentions({ threadId, children }: { threadId?: string | null; children: ReactNode }) {
  const tabs = useContext(TabsByThread);
  return <BrowserTabMentionsProvider value={(threadId ? tabs.get(threadId) : undefined) ?? empty}>{children}</BrowserTabMentionsProvider>;
}
