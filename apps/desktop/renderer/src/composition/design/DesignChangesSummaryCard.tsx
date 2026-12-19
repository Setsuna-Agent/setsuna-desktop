import type { RuntimeMessage, RuntimeThreadTurn } from '@setsuna-desktop/contracts';
import { parseDesignTurnSummary, type DesignTurnHistory } from '@setsuna-desktop/feature-design/contracts';
import type { DesignChatBinding } from '@setsuna-desktop/feature-design/renderer';
import { UsageTurnTooltip } from '@setsuna-desktop/feature-usage/renderer';
import { PenTool } from 'lucide-react';
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { ChatSummaryCard, ChatSummaryHistoryAction } from '../../features/chat/ChatSummaryCard.js';
import { ChatTurnDetailsContext, useChatThreadId } from '../../features/chat/conversation/ChatThreadProvider.js';
import { isRecord } from '../../features/chat/tool-runs/runtimeToolRunPresentationUtils.js';
import { DesignTurnAgents } from './DesignChatAgents.js';

type History = Pick<DesignChatBinding, 'turnHistory' | 'navigateTurn'>;
const HistoryContext = createContext<History>({});
const details = { Summary: DesignChangesSummaryCard, Footer: DesignTurnFooter };

function DesignTurnFooter({ turn, segments }: { turn: RuntimeThreadTurn; segments: readonly RuntimeMessage[] }) {
  return <>
    <DesignTurnAgents segments={segments} />
    <UsageTurnTooltip turn={turn} />
  </>;
}

export function DesignTurnDetails({ children, turnHistory, navigateTurn }: History & { children: ReactNode }) {
  const history = useMemo(() => ({ turnHistory, navigateTurn }), [turnHistory, navigateTurn]);
  return (
    <HistoryContext.Provider value={history}>
      <ChatTurnDetailsContext.Provider value={details}>{children}</ChatTurnDetailsContext.Provider>
    </HistoryContext.Provider>
  );
}

// Each receipt already compares the latest save with the start of the turn.
function savedSummary(segments: readonly RuntimeMessage[], threadId: string | null, turnId: string) {
  for (let i = segments.length - 1; i >= 0; i--) {
    const runs = segments[i].toolRuns;
    if (!runs) continue;
    for (let j = runs.length - 1; j >= 0; j--) {
      const run = runs[j];
      if (run.plugin || run.name !== 'design_edit' || run.status !== 'success' || !isRecord(run.data) || !run.data.designSummary) continue;
      try {
        const summary = parseDesignTurnSummary(run.data.designSummary);
        if (summary.threadId === threadId && summary.turnId === turnId) return summary;
      } catch { /* Older or incomplete receipts do not establish a design change. */ }
    }
  }
}

function DesignChangesSummaryCard({ turnId, segments, disabled }: {
  turnId: string; segments: readonly RuntimeMessage[]; disabled: boolean;
}) {
  const { t } = useI18n();
  const threadId = useChatThreadId();
  const { turnHistory, navigateTurn } = useContext(HistoryContext);
  const change = turnHistory?.find((item) => item.threadId === threadId && item.turnId === turnId);
  const [pending, setPending] = useState<DesignTurnHistory['direction']>();
  const summary = useMemo(() => change ?? savedSummary(segments, threadId, turnId), [change, segments, threadId, turnId]);
  if (!summary) return null;
  const counts = (['added', 'updated', 'removed', 'other'] as const).filter((key) => summary[key] > 0);
  if (!counts.length) return null;

  async function apply() {
    if (!change?.available || !navigateTurn || disabled || pending) return;
    setPending(change.direction);
    try { await navigateTurn(change); }
    finally { setPending(undefined); }
  }

  return (
    <div className="chat-design-changes">
      <ChatSummaryCard
        icon={<PenTool size={18} />}
        title={t('feature.design.chat.changes')}
        ariaLabel={t('feature.design.chat.changes')}
        meta={(
          <span className="chat-design-changes__counts">
            {counts.map((key) => (
              <span key={key} data-kind={key}>{t(`feature.design.chat.${key}`, { count: summary[key] })}</span>
            ))}
          </span>
        )}
        actions={change && (
          <ChatSummaryHistoryAction undone={change.direction === 'redo'} pending={pending}
            disabled={disabled || !change.available || !navigateTurn} onClick={() => void apply()} />
        )}
      />
    </div>
  );
}
