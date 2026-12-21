import { Lexer } from 'marked';

export const answerFormat = 'setsuna-ui@1';
export const hasAnswerFence = (source: string) => /^ {0,3}(?:`{3,}|~{3,})[ \t]*setsuna-ui(?:\s|$)/im.test(source);
export const blockKeyPattern = /^[a-z][a-z0-9-]{0,47}$/;
export const byteLength = (value: string) => new TextEncoder().encode(value).byteLength;
export const canUseKey = (key: string) => /^[\w-]{1,64}$/.test(key) &&
  !['__proto__', 'prototype', 'constructor'].includes(key);

export interface AnswerFence {
  id?: string;
  offset: number;
  start: number;
  end: number;
  content: string;
  closed: boolean;
}

export function locateAnswerFences(source: string, programs: boolean): AnswerFence[] {
  return scanAnswerFences(source, programs).filter((f): f is AnswerFence => !('rejected' in f));
}

// Preserve positions of rejected UI blocks for presentation. They carry neither
// executable source nor an ID that could authorize saved state or host actions.
type RejectedFence = Pick<AnswerFence, 'start' | 'end' | 'offset'> & { rejected: true };
export function scanAnswerFences(source: string, programs: boolean): (AnswerFence | RejectedFence)[] {
  const blocks: (AnswerFence | RejectedFence)[] = [];
  const seen = new Set<string>();
  const duplicate = new Set<string>();
  let cursor = 0;
  source = source.replace(/\r\n?/g, '\n');
  for (const token of Lexer.lex(source, { gfm: true })) {
    const start = source.indexOf(token.raw, cursor);
    if (start < 0) break;
    cursor = start + token.raw.length;
    if (token.type !== 'code') continue;
    const opening = /^( {0,3})(`{3,}|~{3,})[ \t]*([^\n]*)(?:\n|$)/.exec(token.raw);
    if (!opening) continue;
    const [header, indent, delimiter, info] = opening;
    const position = { start, end: cursor, offset: start + indent.length };
    let id: string | undefined;
    if (!/^openui(?:-lang)?$/i.test(info.trim())) {
      if (!programs || !/^setsuna-ui(?:\s|$)/i.test(info)) continue;
      // A plain setsuna-ui fence uses v1. Its position supplies the missing per-message identity.
      const [, version = 'v1', key = `block-${start}`, extra] = info.trim().split(/\s+/);
      if (version !== 'v1' || !blockKeyPattern.test(key) || extra) {
        blocks.push({ ...position, rejected: true });
        continue;
      }
      id = key;
      if (seen.has(id)) duplicate.add(id);
      seen.add(id);
    }
    const body = token.raw.slice(header.length);
    const close = new RegExp(`(?:^|\\n) {0,3}${delimiter[0]}{${delimiter.length},}[ \\t]*(?:\\n)*$`).exec(body);
    const content = close ? body.slice(0, close.index) : body;
    if (id && (seen.size > 4 || byteLength(content) > 65536)) blocks.push({ ...position, rejected: true });
    else blocks.push({ ...position, ...(id && { id }), content, closed: !!close });
  }
  return blocks.map(block => {
    if (!('id' in block) || !block.id || !duplicate.has(block.id)) return block;
    const { start, end, offset } = block;
    return { start, end, offset, rejected: true };
  });
}
