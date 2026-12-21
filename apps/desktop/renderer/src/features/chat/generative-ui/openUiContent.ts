import { hasAnswerFence, scanAnswerFences } from '@setsuna-desktop/feature-interactive-answer/contracts';

export type OpenUiContentPart =
  | { kind: 'markdown'; key: string; content: string }
  | { kind: 'unavailable'; key: string; content: ''; offset: number }
  | { kind: 'openui'; key: string; content: string; closed: boolean; offset: number; programId?: string };

/** Only top-level fences opt in. Examples inside quotes, lists or outer fences stay Markdown. */
export function splitOpenUiContent(rawSource: string, programs = false): OpenUiContentPart[] {
  if (!/^ {0,3}(?:`{3,}|~{3,})openui(?:-lang)?[ \t]*(?:\r?\n|$)/im.test(rawSource) &&
    !(programs && hasAnswerFence(rawSource))) {
    return [{ kind: 'markdown', key: 'markdown-0', content: rawSource }];
  }
  const source = rawSource.replace(/\r\n?/g, '\n');
  const parts: OpenUiContentPart[] = [];
  let markdownStart = 0;
  let index = 0;
  for (const fence of scanAnswerFences(source, programs)) {
    parts.push({ kind: 'markdown', key: `markdown-${index}`, content: source.slice(markdownStart, fence.start) });
    const key = `openui-${index++}`;
    const { offset } = fence;
    if ('rejected' in fence) parts.push({ kind: 'unavailable', key, offset, content: '' });
    else parts.push({ kind: 'openui', key, offset, content: fence.content, closed: fence.closed,
      ...(fence.id && { programId: fence.id }) });
    markdownStart = fence.end;
  }
  parts.push({ kind: 'markdown', key: `markdown-${index}`, content: source.slice(markdownStart) });
  return parts;
}
