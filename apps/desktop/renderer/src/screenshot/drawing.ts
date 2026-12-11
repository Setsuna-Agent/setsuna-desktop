import { between, type Point, type Rect } from './geometry.js';
import { fontFamily, markGeometry, textLineHeight, type Mark, type Options } from './marks.js';

// Geometry and annotation sizes stay in source pixels. Preview and export use the same painter.
export function createPainter(image: HTMLImageElement) {
  const mosaics = new Map<number, HTMLCanvasElement>();
  // Preview canvases are translated by the crop origin. Pick against an untransformed context.
  const probe = document.createElement('canvas').getContext('2d')!;
  probe.lineCap = probe.lineJoin = 'round';
  const shapes = new WeakMap<Mark, ReturnType<typeof markGeometry>>();
  function committedGeometry(mark: Mark) {
    let shape = shapes.get(mark);
    if (!shape) {
      shape = markGeometry(probe, mark);
      shapes.set(mark, shape);
    }
    return shape;
  }

  function pick(marks: readonly Mark[], at: Point, tolerance: number) {
    for (let i = marks.length - 1; i >= 0; i--) {
      const mark = marks[i];
      const { path, filled, bounds } = committedGeometry(mark);
      probe.lineWidth = tolerance * 2 + (!filled && 'width' in mark ? mark.width : 0);
      if ((filled && probe.isPointInPath(path, at.x, at.y)) || probe.isPointInStroke(path, at.x, at.y)) {
        return { mark, bounds };
      }
    }
    return null;
  }

  function outline(ctx: CanvasRenderingContext2D, mark: Mark, scale: number) {
    const { bounds } = committedGeometry(mark);
    const pad = 3 * scale;
    ctx.save();
    ctx.lineWidth = scale;
    ctx.strokeStyle = 'white';
    ctx.beginPath();
    ctx.rect(bounds.x - pad, bounds.y - pad, bounds.width + 2 * pad, bounds.height + 2 * pad);
    ctx.stroke();
    ctx.setLineDash([4 * scale, 3 * scale]);
    ctx.strokeStyle = '#418cde';
    ctx.stroke();
    ctx.restore();
  }

  function mosaicSource(size: number) {
    let tiled = mosaics.get(size);
    if (!tiled) {
      tiled = document.createElement('canvas');
      tiled.width = Math.ceil(image.naturalWidth / size);
      tiled.height = Math.ceil(image.naturalHeight / size);
      const context = tiled.getContext('2d')!;
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, tiled.width, tiled.height);
      mosaics.set(size, tiled);
    }
    return tiled;
  }

  function paint(ctx: CanvasRenderingContext2D, mark: Mark) {
    ctx.save();
    if (mark.kind === 'mosaic') {
      const box = between(mark.start, mark.end);
      ctx.beginPath();
      ctx.rect(box.x, box.y, box.width, box.height);
      ctx.clip();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(mosaicSource(mark.size), 0, 0, image.naturalWidth, image.naturalHeight);
    } else if (mark.kind === 'text') {
      ctx.fillStyle = mark.color;
      ctx.font = mark.size + 'px ' + fontFamily;
      ctx.textBaseline = 'top';
      mark.text.split('\n').forEach((line, i) => ctx.fillText(line, mark.at.x, mark.at.y + i * mark.size * textLineHeight));
    } else {
      ctx.strokeStyle = ctx.fillStyle = mark.color;
      ctx.lineWidth = mark.width;
      ctx.lineCap = ctx.lineJoin = 'round';
      // A freehand draft grows in place until release. Only reuse paths of committed marks.
      const { path, filled } = shapes.get(mark) ?? markGeometry(ctx, mark);
      if (filled) ctx.fill(path);
      else ctx.stroke(path);
    }
    ctx.restore();
  }

  async function exportPng(crop: Rect, marks: Mark[], options: Options, scale: number): Promise<ArrayBuffer> {
    const padding = options.shadow ? Math.ceil(16 * scale) : 0;
    const radius = Math.min(options.radius * scale, crop.width / 2, crop.height / 2);
    const canvas = document.createElement('canvas');
    canvas.width = crop.width + padding * 2;
    canvas.height = crop.height + padding * 2;
    const ctx = canvas.getContext('2d')!;
    ctx.translate(padding - crop.x, padding - crop.y);
    ctx.beginPath();
    ctx.roundRect(crop.x, crop.y, crop.width, crop.height, radius);
    if (options.shadow) {
      ctx.save();
      ctx.shadowColor = '#0007';
      ctx.shadowBlur = 7 * scale;
      ctx.shadowOffsetY = 3 * scale;
      ctx.fill();
      ctx.restore();
    }
    ctx.clip();
    ctx.drawImage(image, crop.x, crop.y, crop.width, crop.height, crop.x, crop.y, crop.width, crop.height);
    for (const mark of marks) paint(ctx, mark);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('PNG encoding failed');
    return blob.arrayBuffer();
  }
  return { paint, pick, outline, exportPng };
}
