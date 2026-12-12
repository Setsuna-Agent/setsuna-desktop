import type { ScreenshotEditorBridge } from '@setsuna-desktop/contracts';
import { trackPointerDrag } from '@setsuna-desktop/renderer-ui/pointer-drag';
import { iconButton, type Translate } from './toolbar.js';

export function openPinnedImage(bridge: ScreenshotEditorBridge, t: Translate) {
  document.body.classList.add('pinned');
  document.body.append(iconButton('cancel', t('Close pinned image', '关闭贴图'), () => bridge.cancel()));
  window.addEventListener('keydown', event => { if (event.key === 'Escape') bridge.cancel(); });

  // A native drag region consumes hover events. Capture the pointer only during a drag so the whole image can reveal Close.
  const stage = document.querySelector<HTMLElement>('#stage')!;
  let drag: AbortController | undefined;
  stage.addEventListener('pointerdown', start => {
    if (start.button !== 0 || !start.isPrimary || (drag && !drag.signal.aborted)) return;
    let x = window.screenX, y = window.screenY;
    const offsetX = start.screenX - x, offsetY = start.screenY - y;
    const move = (event: PointerEvent) => {
      const nextX = Math.round(event.screenX - offsetX), nextY = Math.round(event.screenY - offsetY);
      if (nextX === x && nextY === y) return;
      x = nextX;
      y = nextY;
      bridge.movePin(x, y);
    };
    drag = new AbortController();
    trackPointerDrag(stage, start, drag, { move, finish: move, cancel() {} });
  });
}
