// Adapted from beUI (MIT): https://beui.dev
// Shared spring settings for controls and surfaces.

import { useSyncExternalStore } from 'react';

let motionPreference: MediaQueryList | undefined;
function reducedMotionQuery() {
  if (typeof window === 'undefined') return undefined;
  return motionPreference ??= window.matchMedia?.('(prefers-reduced-motion: reduce)');
}

function subscribeToMotionPreference(notify: () => void) {
  const query = reducedMotionQuery();
  query?.addEventListener('change', notify);
  return () => query?.removeEventListener('change', notify);
}

const readMotionPreference = () => reducedMotionQuery()?.matches ?? false;
const staticPreference = () => true;

/** Share the live system preference, including changes while the renderer is open. */
export function usePrefersReducedMotion() {
  return useSyncExternalStore(subscribeToMotionPreference, readMotionPreference, staticPreference);
}

export const EASE_OUT = [0.16, 1, 0.3, 1] as const;

/** Press feedback on buttons and other tappable surfaces. */
export const SPRING_PRESS = {
  type: "spring",
  stiffness: 500,
  damping: 30,
  mass: 0.6,
} as const;

/** Shared-layout glides — pills, indicators and panels morphing between positions. */
export const SPRING_LAYOUT = {
  type: "spring",
  stiffness: 360,
  damping: 32,
  mass: 0.6,
} as const;
