import { useCallback, useEffect, useRef } from 'react';

/** Non-focusable code/text can be clicked while the composer retains DOM focus. */
export function useShortcutTarget() {
  const lastTargetRef = useRef<Element | null>(null);
  useEffect(() => {
    const remember = (event: Event) => {
      if (!(event.target instanceof Element) || event.target.closest('[role="menu"], [aria-haspopup="menu"]')) return;
      // Content inside a streamed message can be replaced before the next shortcut.
      lastTargetRef.current = event.target.closest('[data-content-find-scope], [data-chat-workspace]') ?? event.target;
    };
    window.addEventListener('pointerdown', remember, true);
    window.addEventListener('focusin', remember, true);
    return () => {
      window.removeEventListener('pointerdown', remember, true);
      window.removeEventListener('focusin', remember, true);
    };
  }, []);

  return useCallback((event?: { target?: EventTarget | null }) => {
    const previous = lastTargetRef.current;
    return previous?.isConnected ? previous
      : event?.target instanceof Element ? event.target : document.activeElement;
  }, []);
}
