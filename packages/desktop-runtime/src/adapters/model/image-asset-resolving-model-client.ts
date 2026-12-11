import {
  isRuntimeGeneratedMessageAttachment,
  isRuntimeInlineMessageAttachment,
  normalizeRuntimeImageCompression,
  type ModelRequest,
  type ModelDiagnosticReporter,
  type RuntimeGeneratedMessageAttachment,
  type RuntimeMessage,
  type RuntimeMessageAttachment,
  type RuntimeImageCompression,
} from '@setsuna-desktop/contracts';
import { createHash } from 'node:crypto';
import type { GeneratedImageReader } from '../../ports/generated-image-store.js';
import type { ModelClient, ModelCompactionRequest } from '../../ports/model-client.js';
import { modelErrorDetails } from './model-error-details.js';
import { ModelImageReferences } from './model-image-references.js';
import { ModelImageTransport } from './model-image-transport.js';

const IMAGE_INPUT_FALLBACK_MESSAGE = [
  'The runtime has already handled any user-facing disclosure for unavailable image inputs.',
  'Do not mention, restate, translate, or repeat an image-input failure or fallback notice.',
  'Continue using only evidence still present in this request, and do not claim unavailable images were visually verified.',
].join(' ');
const IMAGE_INPUT_FALLBACK_NOTICE_MARKER = '图片视觉检查未能完成：模型供应商拒绝了图片输入。';
const IMAGE_INPUT_FALLBACK_NOTICE = `${IMAGE_INPUT_FALLBACK_NOTICE_MARKER}本轮将跳过视觉检查，并基于其余文本和工具结果继续。\n\n`;

/** Resolves opaque, model-visible image assets only for the lifetime of a provider request. */
export class ImageAssetResolvingModelClient implements ModelClient {
  private readonly imageTransport = new ModelImageTransport();
  private readonly originalImageProviders = new Set<string>();
  constructor(
    private readonly inner: ModelClient,
    private readonly imageStore: GeneratedImageReader,
    private readonly options: {
      reportDiagnostic?: ModelDiagnosticReporter;
      getImageCompression?: () => Promise<RuntimeImageCompression | undefined>;
    } = {},
  ) {}

  async *stream(request: ModelRequest) {
    const input = prepareRequestAfterImageFallback(request);
    let resolved = await this.resolveRequest(input);
    let emitted = false;
    for (;;) {
      try {
        for await (const event of this.inner.stream(resolved.request)) {
          emitted = true;
          yield event;
        }
        return;
      } catch (error) {
        if (!emitted && this.retryOriginalImages(input, resolved.usedWebp, error)) {
          resolved = await this.resolveRequest(input);
          continue;
        }
        if (emitted || request.usageContext?.source === 'compaction'
          || !modelImageCount(resolved.request.messages) || !isRejectedImageInputError(error)) throw error;
        // Main-turn requests carry a step snapshot. Emit a deterministic disclosure instead of
        // relying on the fallback model to remember to mention the rejected visual inspection.
        if (request.stepSnapshot) yield { type: 'text_delta' as const, text: IMAGE_INPUT_FALLBACK_NOTICE };
        // Build from the input so the text-only retry also drops the temporary image references.
        yield* this.inner.stream(withoutModelVisibleImages(input));
        return;
      }
    }
  }

  async compactConversation(request: ModelCompactionRequest) {
    if (!this.inner.compactConversation) {
      return { kind: 'unsupported' as const };
    }
    const input = prepareRequestAfterImageFallback(request);
    let resolved = await this.resolveRequest(input, true);
    for (;;) {
      try {
        return resolved.references.bind(await this.inner.compactConversation(resolved.request));
      } catch (error) {
        if (this.retryOriginalImages(input, resolved.usedWebp, error)) {
          resolved = await this.resolveRequest(input, true);
          continue;
        }
        // A checkpoint replaces history. Never make it authoritative after silently removing evidence.
        throw error;
      }
    }
  }

  private async resolveRequest<T extends ModelRequest | ModelCompactionRequest>(request: T, captureCompaction = false) {
    const started = performance.now();
    const snapshot = 'stepSnapshot' in request ? request.stepSnapshot : undefined;
    const imageCount = modelImageCount(request.messages);
    const record = (phase: string, count = imageCount) => {
      try {
        this.options.reportDiagnostic?.({
          phase, threadId: snapshot?.threadId ?? request.sessionId, turnId: snapshot?.turnId,
          stepSeq: snapshot?.threadLastSeq, providerId: request.providerId, model: request.model,
          elapsedMs: Math.round(performance.now() - started), messageCount: request.messages.length, imageCount: count,
        });
      } catch { /* Diagnostics cannot interrupt image preparation. */ }
    };
    record('images.started');
    try {
      // Read once per sampling request so all its images use the same level, while
      // later tool steps pick up saved changes without restarting the runtime.
      const compression = imageCount === 0 || this.originalImageProviders.has(imageProviderKey(request))
        ? 'original' : normalizeRuntimeImageCompression(await this.options.getImageCompression?.());
      const references = new ModelImageReferences(captureCompaction);
      const { messages, usedWebp } = await this.resolveMessages(request.messages, request.signal, compression,
        imageCount, captureCompaction, references);
      record('images.ready', modelImageCount(messages));
      const projectReplayImages = references.projection;
      return { request: { ...request, messages, ...(projectReplayImages ? { projectReplayImages } : {}) }, usedWebp, references };
    } catch (error) {
      record('images.failed');
      throw error;
    }
  }

  private retryOriginalImages(request: ModelRequest | ModelCompactionRequest, usedWebp: boolean, error: unknown): boolean {
    if (!usedWebp || request.signal?.aborted || this.originalImageProviders.has(imageProviderKey(request))) return false;
    const details = modelErrorDetails(error).toLowerCase();
    if (!details.includes('webp') || !/unsupported|not supported|does not support|not allowed|invalid.*(?:format|mime|media.type)/u.test(details)) return false;
    // Some compatible endpoints accept fewer formats than their protocol. Retry
    // only explicit format rejection, preserving the complete original image.
    this.originalImageProviders.add(imageProviderKey(request));
    if (this.originalImageProviders.size > 64) this.originalImageProviders.delete(this.originalImageProviders.values().next().value!);
    return true;
  }

  private async resolveMessages(messages: RuntimeMessage[], signal: AbortSignal | undefined, compression: RuntimeImageCompression,
    imageCount: number, captureCompaction: boolean, references: ModelImageReferences) {
    const resolved: RuntimeMessage[] = [];
    // Assign references in encounter order. An appended image must never change an
    // earlier provider message, or that part of the prompt cache becomes unusable.
    const toolImageNotes: RuntimeMessage[] = [];
    let usedWebp = false;
    // Decode at most one history image per request at a time. A long screenshot
    // history must not allocate every full-resolution pixel buffer concurrently.
    for (const message of messages) {
      signal?.throwIfAborted();
      if (imageCount || captureCompaction) references.restore(message);
      // Tool replies to a parallel call batch must stay together on the wire.
      if (toolImageNotes.length && message.visibility !== 'transcript' && (message.role === 'user' || message.role === 'assistant')) {
        resolved.push(...toolImageNotes.splice(0));
      }
      const inputAttachments = modelInputAttachments(message);
      if (!inputAttachments?.length) {
        resolved.push(message);
        continue;
      }
      const compareImages = imageCount > 1 || captureCompaction || references.hasSeenImages;
      const attachments: RuntimeMessageAttachment[] = [];
      const slots = [];
      const fallbackCopies = new Map<RuntimeMessageAttachment, string>();
      for (const attachment of inputAttachments) {
        signal?.throwIfAborted();
        const source = needsModelAssetResolution(attachment)
          ? await this.imageStore.read(attachment.assetId)
          : inlineImageData(attachment, compareImages, compression);
        const digest = compareImages && source?.data ? createHash('sha256').update(source.data).digest('hex') : undefined;
        if (!source) {
          attachments.push(attachment);
          continue;
        }
        const slot = references.next(digest);
        slots.push(slot);
        if (slot.duplicate) continue;
        const inline = 'inline' in source ? source.inline : undefined;
        if (!source.data) {
          attachments.push(inline ?? attachment);
          continue;
        }
        const data = Buffer.isBuffer(source.data) ? source.data : Buffer.from(source.data);
        const image = await this.imageTransport.prepare(data, source.type, compression, digest);
        usedWebp ||= image.type === 'image/webp' && source.type !== image.type;
        const prepared = inline && image.data === data ? inline : {
          id: attachment.id, name: attachment.name, type: image.type, size: image.data.byteLength,
          modelVisible: true, url: `data:${image.type};base64,${image.data.toString('base64')}`,
        };
        attachments.push(prepared);
        if (digest) references.capture(prepared.url, slot.number, digest);
        if (slot.from) fallbackCopies.set(prepared, slot.from.checkpointId);
      }
      resolved.push(references.annotate(message, attachments, slots, fallbackCopies, toolImageNotes));
    }
    signal?.throwIfAborted();
    resolved.push(...toolImageNotes);
    return { messages: resolved, usedWebp };
  }
}

function imageProviderKey(request: ModelRequest | ModelCompactionRequest): string {
  return JSON.stringify([request.providerId, request.model]);
}

function inlineImageData(attachment: RuntimeMessageAttachment, compareImages: boolean, compression: RuntimeImageCompression) {
  if (!isRuntimeInlineMessageAttachment(attachment) || !isModelVisibleImage(attachment)) return null;
  const match = /^data:(image\/[^;,\s]+);base64,([a-z\d+/\s]+(?:=\s*){0,2})$/iu.exec(attachment.url);
  if (!match?.[1] || !match[2]) return null;
  const type = match[1].toLowerCase();
  const encoded = match[2].replace(/\s/gu, '');
  if (!encoded) return null;
  // Legacy MIME data URLs allow case variation and folded Base64; providers need a single line.
  const prefix = `data:${type};base64,`;
  const inline = type === attachment.type && attachment.url.startsWith(prefix) && encoded === match[2]
    ? attachment : { ...attachment, type, url: prefix + encoded };
  // A lone inline original needs the same label as in later requests, but no decoded copy.
  const needsBytes = compareImages || (compression !== 'original' && type === 'image/png');
  const data = needsBytes ? Buffer.from(encoded, 'base64') : undefined;
  return { inline, type, data: data?.length ? data : undefined };
}

function withoutModelVisibleImages<T extends ModelRequest | ModelCompactionRequest>(request: T): T {
  return withoutMatchingModelVisibleImages(request, () => true);
}

function prepareRequestAfterImageFallback<T extends ModelRequest | ModelCompactionRequest>(request: T): T {
  const noticeIndex = findLatestFallbackNoticeIndex(request.messages);
  if (noticeIndex < 0) return request;
  const currentTurnId = 'stepSnapshot' in request ? request.stepSnapshot?.turnId : undefined;
  const fallbackOccurredInCurrentTurn = Boolean(currentTurnId && request.messages.some((message) => (
    message.turnId === currentTurnId && isImageFallbackNoticeMessage(message)
  )));

  // Keep the disclosure in the persisted transcript, but never feed it back to the model.
  // Otherwise a provider can imitate every historical copy on each following tool step.
  const messages = request.messages.flatMap((message, messageIndex): RuntimeMessage[] => {
    const content = isImageFallbackNoticeMessage(message)
      ? stripImageFallbackNotices(message.content)
      : message.content;
    const attachments = message.attachments?.filter((attachment) => !(
      isModelVisibleImage(attachment)
      && (fallbackOccurredInCurrentTurn || messageIndex < noticeIndex)
    ));
    if (!content && !message.toolCalls?.length && !attachments?.length) return [];
    if (content === message.content && attachments?.length === message.attachments?.length) return [message];
    return [{
      ...message,
      content,
      attachments: attachments?.length ? attachments : undefined,
    }];
  });
  return withImageInputFallbackMessage({ ...request, messages });
}

function withoutMatchingModelVisibleImages<T extends ModelRequest | ModelCompactionRequest>(
  request: T,
  shouldRemove: (attachment: RuntimeMessageAttachment, messageIndex: number) => boolean,
): T {
  let removed = false;
  const messages = request.messages.map((message, messageIndex) => {
    const attachments = message.attachments?.filter((attachment) => {
      if (!isModelVisibleImage(attachment) || !shouldRemove(attachment, messageIndex)) return true;
      removed = true;
      return false;
    });
    if (attachments?.length === message.attachments?.length) return message;
    return { ...message, attachments: attachments?.length ? attachments : undefined };
  });
  if (!removed) return request;
  return withImageInputFallbackMessage({ ...request, messages });
}

function withImageInputFallbackMessage<T extends ModelRequest | ModelCompactionRequest>(request: T): T {
  if (request.messages.some((message) => message.id === 'runtime_image_input_fallback')) return request;
  const messages = [...request.messages];
  const firstConversationIndex = messages.findIndex((message) => message.role !== 'system' && message.role !== 'developer');
  const insertionIndex = firstConversationIndex < 0 ? messages.length : firstConversationIndex;
  const referenceMessage = messages[insertionIndex] ?? messages.at(-1);
  messages.splice(insertionIndex, 0, {
    id: 'runtime_image_input_fallback',
    turnId: referenceMessage?.turnId,
    role: 'developer',
    promptSource: 'runtime_context',
    content: IMAGE_INPUT_FALLBACK_MESSAGE,
    createdAt: referenceMessage?.createdAt ?? '1970-01-01T00:00:00.000Z',
    status: 'complete',
    visibility: 'model',
  });
  return { ...request, messages };
}

function findLatestFallbackNoticeIndex(messages: RuntimeMessage[]): number {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message && isImageFallbackNoticeMessage(message)) return index;
  }
  return -1;
}

function isImageFallbackNoticeMessage(message: RuntimeMessage): boolean {
  return message.role === 'assistant' && message.content.includes(IMAGE_INPUT_FALLBACK_NOTICE_MARKER);
}

function stripImageFallbackNotices(content: string): string {
  return content
    .split(IMAGE_INPUT_FALLBACK_NOTICE.trim())
    .join('')
    .replace(/^\s+/, '')
    .replace(/\n{3,}/g, '\n\n');
}

function modelInputAttachments(message: RuntimeMessage) {
  if (message.visibility === 'transcript') return;
  if (message.role === 'user' || (message.role === 'tool' && message.toolCallId)) return message.attachments;
}

function modelImageCount(messages: RuntimeMessage[]): number {
  return messages.reduce((count, message) => count + (modelInputAttachments(message)?.filter(isModelVisibleImage).length ?? 0), 0);
}

function isModelVisibleImage(attachment: RuntimeMessageAttachment): boolean {
  return /^image\//iu.test(attachment.type) && (isRuntimeGeneratedMessageAttachment(attachment)
    ? attachment.modelVisible === true : attachment.modelVisible !== false);
}

function isRejectedImageInputError(error: unknown): boolean {
  const details = modelErrorDetails(error).toLowerCase();
  if (!details.includes('image')) return false;
  return details.includes('new_sensitive')
    || details.includes('image is sensitive')
    || (details.includes('image input') && /\b(?:unsafe|moderation|rejected|not allowed|sensitive)\b/.test(details));
}

function needsModelAssetResolution(
  attachment: RuntimeMessageAttachment,
): attachment is RuntimeGeneratedMessageAttachment {
  // Managed generated images predate model-visible assets and may omit the flag.
  // Only tool images explicitly marked true are eligible for provider hydration.
  return isRuntimeGeneratedMessageAttachment(attachment) && attachment.modelVisible === true;
}
