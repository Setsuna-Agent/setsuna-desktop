import { z } from 'zod';
import { defineFeature } from '@setsuna-desktop/feature-core/definition';
import { defineCapability } from '@setsuna-desktop/feature-core/capability';
import { defineFeatureOperation } from '@setsuna-desktop/feature-core/operation';
import { defineFeatureEventContract, type PendingFeatureEventEnvelope } from '@setsuna-desktop/feature-core/events';
import { blockKeyPattern, canUseKey } from './format.js';
export * from './format.js';

export const answerFeature = defineFeature('interactive-answer');
export type AnswerHost = {
  source(input: Source): Promise<{ lastSeq: number; content: string; images: string[]; finished: boolean } | null>;
  append(event: PendingFeatureEventEnvelope, throughSeq: number): Promise<boolean>;
};
export const answerHost = defineCapability<AnswerHost>({
  id: 'interactive-answer.host', description: 'Read source threads and append revision-guarded answer events',
});

const id = z.string().min(1).max(256);
const ref = z.string().refine(canUseKey);
// Copied and legacy messages may have no turn. Only reads can omit it.
const source = z.strictObject({ threadId: id, turnId: id.optional(), messageId: id });
const location = source.extend({ blockId: z.string().regex(blockKeyPattern) });
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const block = location.extend({ turnId: id, digest });
const request = block.extend({ requestId: z.uuid() });
const values = z.record(ref, z.union([z.number().min(-1e15).max(1e15), z.boolean()]))
  .refine(v => Object.keys(v).length <= 64);
const revision = z.number().int().nonnegative();
const save = request.extend({ expectedRevision: revision, values });
const reset = request.extend({ expectedRevision: revision });
const saved = z.strictObject({ revision, values });
export type Location = z.infer<typeof location>;
export type Block = z.infer<typeof block>;
export type SavedValues = z.infer<typeof values>;
export type Snapshot = z.infer<typeof saved>;
export type Save = z.infer<typeof save>;
export type Reset = z.infer<typeof reset>;
export type Request = z.infer<typeof request>;

function operation<I, O>(name: string, input: { parse(v: unknown): I }, output: { parse(v: unknown): O },
  idempotency: 'safe' | 'idempotent' | 'non-idempotent' = 'safe') {
  return defineFeatureOperation<I, O, Record<string, never>>({
    id: 'interactive-answer.' + name, path: '/v1/features/interactive-answer/' + name.replace('.', '/'),
    method: 'POST', input, output, errors: {}, idempotency,
  });
}
const initialization = source.extend({ finished: z.boolean(), images: z.boolean() });
export type Source = z.infer<typeof initialization>;
const initialized = z.strictObject({
  images: z.array(id).max(16),
  blocks: z.array(saved.extend({ blockId: location.shape.blockId, digest })).max(4),
});
export type AnswerData = z.infer<typeof initialized>;
export const readAnswer = operation('message.read', initialization, initialized);
export const saveState = operation('state.save', save, saved, 'idempotent');
export const resetState = operation('state.reset', reset, saved, 'idempotent');

const stateChange = request.extend({ revision, values, fingerprint: id });
export type StateChange = z.infer<typeof stateChange>;

function event<T>(name: string, codec: { parse(v: unknown): T }) {
  return defineFeatureEventContract<T>({
    featureId: answerFeature.id, eventType: 'interactive-answer.' + name, currentVersion: 1,
    codecs: { 1: codec }, migrate: (_, value) => codec.parse(value),
  });
}
export const stateSaved = event('state-saved', stateChange);
export const stateReset = event('state-reset', stateChange);
export const projectionCodec = z.object({ updates: z.array(stateChange) });
export type Projection = z.infer<typeof projectionCodec>;
