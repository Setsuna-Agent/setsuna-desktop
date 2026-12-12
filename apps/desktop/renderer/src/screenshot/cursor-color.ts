import type { ScreenshotEditorBridge } from '@setsuna-desktop/contracts';
import type { Point, Rect } from './geometry.js';

export function createCursorColor(bridge: ScreenshotEditorBridge, loadImage: () => Promise<HTMLImageElement>, display: Rect) {
  const card = document.querySelector<HTMLElement>('#cursor-color')!;
  const hexLabel = card.querySelector<HTMLOutputElement>('.sample-hex')!;
  const rgbLabel = card.querySelector<HTMLElement>('.sample-rgb')!;
  const key = card.querySelector('kbd')!;
  const pixel = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' })!;
  pixel.globalCompositeOperation = 'copy';
  let pointer: Point | null = null;
  let paint = 0;
  let feedback = 0;
  let disposed = false;
  let source: Promise<HTMLImageElement | undefined> | undefined;
  function sampleSource() {
    return source ??= loadImage().catch(() => {
      if (!disposed) bridge.fail();
      return undefined;
    });
  }
  function render(image: HTMLImageElement, at: Point) {
    const x = Math.floor((at.x - display.x) * image.naturalWidth / display.width);
    const y = Math.floor((at.y - display.y) * image.naturalHeight / display.height);
    if (x < 0 || x >= image.naturalWidth || y < 0 || y >= image.naturalHeight) { card.hidden = true; return; }
    pixel.drawImage(image, x, y, 1, 1, 0, 0, 1, 1);
    const [r, g, b] = pixel.getImageData(0, 0, 1, 1).data;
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
      if (!paint) paint = requestAnimationFrame(async () => {
        const image = pointer && await sampleSource();
        paint = 0;
        if (image && pointer && !disposed) render(image, pointer); else card.hidden = true;
      });
    },
    async copy(at = pointer) {
      if (!at || disposed) return;
      const image = await sampleSource();
      if (!image || disposed) return;
      const hex = render(image, at);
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
    },
  };
}
