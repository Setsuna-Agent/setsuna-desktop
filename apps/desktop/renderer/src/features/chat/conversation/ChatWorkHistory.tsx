import { Button, CollapsibleContent } from '@setsuna-desktop/renderer-ui';
import type { RuntimeMessage } from '@setsuna-desktop/contracts';
import { ChevronDown } from 'lucide-react';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n, type Translate } from '../../../shared/i18n/I18nProvider.js';
import type { WorkHistoryExpandedChangeHandler } from './chat-workspace-types.js';
import { useChatDisclosureState } from './ChatThreadProvider.js';
import { hasThinkingSegments } from './chatThinkingContent.js';
import { shouldCollapseCompletedWorkHistory } from './chatWorkHistoryState.js';

export function ActiveWorkPlaceholder({
  children,
  segments,
  showWaiting = true,
}: {
  children?: ReactNode;
  segments: RuntimeMessage[];
  showWaiting?: boolean;
}) {
  const { t } = useI18n();

  return (
    <WorkHistoryPanel active hasDetails={Boolean(children)} startedAtMs={inferActiveTurnStartedAtMs(segments)}
      activity={showWaiting ? <AssistantLoadingIndicator label={t('chat.assistant.processing')} showLabel={false} /> : undefined}>
      {children ? <WorkHistoryDetails>{children}</WorkHistoryDetails> : null}
    </WorkHistoryPanel>
  );
}

export function inferWorkTiming(segments: RuntimeMessage[]): {
  startedAtMs: number | null;
  completedAtMs: number | null;
} {
  const startedAtMs: number[] = [];
  const completedAtMs: number[] = [];
  let hasWorkEvidence = false;

  for (const segment of segments) {
    const segmentStartedAtMs = parseDateMs(segment.createdAt);
    const segmentCompletedAtMs = parseDateMs(segment.completedAt);
    if (hasThinkingSegments(segment.content) || segment.streamParts?.some((part) => (
      part.type === 'reasoning' && Boolean(part.content.trim())
    ))) {
      hasWorkEvidence = true;
      if (segmentStartedAtMs !== null) startedAtMs.push(segmentStartedAtMs);
      if (segmentCompletedAtMs !== null) completedAtMs.push(segmentCompletedAtMs);
    }

    for (const run of segment.toolRuns ?? []) {
      hasWorkEvidence = true;
      const runStartedAtMs = parseDateMs(run.startedAt) ?? segmentStartedAtMs;
      const runCompletedAtMs = parseDateMs(run.completedAt);
      if (runStartedAtMs !== null) startedAtMs.push(runStartedAtMs);
      if (runCompletedAtMs !== null) completedAtMs.push(runCompletedAtMs);
    }
  }

  if (!startedAtMs.length && hasWorkEvidence) {
    for (const segment of segments) {
      const segmentStartedAtMs = parseDateMs(segment.createdAt);
      if (segmentStartedAtMs !== null) {
        startedAtMs.push(segmentStartedAtMs);
        break;
      }
    }
  }

  return {
    startedAtMs: startedAtMs.length ? Math.min(...startedAtMs) : null,
    completedAtMs: completedAtMs.length ? Math.max(...completedAtMs) : null,
  };
}

const WorkHistoryExpandedContext = createContext(true);

/**
 * 工作记录中随面板展开收起的部分。正文和结果卡片放在它外面，
 * 切换时保持原位且不重新挂载，只有这里的明细做高度动画。
 */
export function WorkHistoryDetails({
  children,
  persistentChildren,
}: {
  children?: ReactNode;
  /** 折叠后仍需保留的节点（如 Feature 声明的常驻结果）；展开时它们已包含在 children 中。 */
  persistentChildren?: ReactNode;
}) {
  const expanded = useContext(WorkHistoryExpandedContext);
  // 收起动画期间明细仍在场，退场结束后再单独渲染常驻节点，避免同一内容出现两份。
  const [detailsPresent, setDetailsPresent] = useState(expanded);
  if (expanded && !detailsPresent) setDetailsPresent(true);
  return (
    <>
      <CollapsibleContent className="chat-work-history__details" open={expanded} onExitComplete={() => setDetailsPresent(false)}>
        <div className="chat-work-history__details-content">{children}</div>
      </CollapsibleContent>
      {detailsPresent ? null : persistentChildren}
    </>
  );
}

export function WorkHistoryPanel({
  active,
  activity,
  children,
  collapseWhenContentFollows = false,
  collapseOnCompletion = true,
  completedAtMs,
  defaultExpanded = active,
  hasDetails,
  onExpandedChange,
  panelId,
  pendingApprovalId,
  startedAtMs,
}: {
  active: boolean;
  /** 回复末尾的实时状态与工具明细独立，切换状态时保留同一行的高度。 */
  activity?: ReactNode;
  /** 面板正文；可折叠的明细用 WorkHistoryDetails 包裹，其余节点始终可见。 */
  children?: ReactNode;
  collapseWhenContentFollows?: boolean;
  collapseOnCompletion?: boolean;
  completedAtMs?: number | null;
  defaultExpanded?: boolean;
  hasDetails: boolean;
  onExpandedChange?: WorkHistoryExpandedChangeHandler;
  panelId?: string;
  pendingApprovalId?: string;
  startedAtMs?: number | null;
}) {
  const { t } = useI18n();
  const wasActiveForTimingRef = useRef(active);
  const wasActiveForExpansionRef = useRef(active);
  const hadFollowingContentRef = useRef(collapseWhenContentFollows);
  const previousApprovalId = useRef(pendingApprovalId);
  const hasEverHadDetailsRef = useRef(hasDetails);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [capturedCompletedAtMs, setCapturedCompletedAtMs] = useState<number | null>(() => completedAtMs ?? null);
  const [manualExpanded, setManualExpanded] = useChatDisclosureState(panelId, hasDetails && defaultExpanded);
  // 运行中的明细始终展开，虚拟列表恢复的折叠选择只对已结束的轮次生效。
  const expanded = hasDetails && (active || manualExpanded);
  const canToggle = hasDetails && !active;

  useEffect(() => {
    if (completedAtMs !== null && completedAtMs !== undefined) {
      setCapturedCompletedAtMs(completedAtMs);
    } else if (active) {
      setCapturedCompletedAtMs(null);
    } else if (wasActiveForTimingRef.current) {
      setCapturedCompletedAtMs((value) => value ?? Date.now());
    }
    wasActiveForTimingRef.current = active;
  }, [active, completedAtMs]);

  useLayoutEffect(() => {
    const shouldCollapseForFollowingContent = collapseWhenContentFollows && !hadFollowingContentRef.current;
    const shouldCollapseForCompletedTurn = collapseOnCompletion && shouldCollapseCompletedWorkHistory({
      defaultExpanded,
      runActive: active,
      wasActive: wasActiveForExpansionRef.current,
    });
    if (pendingApprovalId && pendingApprovalId !== previousApprovalId.current) {
      // Reveal a new decision even if earlier work was closed.
      setManualExpanded(true);
    } else if (shouldCollapseForFollowingContent || shouldCollapseForCompletedTurn) {
      // Final content replaces transient progress as the primary transcript surface.
      setManualExpanded(false);
    } else if (hasDetails && !hasEverHadDetailsRef.current && defaultExpanded) {
      // A panel can mount with only persistent subagent cards. Expand once when ordinary
      // work details first arrive, without overriding a later manual collapse.
      setManualExpanded(true);
    }
    if (hasDetails) hasEverHadDetailsRef.current = true;
    hadFollowingContentRef.current = collapseWhenContentFollows;
    previousApprovalId.current = pendingApprovalId;
    wasActiveForExpansionRef.current = active;
  }, [active, collapseWhenContentFollows, collapseOnCompletion, defaultExpanded, hasDetails, pendingApprovalId]);

  useEffect(() => {
    if (!active) return undefined;
    const tick = () => setNowMs(Date.now());
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [active]);

  useEffect(() => {
    if (!panelId) return;
    onExpandedChange?.(panelId, expanded);
  }, [expanded, onExpandedChange, panelId]);

  useEffect(() => () => {
    if (panelId) onExpandedChange?.(panelId, false);
  }, [onExpandedChange, panelId]);

  const title = active ? t('chat.work.active') : t('chat.work.completed');
  const durationEndMs = active ? nowMs : (capturedCompletedAtMs ?? completedAtMs ?? null);
  const durationLabel = formatDurationMs(
    startedAtMs !== null && startedAtMs !== undefined && durationEndMs !== null
      ? Math.max(0, durationEndMs - startedAtMs)
      : null,
    t,
  );
  const summaryContent = (
    <>
      <span className="chat-work-history__title">{title}</span>
      {durationLabel ? <span className="chat-work-history__duration">{durationLabel}</span> : null}
      {canToggle ? <ChevronDown aria-hidden="true" className="chat-work-history__chevron" size={12} /> : null}
    </>
  );

  return (
    <div className={`chat-work-history ${expanded ? 'is-expanded' : ''} ${canToggle ? 'is-toggleable' : ''}`}>
      {canToggle ? (
        <Button variant="ghost" className="chat-work-history__summary" type="button" aria-expanded={expanded} title={expanded ? t('chat.work.collapse') : t('chat.work.expand')} onClick={() => setManualExpanded(!manualExpanded)}>
          {summaryContent}
        </Button>
      ) : (
        <div className="chat-work-history__summary">{summaryContent}</div>
      )}
      {children ? (
        <WorkHistoryExpandedContext.Provider value={expanded}>
          <div className="chat-work-history__body">{children}</div>
        </WorkHistoryExpandedContext.Provider>
      ) : null}
      {active && activity !== undefined && <div className="chat-work-history__activity">{activity}</div>}
    </div>
  );
}

export function AssistantLoadingIndicator({ label, showLabel = true }: { label: string; showLabel?: boolean }) {
  return (
    <div className="chat-assistant-loading" aria-label={label} aria-live="polite">
      <span className="chat-assistant-loading__dots" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
      {showLabel ? <span>{label}</span> : null}
    </div>
  );
}

function inferActiveTurnStartedAtMs(segments: RuntimeMessage[]): number | null {
  const startedAtMs: number[] = [];
  for (const segment of segments) {
    const segmentStartedAtMs = parseDateMs(segment.createdAt);
    if (segmentStartedAtMs !== null) startedAtMs.push(segmentStartedAtMs);
    for (const run of segment.toolRuns ?? []) {
      const runStartedAtMs = parseDateMs(run.startedAt);
      if (runStartedAtMs !== null) startedAtMs.push(runStartedAtMs);
    }
  }
  return startedAtMs.length ? Math.min(...startedAtMs) : null;
}

function parseDateMs(value?: string | null): number | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function formatDurationMs(value: number | null, t: Translate): string {
  if (value === null || value < 0) return '';
  const roundedSeconds = Math.round(value / 1000);
  const totalSeconds = value > 0 && roundedSeconds === 0 ? 1 : Math.max(0, roundedSeconds);
  if (totalSeconds < 60) return t('chat.duration.seconds', { seconds: totalSeconds });
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) {
    return seconds
      ? t('chat.duration.minutesSeconds', { minutes, seconds })
      : t('chat.duration.minutes', { minutes });
  }
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  return restMinutes
    ? t('chat.duration.hoursMinutes', { hours, minutes: restMinutes })
    : t('chat.duration.hours', { hours });
}
