import {
  isRuntimeInlineMessageAttachment,
  isRuntimeRasterImageMimeType,
  isRuntimeStoredMessageAttachment,
  type RuntimeInlineMessageAttachment,
  type RuntimeStoredMessageAttachment,
} from '@setsuna-desktop/contracts';
import type { AttachmentStore } from '../ports/attachment-store.js';
import type { ThreadStore } from '../ports/thread-store.js';
import { detectSafeImageMimeType, MAX_IN_MEMORY_RASTER_IMAGE_BYTES, readSafeRasterImageFile, type SafeImageMimeType } from './safe-image.js';

export type ThreadAttachmentImageSource = Readonly<{
  attachments: Pick<AttachmentStore, 'resolveForThread'>;
  threads: Pick<ThreadStore, 'getThread'>;
}>;

type RasterImage = { mimeType: SafeImageMimeType; data: Buffer };

/** Only model-visible user attachments can supply pixels, including in legacy inline histories. */
export async function readThreadAttachmentImage(
  { attachments, threads }: ThreadAttachmentImageSource,
  threadId: string,
  requestedId: string,
): Promise<Readonly<RasterImage & { id: string; name: string }>> {
  const thread = await threads.getThread(threadId);
  if (!thread) throw new Error('当前会话不存在，无法读取图片附件。');
  const attachment = thread.messages
    .filter((message) => message.role === 'user')
    .flatMap((message) => message.attachments ?? [])
    .reverse()
    .find((item): item is RuntimeInlineMessageAttachment | RuntimeStoredMessageAttachment => (
      item.modelVisible !== false && (isRuntimeInlineMessageAttachment(item) || isRuntimeStoredMessageAttachment(item))
      && (isRuntimeInlineMessageAttachment(item) ? item.type.startsWith('image/') : isRuntimeRasterImageMimeType(item.type))
      && (item.id === requestedId || (isRuntimeStoredMessageAttachment(item) && item.assetId === requestedId))
    ));
  if (!attachment) throw new Error(`当前会话中没有可用的图片附件：${requestedId}`);

  if (isRuntimeInlineMessageAttachment(attachment)) {
    const inline = decodeInlineImage(attachment);
    if (!inline) throw new Error('图片附件不是受支持的 PNG、JPEG、GIF 或 WebP 文件。');
    return Object.freeze({ id: attachment.id, name: attachment.name, ...inline });
  }
  if (!isRuntimeRasterImageMimeType(attachment.type)) {
    throw new Error('图片附件不是受支持的 PNG、JPEG、GIF 或 WebP 文件。');
  }

  const resolved = (await attachments.resolveForThread(threadId, [attachment]))[0];
  if (!resolved) throw new Error(`图片附件不可用或不属于当前会话：${requestedId}`);
  if (resolved.attachment.size > MAX_IN_MEMORY_RASTER_IMAGE_BYTES) {
    throw new Error('图片附件过大，无法载入视觉模型；Agent 仍可通过本地文件路径读取。');
  }
  const data = await readSafeRasterImageFile({
    filePath: resolved.absolutePath,
    expectedMimeType: attachment.type,
    expectedSize: resolved.attachment.size,
  });
  if (!data) throw new Error('图片附件不是受支持的 PNG、JPEG、GIF 或 WebP 文件。');
  return Object.freeze({ id: attachment.assetId, name: attachment.name, mimeType: attachment.type, data });
}

function decodeInlineImage(attachment: RuntimeInlineMessageAttachment): RasterImage | null {
  const match = /^data:(image\/(?:png|jpeg|gif|webp));base64,([a-z\d+/=\s]+)$/iu.exec(attachment.url);
  if (!match?.[1] || !match[2]) return null;
  const mimeType = match[1].toLowerCase() as SafeImageMimeType;
  const payload = match[2].replace(/\s/gu, '');
  if (
    mimeType !== attachment.type
    || attachment.size > MAX_IN_MEMORY_RASTER_IMAGE_BYTES
    || !payload.length
    || payload.length % 4 !== 0
    || payload.length > Math.ceil(MAX_IN_MEMORY_RASTER_IMAGE_BYTES / 3) * 4
  ) return null;
  const data = Buffer.from(payload, 'base64');
  if (!data.byteLength || data.byteLength !== attachment.size || data.toString('base64') !== payload) return null;
  return detectSafeImageMimeType(data) === mimeType ? { mimeType, data } : null;
}
