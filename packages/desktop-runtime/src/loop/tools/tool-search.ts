import type { RuntimeToolDefinition } from '@setsuna-desktop/contracts';
import { isRuntimeReadOnlyTool } from '../context/runtime-read-only-tools.js';

type Filters = { source?: string; readOnly?: boolean };
type Candidate = { tool: RuntimeToolDefinition; score: number; previewOnly: boolean };

let segmenter: Intl.Segmenter | undefined;
function keywords(text: string) {
  const chunks = text.normalize('NFKC').replace(/([a-z])([A-Z])/gu, '$1 $2').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(chunks.flatMap(chunk => {
    if (/^\d+$/u.test(chunk)) return [];
    if (!/\p{Script=Han}/u.test(chunk)) return chunk;
    segmenter ??= new Intl.Segmenter('zh', { granularity: 'word' });
    return Array.from(segmenter.segment(chunk), word => word.segment);
  }));
}

/** Match catalog fields only. Choosing an operation belongs to the caller. */
export function rankTools(query: string, catalog: RuntimeToolDefinition[], filters: Filters = {}): Candidate[] {
  const input = query.trim();
  const exact = catalog.find(tool => tool.name === input);
  const identifier = /\b[\w-]+_[\w-]+\b/gu;
  const identifiers = new Set(input.toLowerCase().match(identifier));
  const queryTerms = [...keywords(input.replace(/\b[\da-f]{8}-?[\da-f]{4}-?[\da-f]{4}-?[\da-f]{4}-?[\da-f]{12}\b/giu, ' ')
    .replace(identifier, ' '))];
  const readOnly = filters.readOnly === true;
  const selectedSource = filters.source?.trim().toLowerCase();

  return (exact ? [exact] : catalog).flatMap(tool => {
    const { name, source } = tool;
    const parts = name.split('__');
    const local = !source && parts.length === 1;
    const origins = source ? [source.id, source.name, ...(source.plugins ?? []).flatMap(p => [p.id, p.name])]
      : [parts[1] ?? 'local'];
    if (selectedSource === 'local' ? !local : selectedSource && !origins.some(id => id.toLowerCase() === selectedSource)) return [];

    // Hints describe discovery, never authorization. Unknown integrations stay unclassified.
    const nativeRead = isRuntimeReadOnlyTool(name);
    const hint = source?.readOnlyHint ?? (local || nativeRead ? nativeRead : undefined);
    if (readOnly && hint === false) return [];

    const id = parts.at(-1)!;
    const named = tool === exact || identifiers.has(name.toLowerCase()) || identifiers.has(id.toLowerCase());
    const fields = Object.keys((tool.inputSchema.properties as Record<string, unknown> | undefined) ?? {});
    const fieldMatch = fields.some(field => identifiers.has(field.toLowerCase()));
    if (!named && !queryTerms.length && !fieldMatch) return [];
    const origin = keywords(origins.join(' '));
    const names = keywords(id);
    const metadata = keywords([tool.description, source?.description, ...fields].join(' '));
    const scope = queryTerms.some(term => origin.has(term));
    const hits = queryTerms.filter(term => names.has(term)).length;
    const details = Number(fieldMatch) + queryTerms.filter(term => !names.has(term) && !origin.has(term) && metadata.has(term)).length;
    if (!named && !scope && !hits && !details) return [];

    const complete = queryTerms.every(term => names.has(term) || origin.has(term) || metadata.has(term));
    const previewOnly = (readOnly && hint !== true) || (!complete && !exact)
      || (!named && (identifiers.size > 0 || source?.readOnlyHint === false));
    return [{ tool, named, scope, score: hits, details, previewOnly, read: hint === true }];
  }).sort((a, b) => Number(b.named) - Number(a.named)
    || Number(b.scope) - Number(a.scope) || b.score - a.score || b.details - a.details
    || Number(b.read) - Number(a.read) || a.tool.name.localeCompare(b.tool.name));
}
