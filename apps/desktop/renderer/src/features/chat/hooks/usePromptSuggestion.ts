import type { DesktopRuntimeClient, RuntimeThread } from '@setsuna-desktop/contracts';
import { useEffect, useState } from 'react';

type Suggestion = { threadId: string; turnId: string; revision: number; text: string };

/** A suggestion belongs to a completed turn, never to the persisted draft. */
export function usePromptSuggestion(
  client: Pick<DesktopRuntimeClient, 'getPromptSuggestion'>,
  thread: RuntimeThread | null,
  enabled: boolean,
): string | undefined {
  const [suggestion, setSuggestion] = useState<Suggestion>();
  const threadId = thread?.id;
  const last = thread?.turns?.at(-1);
  const turnId = enabled && !thread?.archived && !thread?.activeTurnId && !thread?.queuedTurnInputs?.length
    && last?.status === 'completed' && last.taskKind === 'regular' ? last.id : undefined;
  const revision = thread?.contextBudgetInvalidatedAtSeq ?? 0;

  useEffect(() => {
    setSuggestion(undefined);
    if (!threadId || !turnId) return;
    let current = true;
    void client.getPromptSuggestion(threadId, turnId).then((text) => {
      if (current && text) setSuggestion({ threadId, turnId, revision, text });
    }).catch(() => { /* An optional suggestion must never interrupt typing. */ });
    return () => { current = false; };
  }, [client, threadId, turnId, revision]);

  return suggestion && suggestion.threadId === threadId && suggestion.turnId === turnId && suggestion.revision === revision
    ? suggestion.text : undefined;
}
