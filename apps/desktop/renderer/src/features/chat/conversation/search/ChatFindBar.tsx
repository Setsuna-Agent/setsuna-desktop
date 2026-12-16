import { useEffect, useState, type RefObject } from 'react';
import type { ChatSearchMatch } from '../../../../app/types.js';
import { ContentFindBar } from '../../../../shared/find/ContentFindBar.js';
import { useI18n } from '../../../../shared/i18n/I18nProvider.js';
import type { ChatTranscriptMessageHistory } from '../ChatTranscript.js';
import type { ContentFindProjection } from '../../../../shared/find/useContentFind.js';
import { useChatFind } from './useChatFind.js';

export function ChatFindBar({ contentRef, scrollRef, focusRequest, history, initialTargetKey, initialMatch, projectMatches, scanning, onFocusRequestConsumed, onClose, onLoadOlder, onScrollToOffset }: {
  contentRef: RefObject<HTMLDivElement | null>;
  scrollRef: RefObject<HTMLDivElement | null>;
  focusRequest: number;
  initialTargetKey?: string;
  initialMatch?: ChatSearchMatch;
  projectMatches?: ContentFindProjection;
  scanning?: boolean;
  history: ChatTranscriptMessageHistory;
  onFocusRequestConsumed?(requestId: number): void;
  onClose(): void;
  onLoadOlder(): void;
  onScrollToOffset(top: number, behavior: ScrollBehavior): void;
}) {
  const { t } = useI18n();
  const [targetId, setTargetId] = useState(initialMatch?.messageId);
  const targetKey = targetId && initialTargetKey;
  const pending = history.hasMore && !history.error && !targetKey;
  const find = useChatFind({
    contentRef, scrollRef, onScrollToOffset, projectMatches, initialQuery: initialMatch?.query,
    targetKey, messageId: targetId,
  });
  const searching = find.query.length > 0;

  useEffect(() => {
    if (!searching || !pending || history.loading || (scanning && !targetId)) return undefined;
    // Continue through the existing cursor API; closing find cancels the next
    // page, and the history owner already discards replies from another thread.
    const timer = setTimeout(onLoadOlder, 0);
    return () => clearTimeout(timer);
  }, [history.loading, history.messages, onLoadOlder, pending, scanning, searching, targetId]);

  return <ContentFindBar placeholder={t('chat.find.placeholder')}
    query={find.query} current={find.current} total={find.total}
    onQueryChange={(query) => { setTargetId(undefined); find.setQuery(query); }}
    onMove={(direction) => { setTargetId(undefined); find.move(direction); }}
    focusRequest={focusRequest} fallbackFocusRef={scrollRef} onClose={onClose}
    onFocusRequestConsumed={onFocusRequestConsumed} busy={history.loading || scanning} pending={pending || Boolean(scanning)} />;
}
