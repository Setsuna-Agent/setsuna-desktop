import { useCallback, useEffect, useRef, useState, type FocusEvent, type PointerEvent } from 'react';
import type { ChatComposerTargetIdentity } from '../../features/chat/session/chatComposerIdentity.js';
import type { MainView } from '../types.js';

type PreviewPhase = 'open' | 'closing' | null;
const SIDEBAR_PREVIEW_EXIT_MS = 240; // Match the transition duration in sidebar-preview.css.

export function useSidebarHoverPreview(enabled: boolean, view: MainView, chatTarget: ChatComposerTargetIdentity) {
  const [phase, setPhase] = useState<PreviewPhase>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const timer = useRef<number>();
  const pointerInside = useRef(false);
  const insidePress = useRef<Event | null>(null);
  const focusHoldsPreview = useRef(false);
  const clearTimer = useCallback(() => window.clearTimeout(timer.current), []);
  const dismiss = useCallback(() => {
    clearTimer();
    setPhase((current) => current === 'open' ? 'closing' : current);
  }, [clearTimer]);

  useEffect(() => {
    // Drafts have no thread ID. Follow the committed target so a cancelled switch keeps the preview open.
    pointerInside.current = false;
    focusHoldsPreview.current = false;
    if (enabled) dismiss();
    else setPhase(null);
    return clearTimer;
  }, [enabled, view, chatTarget, dismiss, clearTimer]);

  useEffect(() => {
    if (phase !== 'closing') return;
    // Keep the footer's portal mounted through the panel's exit.
    const exit = window.setTimeout(() => setPhase(null),
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : SIDEBAR_PREVIEW_EXIT_MS);
    return () => window.clearTimeout(exit);
  }, [phase]);

  useEffect(() => {
    if (!enabled) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (phase === 'open') {
        if (document.activeElement?.closest('[role="menu"], [role="dialog"]')) return;
        if (document.activeElement?.closest('[data-sidebar-preview]')) triggerRef.current?.focus({ preventScroll: true });
        event.preventDefault();
      }
      dismiss();
    };
    const outside = (event: globalThis.PointerEvent) => {
      if (insidePress.current !== event) dismiss();
      insidePress.current = null;
    };
    window.addEventListener('blur', dismiss);
    window.addEventListener('keydown', escape);
    window.addEventListener('pointerdown', outside);
    return () => {
      window.removeEventListener('blur', dismiss);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('pointerdown', outside);
    };
  }, [enabled, phase, dismiss]);

  const enter = () => { pointerInside.current = true; clearTimer(); };
  const closeAfterLeave = () => {
    clearTimer();
    if (phase === 'open' && !focusHoldsPreview.current) timer.current = window.setTimeout(dismiss, 220);
  };
  const leave = () => { pointerInside.current = false; closeAfterLeave(); };
  const markInsidePress = (event: PointerEvent<HTMLElement>) => { insidePress.current = event.nativeEvent; };

  return {
    phase: enabled ? phase : null,
    triggerProps: enabled ? {
      ref: triggerRef,
      onPointerEnter(event: PointerEvent<HTMLButtonElement>) {
        if (event.pointerType === 'touch' || event.buttons) return;
        enter();
        if (phase === 'closing') setPhase('open');
        if (phase === null) timer.current = window.setTimeout(() => setPhase('open'), 140);
      },
      onPointerLeave: leave,
      onPointerDown(event: PointerEvent<HTMLButtonElement>) {
        markInsidePress(event);
        clearTimer();
      },
    } : undefined,
    // React enter/leave also follow the sidebar's portalled menus and hover cards.
    regionProps: {
      onPointerEnter: enter,
      onPointerLeave: leave,
      onPointerDownCapture: markInsidePress,
      onFocusCapture(event: FocusEvent<HTMLElement>) {
        focusHoldsPreview.current = event.target.matches(':focus-visible') || Boolean(event.target.closest('[role="menu"], [role="dialog"]'));
        if (focusHoldsPreview.current) clearTimer();
      },
      onBlurCapture() {
        focusHoldsPreview.current = false;
        if (!pointerInside.current) closeAfterLeave();
      },
    },
  };
}
