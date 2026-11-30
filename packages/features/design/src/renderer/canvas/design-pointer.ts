// `button` indexes `buttons` masks, where the secondary button comes before the middle button.
const buttonMasks = [1, 4, 2, 8, 16, 32];

export function trackDesignPointer(target: HTMLElement, start: PointerEvent, controller: AbortController, { move, finish, cancel }: Readonly<{
  move(event: PointerEvent): void;
  finish(event: PointerEvent, released: boolean): void;
  cancel(): void;
}>) {
  const end = () => { controller.abort(); cancel(); };
  const view = target.ownerDocument.defaultView;
  if (!view) { end(); return; }
  const { pointerId } = start;
  const { signal } = controller;
  // Capture can move between elements. Observe release even when its target leaves the drawing surface.
  const events = { capture: true, signal };
  const mask = buttonMasks[start.button];
  let last = start;
  const complete = (event: PointerEvent, released: boolean) => {
    controller.abort();
    finish(event, released);
  };
  view.addEventListener('pointermove', (event) => {
    if (event.pointerId !== pointerId) return;
    if (mask && (event.pointerType === 'mouse' || event.pointerType === 'pen') && !(event.buttons & mask)) {
      // If release happened outside the window, use the last position recorded during the drag.
      complete(last, false);
    } else {
      last = event;
      move(event);
    }
  }, { ...events, passive: true });
  view.addEventListener('pointerup', (event) => { if (event.pointerId === pointerId) complete(event, true); }, events);
  view.addEventListener('pointercancel', (event) => { if (event.pointerId === pointerId) end(); }, events);
  view.addEventListener('blur', end, { signal });
  signal.addEventListener('abort', () => {
    if (target.hasPointerCapture?.(pointerId)) target.releasePointerCapture(pointerId);
  }, { once: true });
  target.setPointerCapture?.(pointerId);
}
