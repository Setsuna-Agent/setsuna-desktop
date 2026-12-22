import { DOCUMENT_PREVIEW_MAX_BYTES, type RuntimeInterfaceLanguage, type RuntimeToolDefinition, runtimeText } from '@setsuna-desktop/contracts';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { ToolExecutionResult } from '../../ports/tool-host.js';
import { abortable, throwIfAborted } from '../../loop/core/runtime-turn-errors.js';
import { workerEntry } from '../worker-entry.js';
import { openValidatedReadableFile } from '../tool/pc-local/pc-local-tool-secure-read.js';
import { resolveWorkspacePath } from '../tool/pc-local/pc-local-tool-paths.js';

export function artifactPreviewDefinition(language?: RuntimeInterfaceLanguage): RuntimeToolDefinition {
  const text = runtimeText(language);
  return {
    name: 'artifact_preview',
    description: text(
      'Check the actual workspace file before publishing (32 MiB max). Preview PPTX slides or DOCX pages as one grid, PNG/JPEG/WebP as an image, or sample the first 8 rows and 10 columns of each selected XLSX sheet. Returns images only on vision models. No PDF support.',
      '发布前检查工作区中的实际文件（最多 32 MiB）。PPTX 和 DOCX 按页拼图，PNG、JPEG、WebP 返回缩略图，XLSX 返回所选工作表前 8 行、10 列的样本。仅视觉模型接收图片。暂不支持 PDF。'),
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['path'],
      properties: {
        path: { type: 'string' },
        pages: { description: text('One-based page or sheet numbers. Defaults to "all" (first 9). Select a single page for detail.',
          '页码或工作表序号从 1 开始。默认 "all"（前 9 页），单页可看细节。'),
          anyOf: [{ type: 'string', enum: ['all'] }, { type: 'array', items: { type: 'integer', minimum: 1 }, minItems: 1, maxItems: 9, uniqueItems: true }] },
      },
    },
  };
}

export type PreviewInput = { format: string; bytes: Uint8Array; pages?: number[]; images: boolean };
export type PreviewResult = { summary: object; image?: Uint8Array };

export async function previewArtifact(
  args: Record<string, unknown>, state: Parameters<typeof openValidatedReadableFile>[1] & { root: string },
  images: boolean, signal?: AbortSignal,
): Promise<ToolExecutionResult> {
  throwIfAborted(signal);
  if (typeof args.path !== 'string') throw new Error('artifact_preview requires a workspace file path.');
  const target = resolveWorkspacePath(args.path, state.root);
  const format = path.extname(target).slice(1).toLowerCase();
  if (!['pptx', 'docx', 'xlsx', 'png', 'jpeg', 'jpg', 'webp'].includes(format)) {
    throw new Error('Supported previews: PPTX, DOCX, XLSX, PNG, JPEG and WebP.');
  }
  const pages = args.pages === 'all' ? undefined : args.pages;
  if (pages !== undefined && (!Array.isArray(pages) || !pages.length || pages.length > 9 || new Set(pages).size !== pages.length
    || pages.some(page => !Number.isSafeInteger(page) || page < 1))) throw new Error('Select 1–9 unique positive page numbers or "all".');

  // Only validated bytes cross the worker boundary. Previews never authorize a later overwrite.
  const { handle, info } = await openValidatedReadableFile(target, state);
  let bytes: Uint8Array;
  try {
    if (!info.isFile() || !info.size || info.size > DOCUMENT_PREVIEW_MAX_BYTES) throw new Error('Expected a nonempty file up to 32 MiB.');
    bytes = new Uint8Array(info.size);
    let offset = 0;
    while (offset < bytes.length) {
      throwIfAborted(signal);
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw new Error('File changed during preview.');
      offset += bytesRead;
    }
  } finally { await handle.close(); }

  const { summary, image } = await render({ format, bytes, images, pages }, signal);
  return { content: JSON.stringify({ format, ...summary }), containsExternalContext: true,
    ...(image ? { attachments: [{ id: randomUUID(), name: 'preview.jpg', type: 'image/jpeg', size: image.length,
      url: 'data:image/jpeg;base64,' + Buffer.from(image).toString('base64') }] } : {}) };
}

async function render(input: PreviewInput, signal?: AbortSignal): Promise<PreviewResult> {
  throwIfAborted(signal);
  const entry = workerEntry(import.meta.url, './artifact-preview-worker.mjs', './artifact-preview-worker');
  const worker = new Worker(entry.path, { execArgv: entry.execArgv, workerData: input, transferList: [input.bytes.buffer as ArrayBuffer],
    resourceLimits: { maxOldGenerationSizeMb: 192 } });
  const deadline = AbortSignal.timeout(30_000);
  try {
    return await abortable(new Promise<PreviewResult>((resolve, reject) => {
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', code => reject(new Error(`Preview worker exited before rendering (${code}).`)));
    }), signal ? AbortSignal.any([signal, deadline]) : deadline);
  } finally { await worker.terminate(); }
}
