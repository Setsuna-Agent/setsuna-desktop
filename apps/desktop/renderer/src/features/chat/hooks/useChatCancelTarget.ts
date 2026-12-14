import { useLayoutEffect, useRef } from 'react';

const cancelByWorkspace = new WeakMap<Element, () => void>();

/** Register the same action as the stop button, including side and design conversations. */
export function useChatCancelTarget(activeTurnId: string | null, onCancel: () => void) {
  const workspaceRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace || !activeTurnId) return;
    cancelByWorkspace.set(workspace, onCancel);
    return () => { cancelByWorkspace.delete(workspace); };
  }, [activeTurnId, onCancel]);
  return workspaceRef;
}

export function chatCancelTarget(target: Element | null, fallback?: () => void) {
  const workspace = target?.closest('[data-chat-workspace]');
  if (!workspace) return fallback;
  // An idle or hidden side conversation never delegates cancellation to the main thread.
  if (workspace.closest('[hidden], [inert], [aria-hidden="true"]')) return undefined;
  return cancelByWorkspace.get(workspace);
}
