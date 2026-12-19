import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ComponentType, type ReactNode, type SyntheticEvent } from 'react';
import type { RuntimeMessage, RuntimeThread, RuntimeThreadTurn } from '@setsuna-desktop/contracts';

/** Host-specific details belong only to the last visible reply of a turn. */
export const ChatTurnDetailsContext = createContext<{
  Summary: ComponentType<{ turnId: string; segments: readonly RuntimeMessage[]; disabled: boolean }>;
  Footer: ComponentType<{ turn: RuntimeThreadTurn; segments: readonly RuntimeMessage[] }>;
} | null>(null);

const ChatDisclosureContext = createContext<Map<string, boolean> | null>(null);
const ChatThreadIdContext = createContext<string | null>(null);
const ChatThreadFileChangesContext = createContext<RuntimeThread['fileChangeStates']>(undefined);
const ChatThreadFileChangeGroupsContext = createContext<RuntimeThread['fileChangeGroups']>(undefined);

export function ChatThreadProvider({
  children,
  threadId,
  fileChangeStates,
  fileChangeGroups,
}: {
  children: ReactNode;
  threadId: string | null;
  fileChangeStates?: RuntimeThread['fileChangeStates'];
  fileChangeGroups?: RuntimeThread['fileChangeGroups'];
}) {
  const disclosures = useMemo(() => new Map<string, boolean>(), [threadId]);
  return <ChatThreadIdContext.Provider value={threadId}>
    <ChatThreadFileChangesContext.Provider value={fileChangeStates}>
      <ChatThreadFileChangeGroupsContext.Provider value={fileChangeGroups}>
        <ChatDisclosureContext.Provider value={disclosures}>{children}</ChatDisclosureContext.Provider>
      </ChatThreadFileChangeGroupsContext.Provider>
    </ChatThreadFileChangesContext.Provider>
  </ChatThreadIdContext.Provider>;
}

/** Keep disclosure choices when a virtual row leaves the viewport. */
export function useChatDisclosureState(id: string | undefined, initial: boolean) {
  const choices = useContext(ChatDisclosureContext);
  const [expanded, setExpanded] = useState(() => id ? choices?.get(id) ?? initial : initial);
  const remember = useCallback((value: boolean) => {
    if (!choices || !id) return;
    if (value === initial) choices.delete(id);
    else choices.set(id, value);
  }, [choices, id, initial]);
  // A streamed group can acquire a new key or default without a user toggle.
  useLayoutEffect(() => remember(expanded), [expanded, remember]);
  const change = useCallback((value: boolean) => {
    // Virtual scrolling can unmount the row before React commits a native toggle.
    remember(value);
    setExpanded(value);
  }, [remember]);
  return [expanded, change] as const;
}

export function useChatDetails(id: string) {
  const [open, setOpen] = useChatDisclosureState(id, false);
  return { open, onToggle: (event: SyntheticEvent<HTMLDetailsElement>) => setOpen(event.currentTarget.open) };
}

export function useChatThreadId(): string | null {
  return useContext(ChatThreadIdContext);
}

export function useChatThreadFileChangeStates() {
  return useContext(ChatThreadFileChangesContext);
}

export function useChatThreadFileChangeGroups() { return useContext(ChatThreadFileChangeGroupsContext); }
