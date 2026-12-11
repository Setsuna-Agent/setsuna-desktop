import {
  RUNTIME_PROVIDER_METADATA_MAX_BYTES,
  type ModelCompactionResult, type RuntimeCompactionImageReferences, type RuntimeJsonObject,
  type RuntimeMessage, type RuntimeMessageAttachment,
} from '@setsuna-desktop/contracts';
import { createHash } from 'node:crypto';
import { PROVIDER_METADATA_SEMANTIC_BINDING_RESERVE_BYTES } from '../../utils/runtime-message-semantic-fingerprint.js';

type ImageIdentity = NonNullable<RuntimeCompactionImageReferences['retained'][number]>;
type CheckpointImage = { checkpointId: string; position: number };
type ImageSlot = { number: number; duplicate?: boolean; from?: CheckpointImage };
type ProjectMessage = (replayed: ReadonlySet<string>) => RuntimeMessage;

/** The registry belongs to one sampling request. Persist only identities of images a checkpoint actually retains. */
export class ModelImageReferences {
  private lastNumber = 0;
  private readonly seen = new Map<string, ImageSlot>();
  private readonly byWireUrl?: Map<string, Map<number, string>>;
  private readonly projections = new Map<RuntimeMessage, ProjectMessage>();

  constructor(captureCompaction: boolean) {
    if (captureCompaction) this.byWireUrl = new Map();
  }

  restore(message: RuntimeMessage) {
    const envelope = message.providerMetadata?.openAiResponsesCompaction;
    if (!message.contextCompaction || message.visibility === 'transcript' || !envelope || envelope.mode === 'responses-v2') return;
    const images = retainedUserImages(envelope.items);
    const refs = envelope.imageReferences;
    this.lastNumber = Math.max(this.lastNumber, refs?.lastNumber ?? 0);
    for (const image of images) this.lastNumber = Math.max(this.lastNumber, image.label ?? 0);
    images.forEach(({ url, label }, position) => {
      if (!url) return;
      const saved = refs?.retained.length === images.length ? refs.retained[position] : undefined;
      const digest = saved?.sha256 ?? legacyOriginalDigest(url);
      if (!digest) return;
      const number = saved?.number ?? label ?? this.seen.get(digest)?.number ?? ++this.lastNumber;
      if (!this.seen.has(digest)) this.seen.set(digest, { number, from: { checkpointId: message.id, position } });
      this.capture(url, number, digest);
    });
  }

  get hasSeenImages() { return this.seen.size > 0; }

  next(digest?: string): ImageSlot {
    const prior = digest ? this.seen.get(digest) : undefined;
    const number = prior?.number ?? ++this.lastNumber;
    // Keep one fallback copy until the provider has verified native replay for this checkpoint.
    if (digest) this.seen.set(digest, { number });
    return prior?.from ? prior : { number, duplicate: Boolean(prior) };
  }

  capture(url: string, number: number, digest: string) {
    if (!this.byWireUrl) return;
    const candidates = this.byWireUrl.get(url) ?? new Map<number, string>();
    candidates.set(number, digest);
    this.byWireUrl.set(url, candidates);
  }

  annotate(message: RuntimeMessage, attachments: RuntimeMessageAttachment[], slots: ImageSlot[],
    fallbackCopies: Map<RuntimeMessageAttachment, string>, toolNotes: RuntimeMessage[]): RuntimeMessage {
    const isTool = message.role === 'tool';
    const note = isTool ? {
      id: `image_refs_${message.id}`, turnId: message.turnId, role: 'user' as const,
      promptSource: 'runtime_context' as const, visibility: 'model' as const, status: 'complete' as const,
      createdAt: message.createdAt, content: '',
    } : message;
    const withLabels = (replayed?: ReadonlySet<string>) => {
      const labels = slots.map(({ number, duplicate, from }) => from && replayed?.has(from.checkpointId)
        ? `see #${number} (retained image ${from.position + 1})` : `${duplicate ? 'see ' : ''}#${number}`).join(', ');
      const prefix = isTool ? `Images from tool call ${JSON.stringify(message.toolCallId)} in order` : 'Images in order';
      return [note.content, `[${prefix}: ${labels}]`].filter(Boolean).join('\n\n');
    };
    const copy = { ...message, content: isTool || !slots.length ? message.content : withLabels(),
      attachments: attachments.length ? attachments : undefined };
    if (isTool && slots.length) {
      const toolNote = { ...note, content: withLabels() };
      toolNotes.push(toolNote);
      if (fallbackCopies.size) this.projections.set(toolNote, (replayed) => ({ ...toolNote, content: withLabels(replayed) }));
    }
    if (fallbackCopies.size) this.projections.set(copy, (replayed) => {
      const remaining = attachments.filter((attachment) => !replayed.has(fallbackCopies.get(attachment) ?? ''));
      return { ...copy, content: isTool ? copy.content : withLabels(replayed), attachments: remaining.length ? remaining : undefined };
    });
    return copy;
  }

  get projection() {
    return this.projections.size
      ? (message: RuntimeMessage, replayed: ReadonlySet<string>) => this.projections.get(message)?.(replayed) ?? message : undefined;
  }

  bind(result: ModelCompactionResult): ModelCompactionResult {
    if (result.kind !== 'native' || !this.byWireUrl || !this.lastNumber) return result;
    const envelope = result.providerMetadata.openAiResponsesCompaction;
    if (!envelope || envelope.mode === 'responses-v2') return result;
    const images = retainedUserImages(envelope.items);
    // Even a text-only replacement can contain "see #1" after the provider compacts the corresponding tool image.
    const retained = images.map(({ url, label }): ImageIdentity | null => {
      const candidates = url && this.byWireUrl?.get(url);
      if (!candidates) return null;
      // Distinct source PNGs can yield identical lossy WebPs. Their outgoing slots distinguish them.
      const number = label !== undefined && candidates.has(label) ? label
        : candidates.size === 1 ? candidates.keys().next().value : undefined;
      return number === undefined ? null : { number, sha256: candidates.get(number)! };
    });
    const providerMetadata = { ...result.providerMetadata, openAiResponsesCompaction: {
      ...envelope, imageReferences: { lastNumber: this.lastNumber, retained },
    } };
    // Keep an otherwise replayable checkpoint if optional identities would exceed the persistence cap.
    return Buffer.byteLength(JSON.stringify(providerMetadata)) + PROVIDER_METADATA_SEMANTIC_BINDING_RESERVE_BYTES <= RUNTIME_PROVIDER_METADATA_MAX_BYTES
      ? { ...result, providerMetadata } : result;
  }
}

function legacyOriginalDigest(url: string): string | undefined {
  // The runtime only transcodes to WebP. Older checkpoints preserve original bytes for these formats.
  const prefix = /^data:image\/(?:png|jpeg|gif);base64,/iu.exec(url);
  if (!prefix) return undefined;
  const bytes = Buffer.from(url.slice(prefix[0].length), 'base64');
  return bytes.length ? createHash('sha256').update(bytes).digest('hex') : undefined;
}

/** Only inspect public user content. Encrypted state, files, and remote image URLs remain opaque. */
function retainedUserImages(items: RuntimeJsonObject[]) {
  const images: { url?: string; label?: number }[] = [];
  for (const item of items) {
    if (item.role !== 'user' || item.type !== 'message' || !Array.isArray(item.content)) continue;
    const parts = item.content.filter((part): part is RuntimeJsonObject => Boolean(part) && typeof part === 'object' && !Array.isArray(part));
    const text = parts.find((part) => part.type === 'input_text')?.text;
    const list = typeof text === 'string' && /\[Images in order: ([^\]\n]+)\]$/u.exec(text)?.[1];
    const numbers = list ? list.split(', ').filter((slot) => /^#\d+$/u.test(slot)).map((slot) => Number(slot.slice(1))) : [];
    let index = 0;
    for (const part of parts) {
      if (part.type !== 'input_image') continue;
      const url = typeof part.image_url === 'string' && part.image_url.startsWith('data:') ? part.image_url : undefined;
      const number = numbers[index++];
      images.push({ url, label: Number.isSafeInteger(number) ? number : undefined });
    }
  }
  return images;
}
