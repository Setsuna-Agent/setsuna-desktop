import type { WorkspaceEntry } from '@setsuna-desktop/contracts';
import type { SourceLineRange } from '../../../shared/code/fileLineSelection.js';

export type WorkspaceLinePosition = SourceLineRange & { side?: 'L' | 'R' };

export function workspaceLineLabel({ line, endLine, side }: WorkspaceLinePosition): string {
  const start = `${side ?? ''}${line}`;
  return endLine && endLine > line ? `${start}-${endLine}` : start;
}

export function isWorkspaceLinePosition(value: unknown): value is WorkspaceLinePosition {
  if (!value || typeof value !== 'object' || !('line' in value)
    || typeof value.line !== 'number' || !Number.isSafeInteger(value.line) || value.line < 1) return false;
  return (!('side' in value) || value.side === 'L' || value.side === 'R')
    && (!('endLine' in value) || (typeof value.endLine === 'number' && Number.isSafeInteger(value.endLine) && value.endLine >= value.line));
}

/** The anchor stays outside the quoted path so a literal # in a filename round-trips. */
export function workspaceLineMention(path: string, position: WorkspaceLinePosition): string {
  return `@${JSON.stringify(path)}#${workspaceLineLabel(position)}`;
}

export type WorkspaceMentionTextPart =
  | { start: number; type: 'text'; value: string }
  | {
    entryType: WorkspaceEntry['type'];
    path: string;
    position?: WorkspaceLinePosition;
    serializedText: string;
    start: number;
    type: 'mention';
  };

const serializedWorkspaceMentionPattern = /(^|\s)@("(?:\\.|[^"\\])*"|[^@\s][^\s]*)(?:#([LR]?)([1-9]\d*)(?:-([1-9]\d*))?\b)?/gu;

export function parseWorkspaceMentionText(content: string): WorkspaceMentionTextPart[] {
  const parts: WorkspaceMentionTextPart[] = [];
  let contentOffset = 0;

  for (const match of content.matchAll(serializedWorkspaceMentionPattern)) {
    const matchStart = match.index ?? 0;
    const boundary = match[1] ?? '';
    const value = match[2] ?? '';
    let path = value;
    if (value.startsWith('"')) {
      try { path = JSON.parse(value) as string; } catch { continue; }
    }
    const mentionStart = matchStart + boundary.length;
    const mentionEnd = matchStart + match[0].length;
    const side = match[3];
    const position = match[4] && {
      line: Number(match[4]), ...(side ? { side } : {}), ...(match[5] ? { endLine: Number(match[5]) } : {}),
    };

    if (mentionStart > contentOffset) {
      parts.push({ start: contentOffset, type: 'text', value: content.slice(contentOffset, mentionStart) });
    }
    parts.push({
      entryType: path.endsWith('/') ? 'directory' : 'file',
      path,
      ...(isWorkspaceLinePosition(position) ? { position } : {}),
      serializedText: content.slice(mentionStart, mentionEnd),
      start: mentionStart,
      type: 'mention',
    });
    contentOffset = mentionEnd;
  }

  if (contentOffset < content.length) {
    parts.push({ start: contentOffset, type: 'text', value: content.slice(contentOffset) });
  }
  return parts;
}
