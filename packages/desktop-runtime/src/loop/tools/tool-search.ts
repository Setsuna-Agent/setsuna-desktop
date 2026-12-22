import type { RuntimeToolDefinition } from '@setsuna-desktop/contracts';
import { capabilityTerms } from '../../shared/capability-terms.js';

const reads = new Set(['read', 'search', 'list', 'preview', 'readonly']);
const writes = new Set(['edit', 'create', 'delete', 'cancel', 'write', 'append', 'push', 'merge', 'upload', 'move',
  'send', 'set', 'install', 'uninstall', 'post', 'close', 'terminate', 'deploy', 'exec',
  'configure', 'fork', 'restore', 'convert', 'duplicate', 'resolve', 'publish', 'spawn', 'interrupt', 'attach', 'link']);

// Canonical local tool names often omit the object (edit) or operation (write_file creates files).
// Keep retrieval terms out of the model's tool definitions.
const workspaceTerms = new Map([
  ['read_file', 'file'], ['write_file', 'create file'], ['append_file', 'file'], ['delete_file', 'file'],
  ['edit', 'file code'], ['apply_patch', 'file code'], ['search_text', 'code file'],
  ['list_directory', 'directory file'], ['find_files', 'file'], ['git_inspect', 'git status diff log'],
  ['exec_command', 'command'], ['run_shell_command', 'command'],
]);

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

const negation = /不要|不允许|不得|禁止|请别|也别|(?<!\p{Script=Han})别|不(?=写|改|删)|\b(?:without|avoid|never|not|don['’]t)\b/iu;

// Scope a negative qualifier to its clause. "Edit locally, don't upload" still requests an edit.
function searchIntent(query: string) {
  const positive = query.split(/[,，;；。\n]/u).map(clause => clause.split(negation, 1)[0]).join(' ').trim();
  const prose = positive.replace(/[\w-]*_[\w-]+/gu, ' ');
  const terms = capabilityTerms(prose.toLowerCase());
  const hasAction = terms.some(term => reads.has(term) || writes.has(term));
  const onlyNegative = !hasAction && negation.test(query);
  return {
    positive,
    terms: onlyNegative ? capabilityTerms(query.toLowerCase()).filter(term => !writes.has(term)) : terms,
    readOnly: onlyNegative || terms.includes('readonly') || (!terms.some(term => writes.has(term)) && terms.some(term => reads.has(term))),
  };
}

// Recognize command lines before parsing flags, file names and quoted arguments as actions.
// This only selects an advertised tool. The normal execution policy still evaluates the actual command.
function commandTools(query: string, catalog: RuntimeToolDefinition[]) {
  const command = /\b(git|pnpm|npm|yarn|bun|node|python3?|rg|cargo)\s+(\S+)/iu.exec(query);
  if (!command) return;
  const prefix = query.slice(0, command.index);
  if (negation.test(prefix)) return;
  if (prefix && !/(?:执行|运行|跑|命令|终端|查看|看|run|execute|shell)\s*[:：]?\s*['"\x60]?$/iu.test(prefix)
    && !/^(?:\s*[$'"\x60]\s*)$/u.test(prefix) && !capabilityTerms(prefix).includes('local')) return;
  const shell = catalog.find(t => t.name === 'exec_command') ?? catalog.find(t => t.name === 'run_shell_command');
  if (shell) return [shell];
  if (command[1]!.toLowerCase() === 'git' && /^(?:status|diff|log|show)$/iu.test(command[2]!)) {
    return catalog.filter(t => t.name === 'git_inspect');
  }
  return [];
}

/** Ranking only. Never derive any execution or permission decision from a name. */
export function rankTools(query: string, catalog: RuntimeToolDefinition[]) {
  const command = commandTools(query, catalog);
  if (command) return command.map(tool => ({ tool, score: Infinity }));
  const exact = /^[\w-]+$/u.test(query);
  const { positive, terms, readOnly: readIntent } = searchIntent(query);
  const scoped = terms.includes('local') || terms.includes('git');
  // In a workspace search, an identifier is a search operand, not a request to load that tool.
  const codeSearch = terms.includes('search') && (scoped || terms.includes('code'));
  const named = codeSearch && !exact ? undefined : namedTools(positive, catalog);
  if (named && exact) return named.map(tool => ({ tool, score: Infinity }));
  const writeIntent = terms.some(word => writes.has(word));
  const targets = terms.filter(term => !reads.has(term) && !writes.has(term) && term !== 'local');
  const matches = (named ?? catalog).map(tool => {
    const name = tool.name.toLowerCase();
    const parts = name.split('__');
    const action = capabilityTerms(parts.at(-1)!);
    const source = tool.source;
    const workspace = workspaceTerms.get(name);
    const mutable = source?.readOnlyHint === false || action.some(word => writes.has(word));
    if (readIntent && mutable) return { tool, score: 0 };
    if (named) return { tool, score: Infinity };
    const origin = [parts[1], source?.id, source?.name, ...(source?.plugins ?? []).flatMap(p => [p.id, p.name])].join(' ');
    const service = capabilityTerms(origin.toLowerCase());
    const words = new Set([...action, ...(workspace?.split(' ') ?? [])]);
    const description = [tool.description, source?.description,
      ...Object.keys((tool.inputSchema.properties as Record<string, unknown> | undefined) ?? {})].join(' ').toLowerCase();
    const metadata = new Set(capabilityTerms(description));
    const weight = (term: string) => {
      if (term === 'local' || term === 'readonly' || (readIntent && writes.has(term))) return 0;
      if (term === 'list' && !words.has(term) && words.has('read')) return 5;
      if (reads.has(term) || writes.has(term)) return words.has(term) ? 10 : 0;
      // A repository or page often scopes the requested resource (a file, release or comment).
      // Keep object matches even when the same word also occurs in a service identifier.
      const originScore = service.includes(term) ? 18 : 0;
      if (words.has(term)) return originScore + (term === 'repo' || term === 'page' ? 4 : 10);
      if (originScore) return originScore;
      return metadata.has(term) || (term.length > 2 && description.includes(term)) ? 1 : 0;
    };
    const score = terms.reduce((sum, term) => sum + weight(term), 0);
    if (!score || (targets.length && !targets.some(weight) && !scoped)) return { tool, score: 0 };
    const scope = workspace ? (scoped ? 24 : 2) : 0;
    const intent = mutable && !writeIntent ? -4 : readIntent && source?.readOnlyHint ? 1 : 0;
    return { tool, score: score + scope + intent };
  }).filter(item => item.score > 0);
  return matches.sort((a, b) => b.score - a.score || a.tool.name.length - b.tool.name.length
    || a.tool.name.localeCompare(b.tool.name));
}
