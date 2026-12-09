const gestures = {
  undo: [{ transform: 'none' }, { transform: 'translateX(-2px) rotate(-10deg)' }, { transform: 'none' }],
  redo: [{ transform: 'none' }, { transform: 'translateX(2px) rotate(10deg)' }, { transform: 'none' }],
  bookmark: [{ opacity: 0.5, transform: 'scale(0.9)' }, { opacity: 1, transform: 'scale(1.1)', offset: 0.65 }, { transform: 'none' }],
} satisfies Record<string, Keyframe[]>;

/** Play only for the action that succeeded. Restoring a tab or mounting a toolbar never replays it. */
export function playIconFeedback(icon: SVGSVGElement | null, gesture: keyof typeof gestures) {
  if (!icon?.isConnected || !icon.animate) return;
  const motion = icon.ownerDocument.defaultView?.matchMedia?.('(prefers-reduced-motion: no-preference)');
  if (!motion?.matches) return;

  const id = 'sd-action-icon-feedback';
  icon.getAnimations().find((animation) => animation.id === id)?.cancel();
  const animation = icon.animate(gestures[gesture], { id, duration: 180, easing: 'ease-out' });
  const cancel = () => animation.cancel();
  motion.addEventListener('change', cancel);
  animation.onfinish = animation.oncancel = () => motion.removeEventListener('change', cancel);
}
