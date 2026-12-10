import type { ScreenshotEditorBridge } from '@setsuna-desktop/contracts';
import type { Point, Rect } from './geometry.js';

export function createCursorColor(bridge: ScreenshotEditorBridge, image: HTMLImageElement, display: Rect) {
  const pixels = new OffscreenCanvas(image.naturalWidth, image.naturalHeight);
  const ctx = pixels.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' })!;
  ctx.drawImage(image, 0, 0);
  const card = document.querySelector<HTMLElement>('#cursor-color')!;
  const hexLabel = card.querySelector<HTMLOutputElement>('.sample-hex')!;
  const rgbLabel = card.querySelector<HTMLElement>('.sample-rgb')!;
  const key = card.querySelector('kbd')!;
  let pointer: Point | null = null;
  let paint = 0;
  let feedback = 0;
  let disposed = false;
  function render(at: Point) {
    const x = Math.floor((at.x - display.x) * pixels.width / display.width);
    const y = Math.floor((at.y - display.y) * pixels.height / display.height);
    if (x < 0 || x >= pixels.width || y < 0 || y >= pixels.height) { card.hidden = true; return; }
    const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
    const hex = '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
    if (hexLabel.value !== hex) {
      hexLabel.value = hex;
      rgbLabel.textContent = 'RGB ' + [r, g, b].join(', ');
      card.style.setProperty('--sample', hex);
    }
    card.hidden = false;
    const place = (p: number, size: number, extent: number) =>
      Math.max(4, p + 18 + size < extent ? p + 18 : p - 12 - size);
    const left = place(at.x, card.offsetWidth, innerWidth), top = place(at.y, card.offsetHeight, innerHeight);
    card.style.transform = 'translate(' + left + 'px,' + top + 'px)';
    return hex;
  }
  return {
    move(at: Point | null) {
      pointer = at;
      if (!paint) paint = requestAnimationFrame(() => {
        paint = 0;
        if (pointer) render(pointer); else card.hidden = true;
      });
    },
    async copy(at = pointer) {
      if (!at || disposed) return;
      const hex = render(at);
      if (!hex) return;
      const copied = await bridge.copyColor(hex).catch(() => false);
      if (disposed) return;
      clearTimeout(feedback);
      key.textContent = copied ? '✓' : '×';
      feedback = window.setTimeout(() => { key.textContent = 'C'; }, 700);
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(paint);
      clearTimeout(feedback);
      card.hidden = true;
      pixels.width = pixels.height = 1;
    },
  };
}
