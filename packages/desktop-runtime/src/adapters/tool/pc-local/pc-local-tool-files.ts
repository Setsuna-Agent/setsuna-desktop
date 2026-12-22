/** Workspace file discovery and validated reads. */

import type {
  RuntimePermissionProfile,
  RuntimeSandboxWorkspaceWrite,
} from '@setsuna-desktop/contracts';
import { readdir, stat, type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import type {
  WorkspaceSearchEngine,
  WorkspaceTextSearchMatch,
} from '../../../ports/workspace-search-engine.js';
import { isNodeErrorCode } from '../../../shared/node-errors.js';
import { estimateUtf8Tokens, TOOL_OUTPUT_BUDGET_DEFAULT_TOKENS } from '../../../loop/tools/tool-output-budget.js';
import {
  buildFileMentionIndex,
  findFileMentionSuggestions,
  type FileMentionEntry,
} from '../file-mentions.js';
import {
  DEFAULT_FIND_RESULTS,
  DEFAULT_SEARCH_RESULTS,
  MAX_FIND_RESULTS,
  MAX_LIST_ENTRIES,
  MAX_SEARCH_CONTEXT_LINES,
  MAX_SEARCH_RESULTS,
  MAX_TEXT_BYTES,
} from './pc-local-tool-constants.js';
import { withWorkspaceFiles, workspaceFileKey } from '../../workspace/workspace-file-coordinator.js';
import { observationKey, rememberMissingRead, rememberRead, type FileReadCacheState } from './pc-local-tool-file-observation.js';
import type { FileMutationState } from './pc-local-tool-file-transaction.js';
export { rememberRead } from './pc-local-tool-file-observation.js';
export {
  appendLocalFile,
  applyLocalPatch,
  deleteLocalFile,
  editLocalFile,
  writeLocalFile,
} from './pc-local-tool-file-mutations.js';
import {
  deniedSandboxRuleForPath,
  formatAccessiblePath,
  formatPath,
  normalizePermissionProfile,
  resolveReadablePath,
  workspaceRelativePath,
} from './pc-local-tool-paths.js';
import { pathWithinRoot } from '../../../security/workspace-path-policy.js';
import { openValidatedReadableFile } from './pc-local-tool-secure-read.js';
import {
  boundedInteger,
  errorResult,
  integerOrNull,
  okResult,
  truncateText,
} from './pc-local-tool-utils.js';

type ToolArguments = Record<string, unknown>;

export type FileReadRange = {
  offset: number;
  limit: number | null;
};

export type PcLocalFileState = FileMutationState & FileReadCacheState & {
  root: string;
  environmentId?: string;
  automaticFileBase?: ReadonlyMap<string, string | null>;
  fileAccessBase?: ReadonlyMap<string, string>;
  permissionProfile?: RuntimePermissionProfile;
  sandboxWorkspaceWrite?: RuntimeSandboxWorkspaceWrite;
  directToolReadableRoots?: readonly string[];
  workspaceSearchEngine?: WorkspaceSearchEngine;
};

export async function listDirectory(args: ToolArguments, state: PcLocalFileState) {
  const dirPath = resolveReadablePath(args?.path || '.', state);
  const info = await stat(dirPath);
  if (!info.isDirectory()) return errorResult(`Path is not a directory: ${formatAccessiblePath(dirPath, state)}`);

  const entries = await readdir(dirPath, { withFileTypes: true });
  const sorted = entries
    .filter((entry) => entry.name !== '.DS_Store')
    .sort((left, right) => {
      if (left.isDirectory() !== right.isDirectory()) return left.isDirectory() ? -1 : 1;
      return left.name.localeCompare(right.name);
    });
  const visible = sorted.slice(0, MAX_LIST_ENTRIES);
  const lines = visible.map((entry) => `${entry.isDirectory() ? '[DIR] ' : '      '}${entry.name}`);
  if (sorted.length > visible.length) lines.push(`... ${sorted.length - visible.length} more entries`);

  return okResult(
    `Directory listing for ${formatAccessiblePath(dirPath, state)}:\n${lines.join('\n') || '(empty)'}`,
    `listed ${formatAccessiblePath(dirPath, state)}`,
  );
}

export async function findFiles(args: ToolArguments, state: PcLocalFileState) {
  const query = String(args?.query ?? '');
  const maxResults = boundedInteger(args?.max_results, DEFAULT_FIND_RESULTS, 1, MAX_FIND_RESULTS);
  const scopePath = args?.path ? resolveReadablePath(args.path, state) : state.root;
  if (deniedSandboxRuleForPath(scopePath, state)) {
    return errorResult(`Search path is denied by sandbox filesystem policy: ${formatPath(scopePath, state.root)}`);
  }
  const scopeInfo = await stat(scopePath);
  if (!scopeInfo.isDirectory()) return errorResult(`Search path is not a directory: ${formatPath(scopePath, state.root)}`);

  const searchRoot = pathWithinRoot(scopePath, state.root) ? state.root : scopePath;
  const index = await buildFileMentionIndex(searchRoot);
  const scopedIndex = filterFilesByScope(index, scopePath, searchRoot)
    .filter((file) => !deniedSandboxRuleForPath(path.join(searchRoot, ...file.path.split('/')), state));
  const matches = findFileMentionSuggestions(scopedIndex, query, maxResults);
  const files = matches.map((file) => formatAccessiblePath(path.resolve(searchRoot, file.path), state));

  return okResult(
    [
      `File search for ${JSON.stringify(query)} under ${formatPath(scopePath, state.root)}:`,
      files.join('\n') || '(no matches)',
      `Searched ${scopedIndex.length} indexed file${scopedIndex.length === 1 ? '' : 's'} in scope.`,
    ].join('\n'),
    `found ${files.length} files`,
  );
}

export async function searchText(
  args: ToolArguments,
  state: PcLocalFileState,
  signal?: AbortSignal,
) {
  const query = String(args?.query ?? '');
  if (!query) return errorResult('Search query cannot be empty.');

  const maxResults = boundedInteger(args?.max_results, DEFAULT_SEARCH_RESULTS, 1, MAX_SEARCH_RESULTS);
  const contextLines = boundedInteger(args?.context_lines, 0, 0, MAX_SEARCH_CONTEXT_LINES);
  const symbol = args?.include_enclosing_symbol === true;
  const regex = args?.regex !== false;
  const scopePath = args?.path ? resolveReadablePath(args.path, state) : state.root;
  if (deniedSandboxRuleForPath(scopePath, state)) {
    return errorResult(`Search path is denied by sandbox filesystem policy: ${formatPath(scopePath, state.root)}`);
  }
  if (!state.workspaceSearchEngine) return errorResult('Workspace search engine is unavailable.');
  const appliesSandboxDenyRules = normalizePermissionProfile(state.permissionProfile) !== 'danger-full-access';
  const searchRoot = pathWithinRoot(scopePath, state.root) ? state.root
    : (await stat(scopePath)).isDirectory() ? scopePath : path.dirname(scopePath);
  const response = await state.workspaceSearchEngine.search({
    root: searchRoot,
    scopePath,
    query,
    regex,
    caseSensitive: Boolean(args?.case_sensitive),
    contextLines: symbol ? 24 : contextLines,
    maxResults,
    includeIgnored: Boolean(args?.include_ignored),
    excludeRoots: appliesSandboxDenyRules ? state.sandboxWorkspaceWrite?.deniedRoots : [],
    excludeGlobs: appliesSandboxDenyRules ? state.sandboxWorkspaceWrite?.deniedGlobPatterns : [],
    signal,
  });
  const includeIgnored = Boolean(args?.include_ignored);
  // Only emit context rows once. A row that also matches keeps its own column and match marker.
  const rendered = new Set(response.matches.map(match => `${match.path}:${match.lineNumber}`));
  const matches = response.matches.map(match => {
    const file = formatAccessiblePath(path.resolve(searchRoot, match.path), state);
    const enclosingSymbol = symbol ? nearbyDeclaration(match) : undefined;
    return {
      path: file, line: match.lineNumber, column: match.column, ...searchSnippet(match.line, match.column),
      ...(enclosingSymbol ? { enclosingSymbol } : {}),
    };
  });
  const matcherLabel = `${regex ? 'regex ' : ''}${JSON.stringify(query)}`;
  const ignoredNote = includeIgnored ? ' (including ignored paths)' : '';
  const details = response.scannedFiles === undefined
    ? `Engine: ${response.engine}.`
    : `Scanned ${response.scannedFiles} file${response.scannedFiles === 1 ? '' : 's'} using ${response.engine}.`;
  return okResult(
    truncateText([
      `Text search for ${matcherLabel}${ignoredNote} under ${formatPath(scopePath, state.root)}: ${response.matches.length} match${response.matches.length === 1 ? '' : 'es'}`,
      response.matches.map((match, index) => formatSearchMatch(match, matches[index]!, contextLines, rendered)).join('\n') || '(no matches)',
      response.truncated ? `Showing first ${maxResults} matches.` : '',
      details,
    ].filter(Boolean).join('\n'), MAX_TEXT_BYTES),
    `found ${response.matches.length} text matches`,
    { programData: { matches, truncated: response.truncated, engine: response.engine } },
  );
}

export async function readLocalFile(args: ToolArguments, state: PcLocalFileState) {
  const filePath = resolveReadablePath(args?.file_path, state);
  return withWorkspaceFiles([filePath], () => readLockedFile(filePath, args, state), state.signal);
}

async function readLockedFile(filePath: string, args: ToolArguments, state: PcLocalFileState) {
  const opened = await openValidatedReadableFile(filePath, state).catch((error: unknown) => {
    if (isNodeErrorCode(error, 'ENOENT')) rememberMissingRead(state, filePath);
    throw error;
  });
  try {
    const info = opened.info;
    if (!info.isFile()) return errorResult(`Path is not a file: ${formatAccessiblePath(filePath, state)}`);

    const range = normalizeReadRange(args);
    let prefix = `File: ${formatAccessiblePath(filePath, state).replaceAll('\n', '\\n')}`;
    let body = '';
    let programData;
    if (range) {
      const streamed = await streamFileRange(opened.handle, range);
      body = streamed.body;
      programData = { text: streamed.raw, startLine: streamed.startLine, endLine: streamed.endLine, truncated: streamed.truncated };
      if (streamed.reachedEof && streamed.startLine > streamed.totalLines) {
        prefix += ` (EOF: ${streamed.totalLines} lines)`;
      } else {
        const suffix = streamed.reachedEof ? ` of ${streamed.totalLines}` : '; file continues';
        prefix += ` (lines ${streamed.startLine}-${streamed.endLine}${suffix})`;
      }
    } else {
      body = await streamFilePrefix(opened.handle, MAX_TEXT_BYTES);
    }

    const text = truncateText(body, MAX_TEXT_BYTES);
    // read_file uses the default runtime output budget; a locally complete read
    // can still be clipped before sampling, so it cannot authorize an overwrite.
    const complete = !range && body.length <= MAX_TEXT_BYTES
      && estimateUtf8Tokens(`${prefix}\n${text}`) <= TOOL_OUTPUT_BUDGET_DEFAULT_TOKENS;
    if (!complete && !range) prefix += ' (too large for write_file overwrite, use edit or apply_patch)';
    const content = `${prefix}\n${text}`;
    const key = workspaceFileKey(filePath);
    const prior = observationKey(state, key, true);
    if (prior !== key) state.reads.delete(prior);
    rememberRead(state, key, info, complete ? body : undefined);
    return okResult(content, `read ${formatAccessiblePath(filePath, state)}`, { programData: programData ?? { text } });
  } finally {
    await opened.handle.close().catch(() => undefined);
  }
}

async function streamFilePrefix(handle: FileHandle, maxChars: number): Promise<string> {
  let body = '';
  const stream = handle.createReadStream({ encoding: 'utf8', autoClose: false });
  for await (const chunk of stream) {
    const remaining = Math.max(0, maxChars + 1 - body.length);
    if (remaining) body += String(chunk).slice(0, remaining);
    if (body.length > maxChars) break;
  }
  return body;
}

async function streamFileRange(handle: FileHandle, range: FileReadRange) {
  const startLine = Math.max(1, range.offset || 1);
  const requestedEnd = range.limit === null ? Number.POSITIVE_INFINITY : startLine + Math.max(0, range.limit) - 1;
  let raw = '';
  let lineNumber = 1;
  let totalLines = 1;
  // Empty source lines and stream boundaries must not duplicate the line prefix.
  let linePrefixWritten = false;
  let output = '';
  let outputTruncated = false;
  let reachedEof = true;

  const appendSelected = (value: string): void => {
    if (lineNumber < startLine || lineNumber > requestedEnd || outputTruncated) return;
    const prefix = linePrefixWritten ? '' : `${lineNumber}: `;
    const addition = `${prefix}${value}`;
    const remaining = MAX_TEXT_BYTES - output.length;
    if (remaining <= 0) {
      outputTruncated = true;
      return;
    }
    output += addition.slice(0, remaining);
    linePrefixWritten = true;
    if (addition.length > remaining) outputTruncated = true;
  };

  const finishLine = (): void => {
    if (lineNumber >= startLine && lineNumber <= requestedEnd && !outputTruncated) {
      if (output.length < MAX_TEXT_BYTES) output += '\n';
      else outputTruncated = true;
    }
    linePrefixWritten = false;
    lineNumber += 1;
    totalLines = lineNumber;
  };

  const stream = handle.createReadStream({ encoding: 'utf8', autoClose: false });
  outer: for await (const chunkValue of stream) {
    const pieces = String(chunkValue).split('\n');
    for (let index = 0; index < pieces.length; index += 1) {
      const piece = pieces[index];
      const completesLine = index < pieces.length - 1;
      const content = completesLine && piece.endsWith('\r') ? piece.slice(0, -1) : piece;
      if (lineNumber >= startLine && lineNumber <= requestedEnd) {
        // Preserve CRLF and the selected line terminator even across stream chunks.
        raw += (piece + (completesLine ? '\n' : '')).slice(0, MAX_TEXT_BYTES + 1 - raw.length);
      }
      appendSelected(content);
      if (completesLine) finishLine();
      if ((Number.isFinite(requestedEnd) && lineNumber > requestedEnd) || outputTruncated) {
        reachedEof = false;
        break outer;
      }
    }
  }

  // The display limit may be hit just after a newline. Report only rows actually returned.
  let end = Math.min(raw.length, MAX_TEXT_BYTES);
  if (end < raw.length && /[\uD800-\uDBFF]/u.test(raw[end - 1]!)) end -= 1;
  raw = raw.slice(0, end);
  const lines = raw.split('\n').length - Number(raw.endsWith('\n'));
  const endLine = outputTruncated ? startLine + lines - 1 : Math.max(startLine - 1, Math.min(totalLines, requestedEnd));
  const marker = outputTruncated ? '\n[output truncated]' : '';
  return {
    raw,
    truncated: outputTruncated,
    body: `${output.replace(/\n$/u, '')}${marker}`,
    startLine,
    endLine,
    reachedEof,
    totalLines,
  };
}

function filterFilesByScope(
  index: FileMentionEntry[],
  scopePath: string,
  root: string,
): FileMentionEntry[] {
  const scope = workspaceRelativePath(scopePath, root);
  if (scope === '.') return index;
  const prefix = `${scope}/`;
  return index.filter((file) => file.path === scope || file.path.startsWith(prefix));
}

export function normalizeReadRange(args: ToolArguments = {}): FileReadRange | null {
  const offset = integerOrNull(args.offset);
  const limit = integerOrNull(args.limit);
  if (offset !== null || limit !== null) {
    return { offset: offset || 1, limit };
  }
  const startLine = integerOrNull(args.start_line);
  const endLine = integerOrNull(args.end_line);
  if (startLine === null && endLine === null) return null;
  const start = startLine || 1;
  const normalizedEnd = endLine === null ? null : Math.max(start, endLine);
  return {
    offset: start,
    limit: normalizedEnd === null ? null : normalizedEnd - start + 1,
  };
}

// This is a bounded hint from the same authorized search, not an index or an extra file read.
function nearbyDeclaration(match: WorkspaceTextSearchMatch) {
  let indent = match.line.search(/\S/u);
  for (let index = match.before.length - 1; index >= 0; index -= 1) {
    const line = match.before[index]!;
    const depth = line.search(/\S/u);
    if (depth < 0 || depth >= indent) continue;
    const declaration = line.trim();
    // A multiline signature often ends at the same indent as its opening declaration.
    if (/^\)\s*(?::.*)?(?:\{|:|=>)$/u.test(declaration)) continue;
    indent = depth;
    if (/^(?:(?:export|default|public|private|protected|static|async|abstract)\s+)*(?:(?:class|interface|function|def|fn|func|struct|enum|trait)\s+|(?:const|let)\s+\w+\s*=.*=>)/u.test(declaration)) {
      return { line: match.beforeStart + index, text: declaration.slice(0, 240) };
    }
  }
}

// Both engines report one-based UTF-16 columns. Keep the real column separate from the excerpt.
function searchSnippet(line: string, column = 1) {
  const width = 320;
  let start = Math.max(0, Math.min(column - 1 - width / 2, line.length - width));
  let end = Math.min(line.length, start + width);
  if (start && /[\uDC00-\uDFFF]/u.test(line[start]!)) start--;
  if (end < line.length && /[\uD800-\uDBFF]/u.test(line[end - 1]!)) end--;
  return { snippet: line.slice(start, end), snippetStartColumn: start + 1 };
}

function excerpt(line: string, part = searchSnippet(line)) {
  const { snippet, snippetStartColumn: start } = part;
  return (start > 1 ? '…' : '') + snippet + (start - 1 + snippet.length < line.length ? '…' : '');
}

function formatSearchMatch(
  match: WorkspaceTextSearchMatch,
  hit: ReturnType<typeof searchSnippet> & { path: string; enclosingSymbol?: ReturnType<typeof nearbyDeclaration> },
  contextLines: number,
  rendered: Set<string>,
): string {
  const lines: string[] = [];
  const { path: file, enclosingSymbol: declaration } = hit;
  const addContext = (row: number, text: string) => {
    const id = `${match.path}:${row}`;
    if (rendered.has(id)) return;
    rendered.add(id);
    lines.push(text);
  };
  if (declaration && match.lineNumber - declaration.line > contextLines) {
    addContext(declaration.line, `~ ${file}:${declaration.line}: ${declaration.text}`);
  }
  const skip = Math.max(0, match.before.length - contextLines);
  match.before.slice(skip).forEach((line, index) => {
    const row = match.beforeStart + skip + index;
    addContext(row, `${file}-${row}-${excerpt(line)}`);
  });
  lines.push(`${file}:${match.lineNumber}:${match.column}: ${excerpt(match.line, hit)}`);
  for (const [index, line] of match.after.slice(0, contextLines).entries()) {
    const row = match.lineNumber + index + 1;
    // The next match will print itself and the rest of its own trailing context.
    if (rendered.has(`${match.path}:${row}`)) break;
    addContext(row, `${file}-${row}-${excerpt(line)}`);
  }
  return lines.join('\n');
}
