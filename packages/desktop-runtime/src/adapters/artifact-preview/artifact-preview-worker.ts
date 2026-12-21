import { parentPort, workerData } from 'node:worker_threads';
import { Canvas, createCanvas, loadImage } from '@napi-rs/canvas';
import { openDocxDocument, openPptxPresentation, openXlsxWorkbook, type NodeCanvasFactory, type XlsxWorkbookSession } from '@silurus/ooxml/node';
import sharp from 'sharp';
import type { PreviewInput, PreviewResult } from './artifact-preview.js';

// Bound decompression and raster sizes separately. The canvas backend accepts embedded
// bytes only, so linked images in an untrusted document never cause a network request.
const limits = { resourceLimits: { maxArchiveEntries: 8_192, maxArchiveEntryBytes: 32 << 20, maxTotalInflatedBytes: 128 << 20 } };
const factory: NodeCanvasFactory = {
  createCanvas(width, height) {
    if (width > 8192 || height > 8192 || width * height > 8_388_608) throw new Error('Page exceeds preview resolution limits.');
    return createCanvas(width, height);
  },
  loadImage: bytes => loadImage(Buffer.from(new Uint8Array(bytes))),
};

function selection(total: number, requested?: number[]) {
  if (!total || requested?.some(page => page > total)) throw new Error(`Document has ${total} pages or sheets. Choose pages from 1 to ${total}.`);
  const pages = requested?.slice().sort((a, b) => a - b) ?? Array.from({ length: Math.min(total, 9) }, (_, i) => i + 1);
  return { total, pages, ...(!requested && total > pages.length ? { nextPage: pages.length + 1 } : {}) };
}

async function sheetSample(book: XlsxWorkbookSession, page: number) {
  const rows = [];
  for await (const chunk of book.worksheetRows(page - 1)) {
    if (chunk.kind !== 'rows') break;
    for (const row of chunk.rows) {
      if (rows.length >= 8) break;
      const cells: Record<number, string | number | boolean | undefined> = {};
      for (const { col, value } of row.cells) {
        if (col > 10 || value.type === 'empty') continue;
        const item = value.type === 'shared' ? book.workbookIndex.sharedStrings[value.si]?.text
          : value.type === 'number' ? value.number : value.type === 'bool' ? value.bool
            : value.type === 'error' ? value.error : value.text;
        cells[col] = typeof item === 'string' ? item.slice(0, 100) : item;
      }
      rows.push({ row: row.index, cells });
    }
    if (rows.length >= 8) break;
  }
  return { name: book.sheetNames[page - 1], rows };
}

async function office({ format, bytes, pages, images }: PreviewInput): Promise<PreviewResult> {
  if (format === 'xlsx') {
    const book = await openXlsxWorkbook(bytes, limits);
    try {
      const selected = selection(book.sheetCount, pages);
      const sheets = [];
      for (const page of selected.pages) sheets.push(await sheetSample(book, page));
      return { summary: { ...selected, sheets } };
    } finally { await book.close(); }
  }
  const doc = format === 'pptx' ? await openPptxPresentation(bytes, limits) : await openDocxDocument(bytes, { ...limits, factory });
  try {
    const selected = selection('slideCount' in doc ? doc.slideCount : doc.pageCount, pages);
    if (!images) return { summary: { ...selected, rendered: false } };
    const columns = Math.ceil(Math.sqrt(selected.pages.length));
    const side = Math.floor(1536 / columns);
    const rendered: Canvas[] = [];
    if ('slideCount' in doc) {
      let index = 0;
      for await (const slide of doc.slides()) {
        if (!selected.pages.includes(++index)) continue;
        const page = createCanvas(1, 1);
        await doc.renderSlide(page, slide, { factory, width: pageWidth(side, doc.slideWidth, doc.slideHeight), dpr: 1 });
        rendered.push(page);
        if (rendered.length === selected.pages.length) break;
      }
    } else {
      for (const index of selected.pages) {
        const { widthPt, heightPt } = doc.pageSize(index - 1);
        const page = await doc.renderPage(index - 1, { width: pageWidth(side, widthPt, heightPt), dpr: 1 });
        if (!(page instanceof Canvas)) throw new Error('Unexpected document raster.');
        rendered.push(page);
      }
    }
    if (rendered.length !== selected.pages.length) throw new Error('One or more requested pages could not be rendered.');
    const width = Math.max(...rendered.map(page => page.width)) + 4;
    const height = Math.max(...rendered.map(page => page.height)) + 4;
    const grid = createCanvas(width * columns, height * Math.ceil(rendered.length / columns));
    const ctx = grid.getContext('2d');
    ctx.fillStyle = '#e5e7eb';
    ctx.fillRect(0, 0, grid.width, grid.height);
    rendered.forEach((page, i) => ctx.drawImage(page, (i % columns) * width + 2, Math.floor(i / columns) * height + 2));
    return { summary: { ...selected, columns, rendered: true }, image: grid.toBuffer('image/jpeg', 90) };
  } finally { await doc.close(); }
}

function pageWidth(side: number, width: number, height: number) {
  if (!(width > 0 && height > 0 && width / height >= 0.05 && width / height <= 20)) throw new Error('Invalid preview page dimensions.');
  return Math.round(side * Math.min(1, width / height));
}

async function preview(input: PreviewInput): Promise<PreviewResult> {
  if (['pptx', 'docx', 'xlsx'].includes(input.format)) return office(input);
  selection(1, input.pages);
  const image = sharp(input.bytes, { limitInputPixels: 32_000_000 });
  const { width, height, format } = await image.metadata();
  if (!['png', 'jpeg', 'webp'].includes(format)) throw new Error('Invalid preview image.');
  return { summary: { width, height, rendered: input.images },
    image: input.images ? await image.autoOrient().resize(1536, 1536, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' }).jpeg({ quality: 90 }).toBuffer() : undefined };
}

parentPort!.postMessage(await preview(workerData));
