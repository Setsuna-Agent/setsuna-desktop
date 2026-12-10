import type { RuntimeInterfaceLanguage, ScreenshotEditorBridge, ScreenshotPick } from '@setsuna-desktop/contracts';
import { trackPointerDrag } from '@setsuna-desktop/renderer-ui/pointer-drag';
import { createCursorColor } from './cursor-color.js';
import { between, constrain, inside, type Point, type Rect } from './geometry.js';
import { clipScreenshot, decodeScreenshot } from './image.js';

export const afterPaint = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

type PickerFrame = { image: HTMLImageElement; language: RuntimeInterfaceLanguage; imageBounds: Rect; initialCrop?: Rect };

export async function openPicker(bridge: ScreenshotEditorBridge): Promise<PickerFrame | null> {
  const { windows, cursor, display, png, language } = await bridge.loadPicker();
  const preview = await decodeScreenshot(png);
  const card = createCursorColor(bridge, preview, display);
  const stage = document.querySelector<HTMLElement>('#stage')!;
  const outline = document.querySelector<HTMLElement>('#selection')!;
  document.body.classList.add('picking');
  preview.hidden = true;
  Object.assign(preview.style, { left: display.x + 'px', top: display.y + 'px', width: display.width + 'px', height: display.height + 'px' });
  document.querySelector('#screen')!.replaceWith(preview);
  const frame = { x: 0, y: 0, width: innerWidth, height: innerHeight };
  const windowAt = (at: Point) => windows.findIndex(w => inside(at, w));
  const point = (e: PointerEvent) => constrain({ x: Math.round(e.clientX), y: Math.round(e.clientY) }, frame);
  let activeDrag: AbortController | null = null;
  function highlight(rect?: Rect) {
    outline.hidden = preview.hidden = !rect;
    if (!rect) return;
    clipScreenshot(preview, rect, display);
    Object.assign(outline.style, {
      left: rect.x + 'px', top: rect.y + 'px', width: rect.width + 'px', height: rect.height + 'px',
    });
  }
  const input = new AbortController();
  const listen = { signal: input.signal };
  const stop = () => {
    input.abort();
    activeDrag?.abort();
    activeDrag = null;
    card.dispose();
  };
  bridge.onPickerLocked(() => { stop(); highlight(); });
  bridge.onCopyColor(at => { if (!input.signal.aborted) void card.copy(at); });
  const chosen = new Promise<PickerFrame | null>((resolve, reject) => {
    let choosing = false;
    const choose = async (pick: ScreenshotPick, rect: Rect) => {
      if (choosing) return;
      choosing = true;
      highlight(rect);
      card.move(null);
      try {
        const next = await bridge.choose(pick);
        if (!next) { choosing = false; return; }
        stop();
        // Manual crops keep the frozen display so their handles can reach beyond the first drag.
        resolve('area' in next ? { image: preview, language, imageBounds: display, initialCrop: next.area } :
          { image: await decodeScreenshot(next.png), imageBounds: next.imageBounds, language });
      } catch (error) { stop(); reject(error); }
    };
    stage.addEventListener('pointermove', e => {
      if (choosing || activeDrag) return;
      const at = point(e);
      highlight(windows[windowAt(at)]);
      card.move(at);
    }, listen);
    stage.addEventListener('pointerleave', () => {
      if (!choosing && !activeDrag) { highlight(); card.move(null); }
    }, listen);
    stage.addEventListener('pointerdown', e => {
      if (e.button !== 0 || activeDrag || choosing) return;
      const start = point(e);
      const index = windowAt(start);
      let dragged = false;
      const selection = (at: Point) => {
        // Once dragging, returning to the starting window must not turn the release into a click.
        if (Math.hypot(at.x - start.x, at.y - start.y) >= 4) dragged = true;
        return dragged ? between(start, at) : windows[index];
      };
      activeDrag = new AbortController();
      highlight(windows[index]);
      trackPointerDrag(stage, e, activeDrag, {
        move(event) {
          const at = point(event);
          highlight(selection(at));
          card.move(at);
        },
        finish(event, released) {
          activeDrag = null;
          const rect = selection(point(event));
          if (rect && rect.width > 0 && rect.height > 0 && (dragged || released)) {
            void choose(dragged ? { area: rect } : { windowIndex: index }, rect);
          }
        },
        cancel() {
          activeDrag = null;
          highlight();
          card.move(null);
        },
      });
    }, listen);
    stage.addEventListener('dblclick', e => { if (windowAt({ x: e.clientX, y: e.clientY }) < 0) void choose({ area: frame }, frame); }, listen);
    window.addEventListener('contextmenu', e => { e.preventDefault(); bridge.cancel(); }, listen);
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape') bridge.cancel();
      else if (e.key.toLowerCase() === 'c' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.isComposing && !e.repeat) {
        e.preventDefault();
        void card.copy();
      }
    }, listen);
  });
  if (inside(cursor, frame)) { highlight(windows[windowAt(cursor)]); card.move(cursor); }
  await afterPaint();
  bridge.pickerReady();
  return chosen;
}
