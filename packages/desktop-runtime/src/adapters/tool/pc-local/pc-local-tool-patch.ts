/** Parsing and application of Codex app-server-style text patches. */

type ApplyPatchOperationBase = {
  path: string;
  moveTo?: string;
};

export type ApplyPatchOperation =
  | (ApplyPatchOperationBase & { type: 'add'; content: string })
  | (ApplyPatchOperationBase & { type: 'delete' })
  | (ApplyPatchOperationBase & { type: 'update'; moveTo: string; chunks: ApplyPatchUpdateChunk[] });

export type ApplyPatchUpdateChunk = {
  /** Optional `@@` anchor, usually a class, function, or method declaration. */
  changeContext: string | null;
  /** Contiguous source lines to locate after changeContext. */
  oldLines: string[];
  /** Replacement lines for oldLines. */
  newLines: string[];
  /** Context-line offsets shared by oldLines and newLines. */
  contextLineIndices: Array<[oldIndex: number, newIndex: number]>;
  /** Whether the old lines should preferentially match the end of the file. */
  isEndOfFile: boolean;
};

export type ParseApplyPatchResult =
  | { ok: true; operations: ApplyPatchOperation[]; environmentId: string }
  | { ok: false; error: string };

export type ApplyPatchHunksResult =
  | { ok: true; content: string }
  | { ok: false; error: string };

type LineReplacement = {
  start: number;
  oldLength: number;
  newLines: string[];
};

export function parseApplyPatch(patch: unknown): ParseApplyPatchResult {
  const text = normalizeApplyPatchText(patch);
  const lines = text.split('\n');
  if (lines[0] !== '*** Begin Patch') {
    return patchParseError(0, '补丁必须以 *** Begin Patch 开头。');
  }
  const endIndex = lines.findIndex((line, index) => index > 0 && line === '*** End Patch');
  if (endIndex < 0) return patchParseError(lines.length - 1, '补丁缺少 *** End Patch。');
  const trailingIndex = lines.findIndex((line, index) => index > endIndex && line.trim());
  if (trailingIndex >= 0) {
    return patchParseError(trailingIndex, '补丁在 *** End Patch 后包含额外内容。');
  }

  const operations: ApplyPatchOperation[] = [];
  let index = 1;
  let environmentId = '';
  while (index < endIndex) {
    const line = lines[index];
    if (!line) {
      index += 1;
      continue;
    }
    if (line.startsWith('*** Environment ID: ')) {
      if (operations.length) return patchParseError(index, 'apply_patch environment_id must appear before file hunks.');
      if (environmentId) return patchParseError(index, 'apply_patch environment_id cannot be specified more than once.');
      environmentId = line.slice('*** Environment ID: '.length).trim();
      if (!environmentId) return patchParseError(index, 'apply_patch environment_id cannot be empty.');
      index += 1;
      continue;
    }
    if (line.startsWith('*** Add File: ')) {
      const filePath = patchFilePath(line, '*** Add File: ');
      if (!filePath) return patchParseError(index, 'apply_patch Add File 路径不能为空。');
      const contentLines: string[] = [];
      index += 1;
      while (index < endIndex && !isApplyPatchFileHeader(lines[index])) {
        const contentLine = parseApplyPatchAddedLine(lines[index]);
        if (contentLine === null) {
          return patchParseError(index, `新增文件 ${filePath} 中包含未识别的补丁标记；如果它是正文，请在行首添加 +。`);
        }
        contentLines.push(contentLine);
        index += 1;
      }
      operations.push({
        type: 'add',
        path: filePath,
        content: contentLines.length ? `${contentLines.join('\n')}\n` : '',
      });
      continue;
    }
    if (line.startsWith('*** Delete File: ')) {
      const filePath = patchFilePath(line, '*** Delete File: ');
      if (!filePath) return patchParseError(index, 'apply_patch Delete File 路径不能为空。');
      operations.push({ type: 'delete', path: filePath });
      index += 1;
      continue;
    }
    if (line.startsWith('*** Update File: ')) {
      const filePath = patchFilePath(line, '*** Update File: ');
      if (!filePath) return patchParseError(index, 'apply_patch Update File 路径不能为空。');
      const chunks: ApplyPatchUpdateChunk[] = [];
      let moveTo = '';
      let chunkStartIndex = index;
      index += 1;
      if (lines[index]?.startsWith('*** Move to: ')) {
        moveTo = patchFilePath(lines[index], '*** Move to: ');
        if (!moveTo) return patchParseError(index, `更新文件 ${filePath} 的 Move to 路径不能为空。`);
        index += 1;
      }

      while (index < endIndex && !isApplyPatchFileHeader(lines[index])) {
        const hunkLine = lines[index];
        if (hunkLine === '@@' || hunkLine.startsWith('@@ ')) {
          const previous = chunks[chunks.length - 1];
          if (previous && !chunkHasLines(previous)) {
            return patchParseError(chunkStartIndex, `更新文件 ${filePath} 的 hunk 不能为空；至少包含一行上下文、新增或删除内容。`);
          }
          const changeContext = hunkLine.slice(3);
          chunks.push(createUpdateChunk(changeContext.trim() ? changeContext : null));
          chunkStartIndex = index;
          index += 1;
          continue;
        }
        if (hunkLine === '*** End of File') {
          const chunk = chunks[chunks.length - 1];
          if (!chunk || !chunkHasLines(chunk)) {
            return patchParseError(index, `更新文件 ${filePath} 的 End of File 前缺少正文行。`);
          }
          chunk.isEndOfFile = true;
          index += 1;
          continue;
        }

        // Codex permits bare blank separators between hunks and file sections.
        // A later context or change line keeps the blank inside the current hunk.
        if (hunkLine === '' && !hasFollowingHunkBodyLine(lines, index, endIndex)) {
          index += 1;
          continue;
        }

        let chunk = chunks[chunks.length - 1];
        if (!chunk || chunk.isEndOfFile) {
          if (chunk?.isEndOfFile && hunkLine === '') {
            index += 1;
            continue;
          }
          if (chunk?.isEndOfFile) {
            return patchParseError(index, `更新文件 ${filePath} 的 End of File 后必须开始新的 @@ hunk。`);
          }
          chunk = createUpdateChunk(null);
          chunks.push(chunk);
          chunkStartIndex = index;
        }

        if (hunkLine === '') {
          pushContextLine(chunk, '');
        } else if (hunkLine.startsWith(' ')) {
          pushContextLine(chunk, hunkLine.slice(1));
        } else if (hunkLine.startsWith('+')) {
          chunk.newLines.push(hunkLine.slice(1));
        } else if (hunkLine.startsWith('-')) {
          chunk.oldLines.push(hunkLine.slice(1));
        } else {
          return patchParseError(index, `更新文件 ${filePath} 的正文行必须以空格、+ 或 - 开头。`);
        }
        index += 1;
      }

      if ((!chunks.length && !moveTo) || chunks.some((chunk) => !chunkHasLines(chunk))) {
        return patchParseError(chunkStartIndex, `更新文件 ${filePath} 的 hunk 不能为空；至少包含一行上下文、新增或删除内容。`);
      }
      operations.push({ type: 'update', path: filePath, moveTo, chunks });
      continue;
    }
    return patchParseError(index, `无法识别的 apply_patch 行：${line}`);
  }
  return { ok: true, operations, environmentId };
}

/** Add File has no removal/context ambiguity; recover omitted + prefixes verbatim. */
export function parseApplyPatchAddedLine(line: string): string | null {
  if (line.startsWith('+')) return line.slice(1);
  // Never turn a malformed file/hunk boundary into file content. Literal markers
  // must still be escaped with +, and Update File keeps its strict prefix rules.
  if (line.trimStart().startsWith('***') || line.trimStart().startsWith('@@')) return null;
  return line;
}

/** Line numbers refer to normalized patch text, excluding any heredoc wrapper. */
function patchParseError(lineIndex: number, message: string): ParseApplyPatchResult {
  return { ok: false, error: `apply_patch 补丁第 ${lineIndex + 1} 行：${message}` };
}

function createUpdateChunk(changeContext: string | null): ApplyPatchUpdateChunk {
  return {
    changeContext,
    oldLines: [],
    newLines: [],
    contextLineIndices: [],
    isEndOfFile: false,
  };
}

function pushContextLine(chunk: ApplyPatchUpdateChunk, line: string): void {
  chunk.contextLineIndices.push([chunk.oldLines.length, chunk.newLines.length]);
  chunk.oldLines.push(line);
  chunk.newLines.push(line);
}

function chunkHasLines(chunk: ApplyPatchUpdateChunk): boolean {
  // Context-only chunks still locate source lines and advance the matching cursor.
  return chunk.oldLines.length > 0 || chunk.newLines.length > 0;
}

function hasFollowingHunkBodyLine(lines: readonly string[], currentIndex: number, endIndex: number): boolean {
  for (let index = currentIndex + 1; index < endIndex; index += 1) {
    const line = lines[index];
    if (line === '@@' || line.startsWith('@@ ') || line === '*** End of File' || isApplyPatchFileHeader(line)) {
      return false;
    }
    if (line.startsWith(' ') || line.startsWith('+') || line.startsWith('-')) return true;
  }
  return false;
}

function patchFilePath(line: string, marker: string): string {
  return line.slice(marker.length).trim();
}

function normalizeApplyPatchText(patch: unknown): string {
  const text = String(patch || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  const lines = text.split('\n');
  if (lines[0] === '*** Begin Patch') return text;
  const first = lines[0];
  const last = lines[lines.length - 1];
  if (
    lines.length >= 4
    && (first === '<<EOF' || first === "<<'EOF'" || first === '<<"EOF"')
    && String(last || '').endsWith('EOF')
  ) {
    return lines.slice(1, -1).join('\n').trim();
  }
  return text;
}

function isApplyPatchFileHeader(line: unknown): boolean {
  return String(line || '').startsWith('*** Add File: ')
    || String(line || '').startsWith('*** Update File: ')
    || String(line || '').startsWith('*** Delete File: ');
}

export function applyPatchHunks(
  content: unknown,
  chunks: ReadonlyArray<ApplyPatchUpdateChunk>,
  label: string,
  strict = false,
): ApplyPatchHunksResult {
  const original = String(content || '');
  if (!chunks.length) return { ok: true, content: original };
  const useCrLf = /\r\n/.test(original);
  const normalized = original.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const hasFinalNewline = normalized.endsWith('\n');
  const lines = normalized ? normalized.split('\n') : [];
  if (hasFinalNewline) lines.pop();

  const replacements: LineReplacement[] = [];
  let cursor = 0;
  for (const [chunkIndex, chunk] of chunks.entries()) {
    if (chunk.changeContext !== null) {
      const contextIndex = seekSequence(lines, [chunk.changeContext], cursor, false, strict);
      if (contextIndex === null) {
        return { ok: false, error: patchMatchFailure(lines, [chunk.changeContext], cursor, false, label, chunkIndex) };
      }
      cursor = contextIndex + 1;
    }

    if (!chunk.oldLines.length) {
      // Codex treats addition-only update chunks as appends, including chunks with an @@ anchor.
      const insertionIndex = lines.length;
      replacements.push({ start: insertionIndex, oldLength: 0, newLines: [...chunk.newLines] });
      continue;
    }

    const start = seekSequence(lines, chunk.oldLines, cursor, chunk.isEndOfFile, strict);
    if (start === null) {
      return {
        ok: false,
        error: patchMatchFailure(lines, chunk.oldLines, cursor, chunk.isEndOfFile, label, chunkIndex),
      };
    }
    pushContextPreservingReplacements(replacements, chunk, start);
    cursor = start + chunk.oldLines.length;
  }

  const nextLines = [...lines];
  replacements.sort((left, right) => left.start - right.start);
  for (let index = replacements.length - 1; index >= 0; index -= 1) {
    const replacement = replacements[index];
    nextLines.splice(replacement.start, replacement.oldLength, ...replacement.newLines);
  }
  let nextContent = nextLines.join('\n');
  // Codex update patches normalize every non-empty result to a terminated text file.
  if (nextLines.length) nextContent += '\n';
  if (useCrLf) nextContent = nextContent.replace(/\n/g, '\r\n');
  return { ok: true, content: nextContent };
}

/** Diagnose misplaced hunks without silently reordering or weakening their anchors. */
function patchMatchFailure(
  lines: readonly string[], pattern: readonly string[], cursor: number,
  endOfFile: boolean, label: string, chunkIndex: number,
): string {
  const prefix = `补丁无法应用到 ${label} 的第 ${chunkIndex + 1} 个区块`;
  const earlier = seekSequence(lines, pattern, 0, endOfFile);
  if (earlier !== null && earlier < cursor) {
    return `${prefix}：旧内容存在于原文件第 ${earlier + 1} 行，但当前查找已推进到第 ${cursor + 1} 行。区块顺序颠倒或范围重叠；请按原文件从上到下排列并合并重叠区块后重试，不要因此整文件重写。`;
  }
  if (endOfFile && seekSequence(lines, pattern, cursor, false) !== null) {
    return `${prefix}：旧内容存在，但不在文件末尾，不满足 *** End of File。请读取实际结尾并核对插入位置。`;
  }
  return `${prefix}：从原文件第 ${cursor + 1} 行起未找到匹配的旧内容。请重新读取目标区域及函数或章节边界，保留准确上下文后重试。\n${pattern.join('\n')}`;
}

/** Preserve matched context verbatim while replacing only added/removed segments. */
function pushContextPreservingReplacements(
  replacements: LineReplacement[],
  chunk: ApplyPatchUpdateChunk,
  start: number,
): void {
  let oldStart = 0;
  let newStart = 0;
  for (const [oldContext, newContext] of chunk.contextLineIndices) {
    if (oldContext >= chunk.oldLines.length || newContext >= chunk.newLines.length) break;
    if (oldStart !== oldContext || newStart !== newContext) {
      replacements.push({
        start: start + oldStart,
        oldLength: oldContext - oldStart,
        newLines: chunk.newLines.slice(newStart, newContext),
      });
    }
    oldStart = oldContext + 1;
    newStart = newContext + 1;
  }
  if (oldStart !== chunk.oldLines.length || newStart !== chunk.newLines.length) {
    replacements.push({
      start: start + oldStart,
      oldLength: chunk.oldLines.length - oldStart,
      newLines: chunk.newLines.slice(newStart),
    });
  }
}

/** Match Codex apply_patch context from strict to progressively more tolerant forms. */
function seekSequence(
  lines: readonly string[],
  pattern: readonly string[],
  start: number,
  endOfFile: boolean,
  strict = false,
): number | null {
  if (!pattern.length) return Math.min(start, lines.length);
  if (pattern.length > lines.length) return null;
  const lastStart = lines.length - pattern.length;
  const searchStart = Math.max(0, start);
  if (searchStart > lastStart) return null;
  const ranges: Array<[from: number, to: number]> = endOfFile
    ? [[lastStart, lastStart]]
    : [[searchStart, lastStart]];

  if (strict) {
    let match: number | null = null;
    for (const [from, to] of ranges) {
      for (let index = from; index <= to; index += 1) {
        if (!pattern.every((expected, offset) => lines[index + offset] === expected)) continue;
        if (match !== null) return null;
        match = index;
      }
    }
    return match;
  }
  const matchers: Array<(value: string) => string> = [
    (value) => value,
    (value) => value.trimEnd(),
    (value) => value.trim(),
    normalizePatchMatchText,
  ];
  for (const normalize of matchers) {
    for (const [from, to] of ranges) {
      for (let index = from; index <= to; index += 1) {
        if (pattern.every((expected, offset) => normalize(lines[index + offset]) === normalize(expected))) {
          return index;
        }
      }
    }
  }
  return null;
}

function normalizePatchMatchText(value: string): string {
  return value.trim()
    .replace(/[‐‑‒–—―−]/gu, '-')
    .replace(/[‘’‚‛]/gu, "'")
    .replace(/[“”„‟]/gu, '"')
    .replace(/[\u00A0\u2002-\u200A\u202F\u205F\u3000]/gu, ' ');
}
