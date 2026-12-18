import type { RuntimeThread, RuntimeThreadTurn, RuntimeUsage } from '@setsuna-desktop/contracts';
import { CircleGauge } from 'lucide-react';
import { useMemo, type ReactElement } from 'react';
import { useUsageRendererContext, useUsageThreadState } from './context.js';
import { chatThreadUsageForDisplay, chatTurnUsage } from './thread-usage.js';
import { formatTokens } from './usage/usage-format.js';
import './conversation-summary.css';

export function UsageConversationSummary({ thread }: Readonly<{ thread: RuntimeThread }>) {
  const { translate } = useUsageRendererContext();
  const state = useUsageThreadState(thread.id);
  const summary = useMemo(
    () => chatThreadUsageForDisplay(state.usage, thread)?.summary,
    [state.usage, thread],
  );

  return (
    <div className="chat-conversation-overview-panel__row chat-conversation-overview-panel__row--static">
      <span className="chat-conversation-overview-panel__icon"><CircleGauge size={14} /></span>
      <span className="chat-conversation-overview-panel__label">
        {translate('feature.usage.conversation.usage')}
      </span>
      <UsageTooltip totals={summary ?? {}} calls={summary?.requestCount} error={state.error} />
    </div>
  );
}

export function UsageTurnTooltip({ turn }: Readonly<{ turn: RuntimeThreadTurn }>) {
  const { translate } = useUsageRendererContext();
  const { calls, totals } = useMemo(() => chatTurnUsage(turn), [turn]);
  if (!totals && !calls) return null;
  return (
    <UsageTooltip totals={totals} calls={calls}>
      <button type="button" aria-label={translate('feature.usage.turn.label')}>
        <CircleGauge size={14} strokeWidth={1.8} aria-hidden="true" />
      </button>
    </UsageTooltip>
  );
}

function UsageTooltip({ totals, calls, error, children }: Readonly<{
  totals?: RuntimeUsage;
  calls?: number;
  error?: string | null;
  children?: ReactElement;
}>) {
  const { host: { Tooltip }, translate: t } = useUsageRendererContext();
  const cached = totals?.cachedInputTokens ?? 0;
  const totalTokens = formatTokens(totals?.totalTokens ?? 0);
  const cacheHitRate = formatCacheHitRate(cached, totals?.inputTokens ?? 0);
  const callCount = calls === undefined ? '—' : t(
    calls === 1 ? 'feature.usage.conversation.callCount.one' : 'feature.usage.conversation.callCount.many',
    { count: calls },
  );

  return (
    <Tooltip title={(
      <div className="chat-conversation-overview-usage-tooltip">
        {totals && (
          <>
            <UsageTooltipMetric label={t('feature.usage.conversation.tooltip.totalTokens')} value={totalTokens} />
            <UsageTooltipMetric label={t('feature.usage.conversation.tooltip.cacheHitRate')} value={cacheHitRate} />
            <UsageTooltipMetric label={t('feature.usage.cacheHit')} value={formatTokens(cached)} />
          </>
        )}
        <UsageTooltipMetric label={t('feature.usage.conversation.tooltip.callCount')} value={callCount} />
      </div>
    )}>
      {children ?? (
        <span className="chat-conversation-overview-panel__meta" title={error ?? undefined}>
          {[totalTokens, cacheHitRate, callCount].join(' · ')}
        </span>
      )}
    </Tooltip>
  );
}

function UsageTooltipMetric({ label, value }: Readonly<{ label: string; value: string }>) {
  return (
    <div className="chat-conversation-overview-usage-tooltip__metric">
      <span>{label}</span>
      <span className="chat-conversation-overview-usage-tooltip__value">{value}</span>
    </div>
  );
}

function formatCacheHitRate(cachedInputTokens: number, inputTokens: number): string {
  if (!Number.isFinite(cachedInputTokens) || !Number.isFinite(inputTokens) || inputTokens <= 0) return '0%';
  const percent = Math.round((cachedInputTokens / inputTokens) * 100);
  return `${Math.min(100, Math.max(0, percent))}%`;
}
