import type { RuntimeThreadSummary } from '@setsuna-desktop/contracts';

const SEARCH_CONTEXT_BEFORE = 22;
const SEARCH_CONTEXT_AFTER = 52;

export function normalizedThreadSearch(value?: string): string {
  return normalizeThreadSearchText(value ?? '');
}

export function normalizeThreadSearchText(value: string): string {
  return compactThreadSearchText(value).toLowerCase();
}

export type ThreadMessageMatch = { messageId: string; preview: string };

export function threadSearchResult(
  thread: RuntimeThreadSummary,
  search: string,
  match?: ThreadMessageMatch,
): RuntimeThreadSummary[] {
  if (!search || normalizeThreadSearchText(thread.title).includes(search)) return [thread];
  // Keep the snippet and location together, including when the newest message matches.
  if (match) return [{ ...thread, searchMatchPreview: match.preview, searchMatchMessageId: match.messageId }];
  const preview = buildThreadSearchPreview(thread.lastMessagePreview, search);
  return preview ? [{ ...thread, searchMatchPreview: preview }] : [];
}

export function buildThreadSearchPreview(text: string, search: string): string | undefined {
  const compactText = compactThreadSearchText(text);
  const normalizedSearch = normalizeThreadSearchText(search);
  const matchIndex = normalizeThreadSearchText(compactText).indexOf(normalizedSearch);
  if (matchIndex < 0) return undefined;
  const start = Math.max(0, matchIndex - SEARCH_CONTEXT_BEFORE);
  const end = Math.min(compactText.length, matchIndex + normalizedSearch.length + SEARCH_CONTEXT_AFTER);
  return `${start > 0 ? '...' : ''}${compactText.slice(start, end)}${end < compactText.length ? '...' : ''}`;
}

function compactThreadSearchText(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}
