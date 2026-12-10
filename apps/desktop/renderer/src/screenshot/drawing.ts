import { between, type Point, type Rect } from './geometry.js';

export type Shape = 'rectangle' | 'ellipse' | 'line';
export type Tool = 'select' | Shape | 'arrow' | 'pen' | 'text' | 'mosaic';
export type Options = {
  color: string; width: number; filled: boolean; fontSize: number; blockSize: number; radius: number; shadow: boolean;
};
export type Mark =
  | { kind: 'pen'; color: string; width: number; points: Point[] }
  | { kind: 'text'; color: string; size: number; at: Point; text: string }
  | { kind: 'mosaic'; size: number; start: Point; end: Point }
  | { kind: Shape | 'arrow'; color: string; width: number; filled: boolean; start: Point; end: Point };

export function startMark(tool: Exclude<Tool, 'select' | 'text'>, point: Point, options: Options, scale: number): Mark {
  const { color, filled } = options;
  const width = options.width * scale;
  if (tool === 'pen') return { kind: tool, points: [point], color, width };
  if (tool === 'mosaic') return { kind: tool, size: Math.max(1, Math.round(options.blockSize * scale)), start: point, end: point };
  return { kind: tool, color, filled, width, start: point, end: point };
}

export function updateMark(mark: Mark, point: Point) {
  if (mark.kind === 'pen') {
    const last = mark.points[mark.points.length - 1];
    if (point.x !== last.x || point.y !== last.y) mark.points.push(point);
  } else if ('end' in mark) {
    mark.end = point;
  }
}

export const fontFamily = 'system-ui, sans-serif';

// Geometry and annotation sizes stay in source pixels. Preview and export use the same painter.
export function createPainter(image: HTMLImageElement) {
  const mosaics = new Map<number, HTMLCanvasElement>();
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
      mark.text.split('\n').forEach((line, i) => ctx.fillText(line, mark.at.x, mark.at.y + i * mark.size * 1.25));
    } else {
      ctx.strokeStyle = ctx.fillStyle = mark.color;
      ctx.lineWidth = mark.width;
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.beginPath();
      if (mark.kind === 'pen') {
        const [first] = mark.points;
        if (mark.points.length === 1) {
          ctx.arc(first.x, first.y, mark.width / 2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.moveTo(first.x, first.y);
          for (const point of mark.points) ctx.lineTo(point.x, point.y);
          ctx.stroke();
        }
      } else {
        const { start, end } = mark;
        const box = between(start, end);
        if (mark.kind === 'rectangle') ctx.rect(box.x, box.y, box.width, box.height);
        else if (mark.kind === 'ellipse') ctx.ellipse(box.x + box.width / 2, box.y + box.height / 2, box.width / 2, box.height / 2, 0, 0, 2 * Math.PI);
        else {
          ctx.moveTo(start.x, start.y);
          ctx.lineTo(end.x, end.y);
          if (mark.kind === 'arrow') {
            const angle = Math.atan2(end.y - start.y, end.x - start.x);
            const length = Math.min(Math.hypot(box.width, box.height) * 0.5, mark.width * 4 + 6);
            for (const offset of [-0.55, 0.55]) {
              ctx.moveTo(end.x, end.y);
              ctx.lineTo(end.x - length * Math.cos(angle + offset), end.y - length * Math.sin(angle + offset));
            }
          }
        }
        if (mark.filled && (mark.kind === 'rectangle' || mark.kind === 'ellipse')) ctx.fill();
        else ctx.stroke();
      }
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
  return { paint, exportPng };
}
