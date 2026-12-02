import { randomUUID } from 'node:crypto';
import { runtimeText, type RuntimeInterfaceLanguage, type RuntimeToolDefinition } from '@setsuna-desktop/contracts';
import type { ToolExecutionContext, ToolExecutionResult } from '../../ports/tool-host.js';
import { readThreadAttachmentImage, type ThreadAttachmentImageSource } from '../../utils/thread-attachment-image.js';
import { nativeImageCodecAvailable } from '../../utils/native-image-codec.js';
import { numberArg, objectInput, requiredStringArg } from './tool-input.js';

export const DESIGN_CROP_IMAGE_TOOL_NAME = 'design_crop_image';
const MAX_INPUT_PIXELS = 32 * 1024 * 1024;
// A full RGBA crop at this size also fits the generated-image store's 20 MiB limit.
const MAX_OUTPUT_EDGE = 2048;

export function designCropImageDefinition(language?: RuntimeInterfaceLanguage): RuntimeToolDefinition {
  const text = runtimeText(language);
  const edge = { type: 'number', minimum: 0, maximum: 1 };
  return {
    name: DESIGN_CROP_IMAGE_TOOL_NAME,
    description: text(
      'Crop a reference image attached to this conversation and return the cropped pixels. Use it before drawing when the user requests only part of a screenshot.',
      '裁切当前会话里附带的参考图片并返回裁图。用户指定只设计截图中的一部分时，在绘制前调用。',
    ),
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['attachmentId', 'region'],
      properties: {
        attachmentId: { type: 'string', description: text('Image ID from the user attachment context.', '附件上下文中的图片 ID。') },
        region: {
          type: 'object', additionalProperties: false, required: ['left', 'top', 'right', 'bottom'],
          description: text(
            'Rectangle edges from 0 to 1 in the visible image. The top left is (0, 0). For the right half use {"left":0.5,"top":0,"right":1,"bottom":1}.',
            '按图中位置指定 0 到 1 的矩形边界，左上角为 (0, 0)。右半边为 {"left":0.5,"top":0,"right":1,"bottom":1}。',
          ),
          properties: { left: edge, top: edge, right: edge, bottom: edge },
        },
      },
    },
  };
}

export async function cropDesignImage(
  images: ThreadAttachmentImageSource,
  input: unknown,
  context: ToolExecutionContext,
): Promise<ToolExecutionResult> {
  const text = runtimeText(context.interfaceLanguage);
  if (!nativeImageCodecAvailable) {
    throw new Error(text(
      'Cropping needs the native image codec, which this Linux build does not ship.',
      '图片裁切依赖原生图片编解码器，当前 Linux 构建不提供。',
    ));
  }
  const args = objectInput(input);
  const attachmentId = requiredStringArg(args.attachmentId, 'attachmentId');
  const region = objectInput(args.region);
  const left = numberArg(region.left);
  const top = numberArg(region.top);
  const right = numberArg(region.right);
  const bottom = numberArg(region.bottom);
  if (left === undefined || top === undefined || right === undefined || bottom === undefined
    || left < 0 || top < 0 || right > 1 || bottom > 1 || left >= right || top >= bottom) {
    throw new Error(text('The crop needs a positive rectangle inside the image.', '裁切范围需要是图片内一个有面积的矩形。'));
  }

  context.signal?.throwIfAborted();
  const source = await readThreadAttachmentImage(images, context.threadId, attachmentId);
  context.signal?.throwIfAborted();
  const { default: sharp } = await import('sharp');
  const image = sharp(source.data, { autoOrient: true, limitInputPixels: MAX_INPUT_PIXELS });
  const { autoOrient: { width, height } } = await image.metadata();
  const x = Math.floor(left * width);
  const y = Math.floor(top * height);
  const bounds = { left: x, top: y, width: Math.ceil(right * width) - x, height: Math.ceil(bottom * height) - y };

  context.signal?.throwIfAborted();
  const { data, info } = await image.extract(bounds)
    .resize(MAX_OUTPUT_EDGE, MAX_OUTPUT_EDGE, { fit: 'inside', withoutEnlargement: true })
    .png({ compressionLevel: 3 })
    .timeout({ seconds: 5 })
    .toBuffer({ resolveWithObject: true });
  context.signal?.throwIfAborted();

  return {
    content: JSON.stringify({ attachmentId: source.id, bounds, width: info.width, height: info.height }),
    attachments: [{
      id: randomUUID(), name: 'reference-crop.png', type: 'image/png', size: data.byteLength,
      source: 'inline', url: `data:image/png;base64,${data.toString('base64')}`,
    }],
  };
}
