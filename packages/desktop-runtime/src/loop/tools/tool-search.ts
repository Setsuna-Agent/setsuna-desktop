import type { RuntimeToolDefinition } from '@setsuna-desktop/contracts';
import { capabilityTerms } from '../../shared/capability-terms.js';

const reads = new Set(['read', 'search', 'list', 'preview', 'readonly']);
const writes = new Set(['edit', 'create', 'delete', 'cancel', 'write', 'append', 'push', 'merge', 'upload', 'move',
  'send', 'set', 'install', 'uninstall', 'post', 'close', 'terminate', 'deploy', 'exec']);

// Resolve identifiers before tokenizing prose. Never substitute a different server for a revoked qualified name.
function namedTools(query: string, catalog: RuntimeToolDefinition[]) {
  const ids = new Set(query.match(/[\w-]*[_-][\w-]+/gu) ?? []);
  const qualified = [...ids].some(id => /^(?:mcp|extension)__/iu.test(id));
  const exact = catalog.filter(tool => tool.name === query || ids.has(tool.name));
  if (exact.length) return exact;
  const folded = new Set([query, ...ids].map(name => name.toLowerCase()));
  const names = catalog.filter(tool => folded.has(tool.name.toLowerCase()));
  if (qualified || names.length) return names;
  const local = catalog.filter(tool => folded.has(tool.name.split('__').at(-1)!.toLowerCase()));
  return local.length ? local : undefined;
}

/** Ranking only. Never derive any execution or permission decision from a name. */
export function rankTools(query: string, catalog: RuntimeToolDefinition[]) {
  const named = namedTools(query, catalog);
  if (named) return named.map(tool => ({ tool, score: Infinity }));
  const queryTerms = capabilityTerms(query.toLowerCase());
  const readIntent = queryTerms.includes('readonly') || (queryTerms.some(word => reads.has(word))
    && (!queryTerms.some(word => writes.has(word)) || /不要|不允许|禁止|\b(?:without|avoid|not)\b/iu.test(query)));
  const targets = queryTerms.filter(term => !reads.has(term) && !writes.has(term));
  const matches = catalog.map(tool => {
    const name = tool.name.toLowerCase();
    const parts = tool.name.split('__');
    const action = capabilityTerms(parts.at(-1)!);
    if (readIntent && (tool.source?.readOnlyHint === false || action.some(word => writes.has(word)))) return { tool, score: 0 };
    const source = tool.source;
    const origin = [parts[1], source?.id, source?.name, ...(source?.plugins ?? []).flatMap(p => [p.id, p.name])].join(' ');
    const service = capabilityTerms(origin.toLowerCase());
    const description = [tool.description, source?.description,
      ...Object.keys((tool.inputSchema.properties as Record<string, unknown> | undefined) ?? {})].join(' ').toLowerCase();
    const metadata = new Set(capabilityTerms(description));
    const weight = (term: string) => {
      if (service.includes(term)) return 15;
      if (action.includes(term)) return reads.has(term) ? 6 : 9;
      if (term === 'code' && action.includes('text')) return 5;
      if (name.includes(term)) return 4;
      return metadata.has(term) || description.includes(term) ? 1 : 0;
    };
    if (targets.length && !targets.some(weight)) return { tool, score: 0 };
    const score = queryTerms.reduce((sum, term) => sum + weight(term), 0);
    return { tool, score: readIntent && score > 0 && source?.readOnlyHint ? score + 1 : score };
  }).filter(item => item.score > 0);
  return matches.sort((a, b) => b.score - a.score || a.tool.name.length - b.tool.name.length
    || a.tool.name.localeCompare(b.tool.name));
}
