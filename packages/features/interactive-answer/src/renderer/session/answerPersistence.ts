import type { FeatureOperationTransport } from '@setsuna-desktop/feature-core/operation';
import type { ResourceMap } from '../jsx/protocol.js';
import * as api from '../../contracts/index.js';

export type SavedBlock = { block: api.Block; saved: api.Snapshot };

// Sibling blocks share only an in-flight read. Never reuse a revision across a later mount or write.
const pending = new WeakMap<FeatureOperationTransport, Map<string, Promise<api.AnswerData>>>();

function readMessage(transport: FeatureOperationTransport, source: api.Source) {
  let reads = pending.get(transport);
  if (!reads) pending.set(transport, reads = new Map());
  const key = JSON.stringify(source);
  let request = reads.get(key);
  if (!request) {
    // One unmount must not abort another block's read. Sessions ignore results after their epoch changes.
    request = transport.call(api.readAnswer, source, { signal: AbortSignal.timeout(3000) })
      .finally(() => reads.delete(key));
    reads.set(key, request);
  }
  return request;
}

async function digest(source: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}

export const needsImages = (code: string) => /<(?:Image(?:Block|Gallery|Text(?:Large)?)?|VisualCardItem|BeforeAfterSlider)\b|\bresource\b/.test(code);

export async function loadAnswer(transport: FeatureOperationTransport, location: api.Location, code: string, finished: boolean) {
  const { threadId, turnId, messageId, blockId } = location;
  const images = needsImages(code);
  const result = await readMessage(transport, { threadId, turnId, messageId, finished, images });
  const resources: ResourceMap = images ? { images: result.images.map(ref => ({ ref })) } : {};
  if (!finished) return { resources };
  const hash = await digest(code);
  const match = result.blocks.find(entry => entry.blockId === blockId && entry.digest === hash);
  if (!match || !turnId) throw Error('Answer source changed');
  const block = { ...location, turnId, digest: hash };
  return { resources, block, saved: { revision: match.revision, values: match.values } };
}

export async function persistAnswer(transport: FeatureOperationTransport, { block, saved }: SavedBlock,
  values: api.SavedValues | null, apply: (snapshot: api.Snapshot) => void) {
  const request = { ...block, requestId: crypto.randomUUID(), expectedRevision: saved.revision };
  try {
    const result = values ? await transport.call(api.saveState, { ...request, values }) :
      await transport.call(api.resetState, request);
    apply(result);
  } catch (error) {
    // Refresh a conflicting revision, never repeat a write on the user's behalf.
    const { threadId, turnId, messageId } = block;
    const current = await readMessage(transport, { threadId, turnId, messageId, finished: true, images: false });
    const match = current.blocks.find(entry => entry.blockId === block.blockId && entry.digest === block.digest);
    if (match) apply({ revision: match.revision, values: match.values });
    throw error;
  }
}
