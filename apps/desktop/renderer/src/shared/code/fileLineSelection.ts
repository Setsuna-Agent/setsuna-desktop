import type { Range as EditorRange } from '@pierre/diffs/edit';
import { captureSelectionRanges } from '../lib/textContextMenu.js';

/** One-based, inclusive source lines. A single line needs no end marker. */
export type SourceLineRange = { line: number; endLine?: number };

function lineRange(first: number, last: number): SourceLineRange {
  return last > first ? { line: first, endLine: last } : { line: first };
}

export function editorSelectedLines(selection: EditorRange | undefined): SourceLineRange | undefined {
  if (!selection) return;
  const { start, end } = selection;
  if (start.line === end.line && start.character === end.character) return;
  // Editor ranges end exclusively, so column zero belongs to the preceding line's newline.
  return lineRange(start.line + 1, end.character === 0 ? end.line : end.line + 1);
}

export function readonlySelectedLines(event: MouseEvent): SourceLineRange | undefined {
  const code = event.composedPath().find((node): node is HTMLElement => node instanceof HTMLElement && node.hasAttribute('data-code'));
  const content = code?.querySelector<HTMLElement>('[data-content]');
  if (!content) return;
  const range = captureSelectionRanges(content).find((item) => !item.collapsed
    && content.contains(item.startContainer) && content.contains(item.endContainer));
  if (!range) return;
  // Use Pierre's logical rows. Wrapped lines and repeated text have no effect on their numbers.
  const rows = Array.from(content.querySelectorAll<HTMLElement>(':scope > [data-line]')).filter((row) => range.intersectsNode(row));
  const first = rows[0];
  const last = rows.at(-1);
  if (!first || !last) return;
  let endLine = Number(last.dataset.line);
  if (last !== first && last.contains(range.endContainer)) {
    const prefix = range.cloneRange();
    prefix.setStart(last, 0);
    if (!prefix.toString()) endLine -= 1;
  }
  return lineRange(Number(first.dataset.line), endLine);
}
