import type { RuntimeToolDefinition } from '@setsuna-desktop/contracts';
import { capabilityTerms } from '../../shared/capability-terms.js';

const reads = new Set(['read', 'search', 'list', 'preview', 'readonly']);
const outputFields = new Set(['content', 'body', 'text']);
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

const negation = /不要|不允许|不得|禁止|无需|排除|(?:请|也|先|就)别|(?<!\p{Script=Han})别|不(?=使用|用|需|在|走|按|查|搜|看|读|写|改|删|合并)|\b(?:without|avoid|skip|ignore|exclud(?:e|ing)|leave out|except|never|no|not|don['’]t|instead of)\b/iu;
const clauses = /[,，;；。？！?!\n]|\.(?=\s)|而是|改用|\bbut\b/iu;
const identifier = /\b[\da-f]{8}-?[\da-f]{4}-?[\da-f]{4}-?[\da-f]{4}-?[\da-f]{12}\b|\b[\w.+-]+@[\w.-]+\.\w+\b/giu;
const itemNumber = /(?:[#＃]|(?:编号|单号)\s*为?)\s*\d+|第\s*\d+\s*号|\b(?:issue|pr|pull request|number)\s+\d+\b/iu;
const filterCondition = /筛选|筛出|过滤|提到|提及|包含|匹配|关键[字词]|标题[中里]?(?:有|含|带|出现)|\b(?:filter|narrow down|mentions?|contain(?:s|ing)?|matching|keyword|in (?:the )?(?:title|body|description))\b/iu;

function retrievalTerms(prose: string) {
  // Keep identifiers and path components out of metadata matching (including schema examples).
  const withoutIds = prose.replace(identifier, ' ');
  const text = withoutIds.replace(/(?<![\w./-])(?:[\w.-]+[\\/])*[\w-]+\.[a-z]\w*\b(?![./])/giu, ' file ')
    .replace(/[\w-]*_[\w-]+|\b(?!read-only\b|pull-requests?\b)\w+(?:-\w+)+\b/giu, ' ');
  // Mark the filter before tokenization so words inside a title or keyword are search data.
  const criteria = text.replace(filterCondition, ' search ');
  const words = capabilityTerms(criteria.toLowerCase()).filter(term => !/^\d+$/u.test(term));
  // The leading operation governs discovery. In "check whether a PR can merge" or
  // "search for update", later verbs describe the subject of a read.
  const action = words.find(term => reads.has(term) || writes.has(term));
  const terms = action && reads.has(action) ? words.filter(term => !writes.has(term)) : words;
  // A filter describes a collection even when its operand looks like an issue number.
  // Otherwise prefer the resource identity over a generic "find" or "show".
  const single = !terms.includes('code') && !terms.includes('file') && (itemNumber.test(prose) || withoutIds !== prose);
  let operation: string;
  if (criteria !== text) operation = 'search';
  else if (single && !terms.includes('list') && !terms.some(term => writes.has(term))) operation = 'read';
  else if (terms.includes('search')) operation = 'search';
  else if (terms.includes('list') || /\b(?:which|most recent|newest)\b/iu.test(text)) operation = 'list';
  else if (/\b(?:what|who|whose)\b/iu.test(text)) operation = 'read';
  else return terms;
  return [...terms.filter(term => term !== 'read' && term !== 'list' && term !== 'search'), operation];
}

function positiveClause(clause: string) {
  if (/(?:不算|除外)\s*$/u.test(clause)) return '';
  // "Skip X and do Y" negates X. "Do not edit and delete" negates both actions.
  const affirmative = clause.replace(/\b(?:skip|avoid|ignore)\b.*?\band\s+/iu, '');
  const prefix = affirmative.split(negation, 1)[0]!;
  // A subject before a prohibition ("本地副本就别查了") isn't a positive scope.
  if (prefix !== affirmative && !capabilityTerms(prefix).some(term => reads.has(term) || writes.has(term))) {
    // A prohibition against editing a named record still identifies the record to inspect.
    if (!capabilityTerms(affirmative.slice(prefix.length)).some(term => writes.has(term))) return '';
  }
  return prefix;
}

// Scope a negative qualifier to its clause. "Edit locally, don't upload" still requests an edit.
function affirmativeQuery(query: string) {
  // Past changes and status descriptions are not instructions to write.
  const normalized = query.replace(/(?:已(?:经)?|未|没(?:有)?)(?:关闭|合并)|\bnot closed\b|(?:修改|更改|改|编辑|更新|删除|创建|合并)(?:了|过)/giu, ' ')
    .replace(/(暂存区|工作区)的?修改(?=$|[，。,\s])/gu, '$1 diff ');
  return normalized.split(clauses).map(positiveClause).join(' ').trim();
}

function searchIntent(query: string, positive: string) {
  const terms = retrievalTerms(positive);
  const onlyNegative = !terms.some(term => reads.has(term) || writes.has(term)) && negation.test(query);
  return {
    terms: onlyNegative && !terms.length ? retrievalTerms(query).filter(term => !writes.has(term)) : terms,
    readOnly: onlyNegative || terms.includes('readonly') || (!terms.some(term => writes.has(term)) && terms.some(term => reads.has(term))),
  };
}

// Recognize command lines before parsing flags, file names and quoted arguments as actions.
// This only selects an advertised tool. The normal execution policy still evaluates the actual command.
function commandTools(query: string, catalog: RuntimeToolDefinition[]) {
  const command = /\b(git|pnpm|npm|yarn|bun|node|python3?|rg|cargo)\s+(\S+)/iu.exec(query);
  if (!command) return;
  const prefix = query.slice(0, command.index);
  if (prefix && !/(?:执行|运行|跑|命令|终端|查看|看|run|execute|shell)\s*[:：]?\s*['"\x60]?$/iu.test(prefix)
    && !/^(?:\s*[$'"\x60]\s*)$/u.test(prefix) && !capabilityTerms(prefix).includes('local')) return;
  return shellTools(catalog, command[1]!.toLowerCase() === 'git' && /^(?:status|diff|log|show)$/iu.test(command[2]!));
}

function shellTools(catalog: RuntimeToolDefinition[], allowGitInspect: boolean) {
  const shell = catalog.find(t => t.name === 'exec_command') ?? catalog.find(t => t.name === 'run_shell_command');
  if (shell) return [shell];
  return allowGitInspect ? catalog.filter(t => t.name === 'git_inspect') : [];
}

/** Ranking only. Never derive any execution or permission decision from a name. */
export function rankTools(query: string, catalog: RuntimeToolDefinition[]) {
  const positive = affirmativeQuery(query);
  const command = commandTools(positive, catalog);
  if (command) return command.map(tool => ({ tool, score: Infinity }));
  const exact = /^[\w-]+$/u.test(query);
  const { terms, readOnly: readIntent } = searchIntent(query, positive);
  const scoped = terms.includes('local') || terms.includes('git');
  // In a workspace search, an identifier is a search operand, not a request to load that tool.
  const codeSearch = terms.includes('search') && (scoped || terms.includes('code'));
  const named = codeSearch && !exact ? undefined : namedTools(positive, catalog);
  if (named && exact) return named.map(tool => ({ tool, score: Infinity }));
  // Git history and staged changes are workspace operations even without a literal command line.
  if (!named && readIntent && (scoped || /暂存区|\bstaged\b/iu.test(positive))
    && (terms.includes('commit') || terms.includes('diff')) && !terms.some(t => ['file', 'code', 'search'].includes(t))) {
    return shellTools(catalog, true).map(tool => ({ tool, score: Infinity }));
  }
  const writeIntent = terms.some(word => writes.has(word));
  const targets = terms.filter(term => !reads.has(term) && !writes.has(term) && term !== 'local');
  const reading = readIntent && terms.includes('read');
  const hasObject = reading && targets.some(term => !outputFields.has(term));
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
      if (hasObject && outputFields.has(term)) return 0;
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
    // Prefer a general fetch over an unrelated specialized getter incidentally mentioning the same ID field.
    const directRead = reading && words.has('read') && action.every(term => term === 'read' || service.includes(term));
    // Posting a top-level comment and replying to an existing comment need different targets.
    const wrongTarget = writeIntent && terms.includes('comment') && action.includes('reply') !== terms.includes('reply');
    return { tool, score: score + scope + intent + (directRead ? 3 : 0) - (wrongTarget ? 12 : 0) };
  }).filter(item => item.score > 0);
  return matches.sort((a, b) => b.score - a.score || a.tool.name.length - b.tool.name.length
    || a.tool.name.localeCompare(b.tool.name));
}
