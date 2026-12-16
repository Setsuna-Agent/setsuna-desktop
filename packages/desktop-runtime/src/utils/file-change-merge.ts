import { diffLineOperations } from './line-diff.js';

type Hunk = { before: string; after: string; previous?: string; next?: string };

/** Raw lines retain BOM, whitespace, mixed endings and missing final newline. */
function rawLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/gu) ?? [];
}

function changedHunks(before: string, after: string): Hunk[] {
  const hunks: Hunk[] = [];
  let current: Hunk | undefined;
  let previous: string | undefined;
  for (const line of diffLineOperations(rawLines(before), rawLines(after))) {
    if (line.type === 'context') {
      if (current) current.next = line.content;
      previous = line.content;
      current = undefined;
      continue;
    }
    if (!current) {
      current = { before: '', after: '', previous };
      hunks.push(current);
    }
    if (line.type === 'add') current.after += line.content;
    if (line.type === 'del') current.before += line.content;
  }
  return hunks;
}

function uniqueLineOffset(text: string, block: string): number {
  if (!block) return -1;
  const pattern = '\n' + block;
  const start = text.indexOf(pattern);
  if (start < 0 || text.indexOf(pattern, start + 1) !== -1) return -1;
  if (!block.endsWith('\n') && start + block.length + 1 !== text.length) return -1;
  return start;
}

/** Relocate only unique raw blocks in order, with a surviving neighbor or file boundary. */
export function mergeFileChange(before: string, after: string, current: string): string | null {
  // Bound both the diff and repeated searches on large generated files.
  if (before.length + after.length > 2 * 1024 * 1024) return null;
  const hunks = changedHunks(before, after);
  if (!hunks.length || hunks.length > 128) return null;
  const original = '\n' + before;
  const latest = '\n' + current;
  const parts: string[] = [];
  let cursor = 0;
  for (const hunk of hunks) {
    const { previous, next } = hunk;
    // A pure insertion needs an actual adjacent line, never a guessed offset.
    const block = hunk.before || previous || next;
    if (!block || uniqueLineOffset(original, block) < 0) return null;
    const match = uniqueLineOffset(latest, block);
    if (match < 0) return null;
    const start = match + (!hunk.before && previous ? previous.length : 0);
    const end = start + hunk.before.length;
    if (start < cursor) return null;
    // A repeated brace or blank line cannot identify a function. A file edge
    // cannot override a surviving neighbor that now points somewhere else.
    const left = previous
      ? uniqueLineOffset(original, previous) >= 0 && start >= previous.length && uniqueLineOffset(latest, previous) === start - previous.length
      : start === 0 && (!next || !latest.includes('\n' + next));
    const right = next
      ? uniqueLineOffset(original, next) >= 0 && uniqueLineOffset(latest, next) === end
      : end === current.length && (!previous || !latest.includes('\n' + previous));
    if (hunk.before) {
      if (!left && !right) return null;
    } else {
      // Insertions require both sides of the gap, including BOF/EOF. A
      // duplicate redo would otherwise append again at the surviving anchor.
      if (!(previous ? left : start === 0) || !(next ? right : end === current.length)) return null;
    }
    parts.push(current.slice(cursor, start), hunk.after);
    cursor = end;
  }
  parts.push(current.slice(cursor));
  return parts.join('');
}
