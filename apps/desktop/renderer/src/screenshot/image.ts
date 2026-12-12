import type { Rect } from './geometry.js';

export async function decodeScreenshot(data: ArrayBuffer, type = 'image/png') {
  const image = new Image();
  image.id = 'screen';
  image.alt = '';
  image.draggable = false;
  image.src = URL.createObjectURL(new Blob([data], { type }));
  try {
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(image.src);
  }
}

/** Reveal the frozen pixels in the selection while the mask covers the live desktop. */
export function clipScreenshot(image: HTMLImageElement, crop: Rect, bounds: Rect, radius = 0) {
  const x = crop.x - bounds.x, y = crop.y - bounds.y;
  const right = bounds.width - x - crop.width, bottom = bounds.height - y - crop.height;
  image.style.clipPath = `inset(${y}px ${right}px ${bottom}px ${x}px round ${radius}px)`;
}
