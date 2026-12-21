import { createHash, randomUUID } from 'node:crypto';
import { isRuntimeRasterImageMimeType, type RuntimeThread } from '@setsuna-desktop/contracts';
import { FeatureOperationFailure } from '@setsuna-desktop/feature-core/operation';
import { createFeatureEvent } from '@setsuna-desktop/feature-core/events';
import { answerFormat, locateAnswerFences, stateReset, stateSaved,
  type AnswerHost, type Block, type Source, type Projection, type Reset, type Save } from '../contracts/index.js';
import { matches } from './projection.js';

type Store = { read(id: string): Promise<{ state: Projection; throughSeq: number }> };
const hash = (data: string) => createHash('sha256').update(data).digest('hex');
const conflict = () => new FeatureOperationFailure({
  code: 'REVISION_CONFLICT', message: 'This interactive answer is no longer current.', retryable: false,
});
function requireCurrent(condition: unknown): asserts condition {
  if (!condition) throw conflict();
}
function identity(b: Block): Block {
  return { threadId: b.threadId, turnId: b.turnId, messageId: b.messageId, blockId: b.blockId, digest: b.digest };
}

// Run inside the store's read lease. No transcript, attachments or model diagnostics leave it.
export function projectAnswerSource(thread: Readonly<RuntimeThread>, input: Source) {
  if (thread.featureId || thread.parentThreadId || thread.id !== input.threadId) return null;
  const message = thread.messages.find(m => m.id === input.messageId);
  const turn = thread.turns?.find(t => t.id === input.turnId);
  if (!message || message.role !== 'assistant' || message.visibility === 'model' ||
    message.turnId !== input.turnId || message.status === 'error' ||
    (turn && turn.status !== 'in_progress' && turn.status !== 'completed')) return null;
  // Forks copy messages without their turns. Allow local calculation only, with
  // no inherited resources, saved state or permission to act on the source turn.
  const authorized = !!turn && message.responseFormats?.includes(answerFormat) === true;
  const finished = authorized && message.status === 'complete' && message.phase === 'final_answer' && turn.status === 'completed';
  const images: string[] = [];
  if (input.images && authorized) {
    for (const m of thread.messages) {
      if (m === message || images.length >= 16) break;
      if (m.turnId !== input.turnId) continue;
      for (const a of m.attachments ?? []) {
        if (a.source === 'generated' && isRuntimeRasterImageMimeType(a.type) && images.length < 16) images.push(a.id);
      }
    }
  }
  return { lastSeq: thread.lastSeq, content: input.finished && finished ? message.content : '', finished, images };
}

export class AnswerService {
  constructor(private host: AnswerHost, private store: Store) {}

  private async current(input: Source) {
    requireCurrent(process.env.SETSUNA_DISABLE_INTERACTIVE_ANSWERS !== '1');
    const source = await this.host.source(input);
    requireCurrent(source && (!input.finished || source.finished));
    if (!input.finished) return { ...source, updates: [] };
    const { state, throughSeq } = await this.store.read(input.threadId);
    // A late turn event can land between the source and projection reads.
    return source.lastSeq === throughSeq ? { ...source, updates: state.updates } : null;
  }

  async read(input: Source) {
    const snapshot = await this.current(input) ?? await this.current(input);
    requireCurrent(snapshot);
    const { images, content, updates } = snapshot;
    const { turnId } = input;
    if (!input.finished || !turnId) return { images, blocks: [] };
    const blocks = locateAnswerFences(content, true).flatMap(fence => {
      if (!fence.closed || !fence.id) return [];
      const block = { ...input, turnId, blockId: fence.id, digest: hash(fence.content) };
      const saved = updates.find(item => matches(block, item));
      return [{ blockId: fence.id, digest: block.digest, revision: saved?.revision ?? 0, values: saved?.values ?? {} }];
    });
    return { images, blocks };
  }

  async update(input: Save | Reset) {
    const saving = 'values' in input;
    const values = saving ? input.values : {};
    const fingerprint = hash(JSON.stringify([input.expectedRevision, saving, Object.entries(values).sort()]));
    const revision = input.expectedRevision + 1;
    const block = identity(input);
    const bindings = saving ? await import('./bindings.js') : undefined;
    // Only a failed sequence guard guarantees no event was written. Revalidate
    // source, idempotency and block revision before trying again. Never retry an exception.
    for (let attempt = 0; attempt < 3; attempt++) {
      const snapshot = await this.current({ ...block, finished: true, images: false });
      if (!snapshot) continue;
      const fence = locateAnswerFences(snapshot.content, true).find(f => f.id === input.blockId);
      requireCurrent(fence?.closed && hash(fence.content) === input.digest);
      const update = snapshot.updates.find(item => matches(input, item));
      if (update?.requestId === input.requestId) {
        requireCurrent(update.fingerprint === fingerprint);
        return { values, revision: update.revision };
      }
      requireCurrent(input.expectedRevision === (update?.revision ?? 0));
      if (bindings) requireCurrent(bindings.inspectBindings(fence.content).accepts(values));
      const event = createFeatureEvent(saving ? stateSaved : stateReset, {
        id: randomUUID(), threadId: input.threadId, turnId: input.turnId, createdAt: new Date().toISOString(),
      }, { ...block, requestId: input.requestId, revision, values, fingerprint });
      if (await this.host.append(event, snapshot.lastSeq)) return { revision, values };
    }
    throw conflict();
  }
}
