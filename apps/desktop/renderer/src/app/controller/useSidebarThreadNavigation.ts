import { useCallback, useLayoutEffect, useRef } from 'react';

export function useSidebarThreadNavigation({
  currentThreadId,
  onOpenThread,
  onError,
}: {
  currentThreadId: string | null;
  onOpenThread: (threadId: string) => Promise<unknown>;
  onError: (message: string) => void;
}) {
  const navigatingRef = useRef<symbol | null>(null);
  // A mouse selection can return to the same chat while an earlier read is still pending.
  useLayoutEffect(() => { navigatingRef.current = null; }, [currentThreadId]);
  const navigate = useCallback(async (direction: -1 | 1) => {
    if (navigatingRef.current) return;
    // Closing groups remain mounted for their exit animation but are already inert.
    // Read on each key press so expansion never needs a second state model.
    const threadIds = [...document.querySelectorAll<HTMLElement>(
      '.desktop-agent-sidebar:not([aria-hidden="true"]) [data-sidebar-thread-id]',
    )].filter((row) => !row.closest('[inert]')).map((row) => row.dataset.sidebarThreadId!);
    const index = currentThreadId ? threadIds.indexOf(currentThreadId) : -1;
    const threadId = threadIds[index + direction];
    if (!threadId) return;

    // Serialize discard dialogs, but allow the next key as soon as selection moves.
    const request = Symbol();
    navigatingRef.current = request;
    try {
      await onOpenThread(threadId);
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    } finally {
      if (navigatingRef.current === request) navigatingRef.current = null;
    }
  }, [currentThreadId, onError, onOpenThread]);

  const goPrevious = useCallback(() => { void navigate(-1); }, [navigate]);
  const goNext = useCallback(() => { void navigate(1); }, [navigate]);
  return { goPrevious, goNext };
}
