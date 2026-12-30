import { isPendingToolApproval, type RuntimeMessage, type RuntimeToolRun } from '@setsuna-desktop/contracts';
import { Fragment, type ReactNode } from 'react';
import type { WorkHistoryExpandedChangeHandler } from './chat-workspace-types.js';
import { inferWorkTiming, WorkHistoryDetails, WorkHistoryPanel } from './ChatWorkHistory.js';

export type WorkHistoryTimelineSection =
  | { type: 'content'; id: string; children: ReactNode }
  | {
      type: 'work';
      id: string;
      children: ReactNode;
      persistentChildren?: ReactNode;
      dispatchApprovals?: RuntimeToolRun[];
      hasDetails: boolean;
      hasFollowingContent: boolean;
      segments: RuntimeMessage[];
    };

/** One disclosure owns the turn's work, including sections separated by visible results. */
export function ChatWorkHistoryTimeline({
  active,
  activity,
  defaultExpanded,
  itemId,
  onExpandedChange,
  sections,
}: {
  active: boolean;
  activity?: ReactNode;
  defaultExpanded: boolean;
  itemId: string;
  onExpandedChange: WorkHistoryExpandedChangeHandler;
  sections: WorkHistoryTimelineSection[];
}) {
  const firstWorkIndex = sections.findIndex((section) => section.type === 'work');
  const workSections = sections.filter((section) => section.type === 'work');
  if (!workSections.length) {
    // Keep leading cards mounted when the first work panel replaces the trailing indicator.
    const nodes = sections.map(renderSection);
    if (active && activity) {
      nodes.push(<div className="chat-work-history__activity" key={`${itemId}:activity`}>{activity}</div>);
    }
    return <>{nodes}</>;
  }

  const followingSections = sections.slice(firstWorkIndex);
  const dispatches = workSections.flatMap((section) => section.dispatchApprovals ?? []);
  const pendingApprovalId = dispatches.find(isPendingToolApproval)?.approvalId;
  const autoCollapse = dispatches.length === 0;
  // 正文、卡片或 message.completed 都可能先于 turn.completed 到达。
  const collapseForContent = !active && autoCollapse && workSections.some((section) => section.hasFollowingContent);
  const timing = inferWorkTiming(workSections.flatMap((section) => section.segments));
  // The outer disclosure belongs to the assistant item, independently of which tool appears first.
  const panelId = `${itemId}:work-history:main`;
  // Keep leading cards in the same keyed list when the first work arrives, preserving their disclosure state.
  const nodes = sections.slice(0, firstWorkIndex).map(renderSection);
  nodes.push(
    <WorkHistoryPanel
      active={active}
      activity={activity}
      collapseWhenContentFollows={collapseForContent}
      collapseOnCompletion={autoCollapse}
      completedAtMs={timing.completedAtMs}
      defaultExpanded={Boolean(pendingApprovalId) || (defaultExpanded && !collapseForContent)}
      hasDetails={workSections.some((section) => section.hasDetails)}
      key={panelId}
      onExpandedChange={onExpandedChange}
      panelId={panelId}
      pendingApprovalId={pendingApprovalId}
      startedAtMs={timing.startedAtMs}
    >
      {followingSections.map(renderSection)}
    </WorkHistoryPanel>,
  );
  return <>{nodes}</>;
}

function renderSection(section: WorkHistoryTimelineSection) {
  // Content stays mounted at its keyed position; only work details animate with the panel.
  if (section.type === 'content') return <Fragment key={section.id}>{section.children}</Fragment>;
  if (!section.hasDetails && !section.persistentChildren) return null;
  return (
    <WorkHistoryDetails key={section.id} persistentChildren={section.persistentChildren}>
      {section.children}
    </WorkHistoryDetails>
  );
}
