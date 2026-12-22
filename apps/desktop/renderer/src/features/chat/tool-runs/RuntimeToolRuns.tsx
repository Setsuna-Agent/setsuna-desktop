import { Button } from '@setsuna-desktop/renderer-ui';
import type { RuntimeToolRun } from '@setsuna-desktop/contracts';
import type { ResolvedChatToolResult } from '@setsuna-desktop/renderer-contracts/chat';
import { ChevronDown } from 'lucide-react';
import {
  Fragment,
  memo,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type SyntheticEvent,
} from 'react';
import { useI18n, type Translate } from '../../../shared/i18n/I18nProvider.js';
import { FeatureContributionBoundary } from '../../../composition/FeatureContributionBoundary.js';
import { isCollaborationDispatchApproval, type CollaborationDispatchApprovalRun } from '../../../composition/CollaborationFeatureBoundary.js';
import { useChatDisclosureState, useChatThreadId } from '../conversation/ChatThreadProvider.js';
import { WorkspaceFileLink } from '../markdown/WorkspaceFileLink.js';
import type {
  AnswerApprovalHandler,
  ToolRunDisplayGroup,
  ToolRunGroup,
  ToolRunGroupKind,
  ToolRunSummaryMode,
} from './runtime-tool-run-types.js';
import { isDisplayableRuntimeToolRun } from './runtimeToolRunVisibility.js';
import { isActiveRuntimeToolRun, isPendingRuntimeUserInput } from './runtimeToolRunState.js';
import { displayedGenericToolRunDiagnostic, genericToolRunDetailRuns, mixedToolRunDetailGroups, toolRunHasDetails } from './runtimeToolRunDetails.js';
import { ChangeCounts } from './RuntimeFileChangesSummaryCard.js';
import {
  RuntimeFileDiffDisclosure,
  RuntimeFileDiffPreview,
} from './RuntimeFileDiffPreview.js';
import {
  fileChangeFromToolRun,
  fileChangesFromToolRun,
  type RuntimeFileChange,
} from './runtimeFileChanges.js';
import {
  assistantTailFeatureToolResults,
  collapsedFeatureToolGroupPreview,
  resolveRuntimeFeatureToolResult,
  useRuntimeFeatureToolResultResolver,
  type RuntimeFeatureToolResultResolver,
} from './runtimeFeatureToolResults.js';
import {
  McpElicitationActions,
  PermissionApprovalDetails,
  RuntimeToolApprovalControl,
} from './RuntimeToolApprovalActions.js';
import {
  activeToolRunOrLast,
  compactToolRunGroups,
  fileOperationActionLabel,
  fileOperationChangeTotals,
  fileOperationEntries,
  fileOperationStableChangeEntries,
  fileOperationGroupSummary,
  fileOperationTarget,
  FileOperationTarget,
  fileOperationVerb,
  formatPreview,
  groupToolRuns,
  inspectionEntries,
  inspectionEntryFromRun,
  inspectionEntryIcon,
  inspectionEntryKind,
  inspectionEntryLabel,
  InspectionTarget,
  isConcreteFileOperationTarget,
  isFileOperationRun,
  isFlatInspectionRun,
  isPendingApprovalRun,
  isPreparingToolRun,
  isShellRun,
  mixedToolRunGroupSummary,
  normalizeFileOperationPath,
  pathBaseName,
  pendingApprovalDisclosureKey,
  ShellTerminalResult,
  toolRunDisplayStableKey,
  toolRunGroupIcon,
  toolRunGroupKind,
  toolRunGroupRuns,
  toolRunGroupStatus,
  toolRunGroupSummary,
  toolRunIcon,
  toolRunKindIcon,
  ToolRunStatus,
  toolRunSummary,
  ToolRunSummaryTarget,
  type CompactToolRunSummary,
} from './RuntimeToolRunPresentation.js';
import { RuntimeUserInputActions } from './RuntimeUserInputActions.js';
import { CollaborationDispatchApprovalCard } from './CollaborationDispatchApprovalCard.js';
import {
  execPolicyApprovalSummary,
  networkApprovalSummary,
} from './runtimeApprovalSummaries.js';
import { ToolPreview } from './ToolPreview.js';

export type { ToolRunGroup, ToolRunGroupKind, ToolRunSummaryMode } from './runtime-tool-run-types.js';

export function shouldAutoOpenToolRunDisclosure(previousAutoOpenKey: string | undefined, autoOpenKey: string | undefined): boolean {
  return Boolean(autoOpenKey && autoOpenKey !== previousAutoOpenKey);
}

function toolRunGroupKindClassName(kind: ToolRunGroupKind): string {
  const modifier = kind === 'fileMutation' ? 'file-mutation' : kind;
  return `chat-tool-run--${modifier}`;
}

type RuntimeToolRunsProps = {
  children?: ReactNode;
  dispatchApproval?: CollaborationDispatchApprovalRun;
  runs: RuntimeToolRun[];
  onAnswerApproval: AnswerApprovalHandler;
  summaryMode?: ToolRunSummaryMode;
};

export const RuntimeToolRuns = memo(function RuntimeToolRuns({
  children,
  dispatchApproval,
  runs,
  onAnswerApproval,
  summaryMode = 'aggregate',
}: RuntimeToolRunsProps) {
  const { t } = useI18n();
  const resolveFeatureToolResult = useRuntimeFeatureToolResultResolver();
  const dispatch = dispatchApproval ?? (runs.length === 1 ? runs[0] : undefined);
  if (dispatch && isCollaborationDispatchApproval(dispatch)) {
    // A decision applies to the whole batch. Only actual runs can contribute completed counts or avatars.
    const summaryRuns = dispatch.approvalStatus === 'approved' ? runs : [dispatch];
    const details = (
      <>
        <CollaborationDispatchApprovalCard run={dispatch} peers={runs} onAnswerApproval={onAnswerApproval} />
        {children}
      </>
    );
    return (
      <div className="chat-tool-runs">
        {toolRunBatchPanelNode(
          { id: dispatch.id, groups: groupToolRuns(summaryRuns), summaryMode: 'aggregate', closeAfterApproval: true },
          details, t, resolveFeatureToolResult,
        )}
      </div>
    );
  }
  const visibleRuns = runs.filter(isDisplayableRuntimeToolRun);
  if (!visibleRuns.length) return null;
  const singleRun = visibleRuns.length === 1 ? visibleRuns[0] : undefined;
  if (singleRun && isPendingRuntimeUserInput(singleRun)) {
    return (
      <div className="chat-tool-runs">
        <RuntimeUserInputActions approvalId={singleRun.approvalId} run={singleRun} onAnswerApproval={onAnswerApproval} />
        {children}
      </div>
    );
  }
  const replacement = singleRun
    ? resolveRuntimeFeatureToolResult(resolveFeatureToolResult, singleRun)
    : null;
  if (singleRun
    && replacement?.contribution.placement !== 'assistant-tail'
    && replacement?.contribution.presentation === 'replace') {
    return (
      <div className="chat-tool-runs">
        <FeatureToolResultView plugin={singleRun.plugin} result={replacement} runId={singleRun.id} />
      </div>
    );
  }
  const group = compactToolRunGroups(groupToolRuns(
    visibleRuns,
    (run) => resolveRuntimeFeatureToolResult(
      resolveFeatureToolResult,
      run,
    )?.contribution.resultKind,
  ), summaryMode)[0];
  if (!group) return null;
  return (
    <div className="chat-tool-runs">
      <ToolRunDisplayPanel group={group} nestedDetails={children} onAnswerApproval={onAnswerApproval} />
    </div>
  );
}, (previous, next) => (
  previous.children === next.children
  && previous.dispatchApproval === next.dispatchApproval
  && previous.onAnswerApproval === next.onAnswerApproval
  && previous.summaryMode === next.summaryMode
  // Timeline projection rebuilds the array while unrelated thinking grows.
  // Runtime events replace changed runs, so unchanged entries can retain their subtree.
  && previous.runs.length === next.runs.length
  && previous.runs.every((run, index) => run === next.runs[index])
));

export function RuntimeAssistantTailToolResults({ runs }: Readonly<{ runs: RuntimeToolRun[] }>) {
  const resolveFeatureToolResult = useRuntimeFeatureToolResultResolver();
  const results = assistantTailFeatureToolResults(resolveFeatureToolResult, runs);
  if (!results.length) return null;
  return (
    <div className="chat-assistant-run__segment chat-feature-tool-results--tail">
      {results.map(({ plugin, result, runId }) => (
        <FeatureToolResultView key={runId} plugin={plugin} result={result} runId={runId} />
      ))}
    </div>
  );
}

function ToolRunDisclosure({
  disclosureId,
  autoOpenKey,
  children,
  className,
  closeAfterApproval = false,
  lazy = false,
  summary,
}: {
  disclosureId: string;
  autoOpenKey?: string;
  children: ReactNode;
  className: string;
  closeAfterApproval?: boolean;
  lazy?: boolean;
  summary: ReactNode | ((expanded: boolean) => ReactNode);
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [expanded, setExpanded] = useChatDisclosureState(autoOpenKey ? undefined : disclosureId, Boolean(autoOpenKey));
  const initiallyOpen = useRef(expanded).current;
  const previousAutoOpenKeyRef = useRef(autoOpenKey);
  // lazy 内容首次展开后保持挂载，收起时才有内容可供高度动画过渡。
  const [contentMounted, setContentMounted] = useState(initiallyOpen);

  useLayoutEffect(() => {
    const previous = previousAutoOpenKeyRef.current;
    const open = shouldAutoOpenToolRunDisclosure(previous, autoOpenKey);
    // Settle only this request's disclosure once. Later tool events preserve a manual reopen.
    if (open || (closeAfterApproval && previous && !autoOpenKey)) {
      const details = detailsRef.current;
      if (details) details.open = open;
      setExpanded(open);
      setContentMounted(open);
    }
    previousAutoOpenKeyRef.current = autoOpenKey;
  }, [autoOpenKey, closeAfterApproval]);

  const handleToggle = (event: SyntheticEvent<HTMLDetailsElement>) => {
    const open = event.currentTarget.open;
    setExpanded(open);
    if (open) setContentMounted(true);
  };

  // open 只提供稳定的初始值；挂载后由原生 details 保存用户选择，流式更新不会反向改写。
  return (
    <details ref={detailsRef} className={className} open={initiallyOpen} onToggle={handleToggle}>
      <summary className="chat-tool-run__summary">
        {typeof summary === 'function' ? summary(expanded) : summary}
        <ChevronDown aria-hidden="true" className="chat-tool-run__chevron" size={12} />
      </summary>
      {!lazy || contentMounted ? children : null}
    </details>
  );
}

function ToolRunDisplayPanel({
  group,
  nestedDetails,
  onAnswerApproval,
}: {
  group: ToolRunDisplayGroup;
  nestedDetails?: ReactNode;
  onAnswerApproval: AnswerApprovalHandler;
}): JSX.Element {
  const { t } = useI18n();
  const resolveFeatureToolResult = useRuntimeFeatureToolResultResolver();
  // 当流式运行项从单项变为分组或混合分组时，保持此组件及其根 DOM 节点稳定。
  // 同一对话内保留展开选择，新的待授权请求仍会自动展开。
  if (group.type === 'mixed') {
    const details = mixedToolRunDetailGroups(group.groups, t);
    if (!details.length && !nestedDetails) {
      const summary = mixedToolRunGroupSummary(group.groups, 'aggregate', t);
      return <FlatToolRunRow run={toolRunGroupRuns(group.groups[0])[0]} summary={summary} />;
    }
    return toolRunBatchPanelNode(group, <>
      {details.map((childGroup) => renderMixedToolRunChildGroup(childGroup, onAnswerApproval))}
      {nestedDetails}
    </>, t, resolveFeatureToolResult);
  }
  if (group.type === 'single') {
    const featureResult = resolveRuntimeFeatureToolResult(resolveFeatureToolResult, group.run);
    if (featureResult && featureResult.contribution.placement !== 'assistant-tail') {
      const content = (
        <FeatureToolResultView plugin={group.run.plugin} result={featureResult} runId={group.run.id} />
      );
      if (featureResult.contribution.presentation === 'replace') return content;
      return (
        <FlatToolRunRow
          run={group.run}
          nestedDetails={content}
        />
      );
    }
  }
  if (group.type === 'single' && isFileOperationRun(group.run)) {
    if (fileOperationEntries([group.run]).length > 1) {
      return toolRunGroupPanelNode(
        { type: 'group', id: `${group.run.id}:files`, kind: 'fileMutation', runs: [group.run] },
        onAnswerApproval,
        t,
        nestedDetails,
      );
    }
    return <FileMutationRunRow run={group.run} nestedDetails={nestedDetails} onAnswerApproval={onAnswerApproval} />;
  }
  if (group.type === 'single' && isFlatInspectionRun(group.run)) {
    return <FlatToolRunRow run={group.run} nestedDetails={nestedDetails} />;
  }
  if (group.type === 'single') {
    return toolRunPanelNode(group.run, onAnswerApproval, t, nestedDetails);
  }
  return toolRunGroupPanelNode(group, onAnswerApproval, t, nestedDetails);
}

function FeatureToolResultView({
  plugin,
  result,
  runId,
}: Readonly<{
  result: ResolvedChatToolResult;
  runId: string;
  plugin?: RuntimeToolRun['plugin'];
}>) {
  const { t } = useI18n();
  const threadId = useChatThreadId();
  const ResultView = result.contribution.render;
  return (
    <FeatureContributionBoundary
      fallback={(reset) => (
        <div className="chat-tool-run__preview" role="alert">
          <p>{t('featureRecovery.toolResultFailed')}</p>
          <Button variant="ghost" type="button" onClick={reset}>{t('common.retry')}</Button>
        </div>
      )}
      featureId={result.featureId}
      resetKey={`${runId}:${result.contribution.resultKind}:${result.contribution.major}`}
    >
      <ResultView payload={result.payload} plugin={plugin} threadId={threadId} translate={t} />
    </FeatureContributionBoundary>
  );
}

function toolRunPanelNode(
  run: RuntimeToolRun,
  onAnswerApproval: AnswerApprovalHandler,
  t: Translate,
  nestedDetails?: ReactNode,
): JSX.Element {
  const pendingApproval = isPendingApprovalRun(run);
  const pendingApprovalId = pendingApproval ? run.approvalId : undefined;
  const summary = toolRunSummary(run, t);
  const kind = toolRunGroupKind(run);
  const autoOpenKey = pendingApprovalDisclosureKey([run]);
  const fileChanges = kind === 'fileMutation' ? fileChangesFromToolRun(run) : [];
  const summaryInspectionKind = kind === 'inspection' ? inspectionEntryKind(run) : undefined;
  if (!toolRunHasDetails(run, pendingApprovalId, t)) return <FlatToolRunRow run={run} nestedDetails={nestedDetails} />;
  return (
    <ToolRunDisclosure
      disclosureId={`run:${run.id}`}
      autoOpenKey={autoOpenKey}
      className={`chat-tool-run chat-tool-run--panel ${toolRunGroupKindClassName(kind)} chat-tool-run--${run.status}`}
      lazy={fileChanges.some((change) => change.lines.length > 0)}
      summary={(
        <>
          <span className="chat-tool-run__icon">{toolRunIcon(run)}</span>
          <span className="chat-tool-run__summary-text">
            <span className="chat-tool-run__title" title={run.name}>{summary.title}</span>
            <ToolRunSummaryTarget inspectionKind={summaryInspectionKind} kind={kind} target={summary.target} />
          </span>
          <ToolRunStatus status={run.status} summaryTitle={summary.title} />
        </>
      )}
    >
      <div className="chat-tool-run__body">
        <ToolRunDetails run={run} onAnswerApproval={onAnswerApproval} pendingApprovalId={pendingApprovalId} />
        {nestedDetails}
      </div>
    </ToolRunDisclosure>
  );
}

function toolRunGroupPanelNode(
  group: Extract<ToolRunGroup, { type: 'group' }>,
  onAnswerApproval: AnswerApprovalHandler,
  t: Translate,
  nestedDetails?: ReactNode,
): JSX.Element {
  const status = toolRunGroupStatus(group.runs);
  const summary = toolRunGroupSummary(group, t);
  const detailRuns = group.kind === 'generic' ? genericToolRunDetailRuns(group.runs, t) : group.runs;
  const firstPlugin = group.runs[0]?.plugin;
  const sharedPlugin = firstPlugin && group.runs.every((run) => run.plugin?.id === firstPlugin.id)
    ? firstPlugin : undefined;
  const shellGroup = group.kind === 'shell';
  const autoOpenKey = pendingApprovalDisclosureKey(group.runs);
  const fileOperationGroup = group.kind === 'fileMutation';
  const fileOperationSummary = fileOperationGroup ? fileOperationGroupSummary(group.runs, t) : null;
  const summaryInspectionRun = group.kind === 'inspection' ? activeToolRunOrLast(group.runs) : undefined;
  const summaryInspectionKind = summaryInspectionRun ? inspectionEntryFromRun(summaryInspectionRun)?.kind : undefined;
  const fileOperationSummaryChangeCounts = fileOperationSummary?.target && isConcreteFileOperationTarget(fileOperationSummary.target)
    ? fileOperationSummary.changeCounts
    : undefined;
  const heading = (expanded: boolean) => (
    <ToolRunGroupHeading
      icon={group.kind === 'generic' && group.runs[0] ? toolRunIcon(group.runs[0]) : toolRunGroupIcon(group.kind, sharedPlugin)}
      runs={group.runs}
      status={status}
      summary={expanded
        ? mixedToolRunGroupSummary([group], 'aggregate', t)
        : { ...summary, inspectionKind: summaryInspectionKind, targetKind: group.kind, changeCounts: fileOperationSummaryChangeCounts }}
    />
  );
  if (!detailRuns.length && !nestedDetails) {
    return <div className={`chat-tool-run chat-tool-run--flat ${toolRunGroupKindClassName(group.kind)} chat-tool-run--${status}`}>
      <div className="chat-tool-run__summary">{heading(false)}</div>
    </div>;
  }
  return (
    <ToolRunDisclosure
      disclosureId={`group:${toolRunDisplayStableKey(group)}`}
      autoOpenKey={autoOpenKey}
      className={`chat-tool-run chat-tool-run--group ${toolRunGroupKindClassName(group.kind)} chat-tool-run--${status}`}
      summary={heading}
    >
      <div
        className={`chat-tool-run__body ${
          shellGroup
            ? 'chat-tool-run__body--shell-list'
            : fileOperationGroup
              ? 'chat-tool-run__body--file-operation'
              : 'chat-tool-run__body--group'
        }`}
      >
        {group.kind === 'inspection' ? (
          <>
            <InspectionTargetList runs={group.runs} />
            <ToolRunGroupApprovals runs={group.runs} onAnswerApproval={onAnswerApproval} />
          </>
        ) : fileOperationGroup ? (
          <>
            <FileOperationTargetList runs={group.runs} />
            <ToolRunGroupApprovals runs={group.runs} onAnswerApproval={onAnswerApproval} />
          </>
        ) : shellGroup ? (
          group.runs.map((run) => (
            <ToolRunDisplayPanel
              key={run.id}
              group={{ type: 'single', run }}
              onAnswerApproval={onAnswerApproval}
            />
          ))
        ) : (
          detailRuns.map((run) => {
            const pendingApproval = isPendingApprovalRun(run);
            const pendingApprovalId = pendingApproval ? run.approvalId : undefined;
            const runSummary = toolRunSummary(run, t);
            return (
              <div className="chat-tool-run__group-item" key={run.id}>
                <div className="chat-tool-run__group-title">
                  <span aria-hidden="true" className="chat-tool-run__icon chat-tool-run__detail-icon">{toolRunIcon(run)}</span>
                  <span className="chat-tool-run__title" title={run.name}>{runSummary.title}</span>
                  <ToolRunSummaryTarget kind={group.kind} target={runSummary.target} />
                </div>
                <ToolRunDetails run={run} onAnswerApproval={onAnswerApproval} pendingApprovalId={pendingApprovalId} />
              </div>
            );
          })
        )}
        {nestedDetails}
      </div>
    </ToolRunDisclosure>
  );
}

function toolRunBatchPanelNode(
  { id, groups, summaryMode, closeAfterApproval = false }: {
    id: string;
    groups: ToolRunGroup[];
    summaryMode: ToolRunSummaryMode;
    closeAfterApproval?: boolean;
  },
  children: ReactNode,
  t: Translate,
  resolveFeatureToolResult: RuntimeFeatureToolResultResolver,
): JSX.Element {
  const runs = groups.flatMap(toolRunGroupRuns);
  const firstRun = runs[0];
  const status = toolRunGroupStatus(runs);
  return (
    <ToolRunDisclosure
      disclosureId={`batch:${firstRun?.id ?? id}`}
      autoOpenKey={pendingApprovalDisclosureKey(runs)}
      closeAfterApproval={closeAfterApproval}
      lazy={closeAfterApproval}
      className={`chat-tool-run chat-tool-run--group chat-tool-run--mixed chat-tool-run--${status}`}
      summary={(expanded) => {
        const preview = expanded ? null : collapsedFeatureToolGroupPreview(resolveFeatureToolResult, runs);
        const icon = firstRun ? toolRunIcon(firstRun) : null;
        return (
          <ToolRunGroupHeading
            icon={preview ? (
              <span className="chat-tool-run__group-preview" aria-hidden="true">
                <FeatureContributionBoundary featureId={preview.featureId} resetKey={id} fallback={() => icon}>
                  <preview.View payloads={preview.payloads} />
                </FeatureContributionBoundary>
              </span>
            ) : icon}
            runs={runs}
            status={status}
            summary={mixedToolRunGroupSummary(groups, expanded ? 'aggregate' : summaryMode, t)}
          />
        );
      }}
    >
      <div className="chat-tool-run__body chat-tool-run__body--mixed-list">
        {children}
      </div>
    </ToolRunDisclosure>
  );
}

/** Expanded groups summarize all work; only collapsed groups repeat the current target. */
function ToolRunGroupHeading({ icon, runs, status, summary }: {
  icon: ReactNode;
  runs: RuntimeToolRun[];
  status: RuntimeToolRun['status'];
  summary: CompactToolRunSummary;
}) {
  const changeCounts = summary.target && isConcreteFileOperationTarget(summary.target)
    ? summary.changeCounts
    : undefined;
  return (
    <>
      <span className="chat-tool-run__icon">{icon}</span>
      <span className="chat-tool-run__summary-text">
        <span className="chat-tool-run__title" title={[...new Set(runs.map((run) => run.name))].join(', ')}>{summary.title}</span>
        <ToolRunSummaryTarget inspectionKind={summary.inspectionKind} kind={summary.targetKind} target={summary.target} />
        {changeCounts ? <ChangeCounts {...changeCounts} /> : null}
      </span>
      <ToolRunStatus status={status} summaryTitle={summary.title} />
    </>
  );
}

function renderMixedToolRunChildGroup(
  group: ToolRunGroup,
  onAnswerApproval: AnswerApprovalHandler,
): JSX.Element | null {
  const runs = toolRunGroupRuns(group);
  const kind = group.type === 'single' ? toolRunGroupKind(group.run) : group.kind;
  if (kind === 'fileMutation') {
    return (
      <div className="chat-tool-run__mixed-file-operation" key={toolRunDisplayStableKey(group)}>
        <FileOperationTargetList runs={runs} />
        <ToolRunGroupApprovals runs={runs} onAnswerApproval={onAnswerApproval} />
      </div>
    );
  }
  // Keep consecutive repetitions compressed inside a mixed batch as well.
  if (kind === 'generic' || kind === 'search') {
    return <ToolRunDisplayPanel key={toolRunDisplayStableKey(group)} group={group} onAnswerApproval={onAnswerApproval} />;
  }
  // 外层已负责聚合；单项和多项共用稳定容器，追加调用时保留已展开的详情。
  return (
    <Fragment key={toolRunDisplayStableKey(group)}>
      {runs.map((run) => (
        <ToolRunDisplayPanel
          key={run.id}
          group={{ type: 'single', run }}
          onAnswerApproval={onAnswerApproval}
        />
      ))}
    </Fragment>
  );
}

function ToolRunGroupApprovals({ runs, onAnswerApproval }: {
  runs: RuntimeToolRun[];
  onAnswerApproval: AnswerApprovalHandler;
}) {
  return runs.filter(isPendingApprovalRun).map((run) => (
    <div className="chat-tool-run__group-item" key={run.id}>
      <PermissionApprovalDetails run={run} />
      <RuntimeToolApprovalControl approvalId={run.approvalId} run={run} onAnswerApproval={onAnswerApproval} />
    </div>
  ));
}

function FlatToolRunRow({
  run,
  nestedDetails,
  summary: groupSummary,
}: {
  run: RuntimeToolRun;
  nestedDetails?: ReactNode;
  summary?: CompactToolRunSummary;
}) {
  const { t } = useI18n();
  const summary = groupSummary ?? toolRunSummary(run, t);
  const kind = toolRunGroupKind(run);
  const summaryNode = (
    <>
      <span className="chat-tool-run__icon">{toolRunIcon(run)}</span>
      <span className="chat-tool-run__summary-text">
        <span className="chat-tool-run__title" title={run.name}>{summary.title}</span>
        <ToolRunSummaryTarget
          inspectionKind={kind === 'inspection' ? inspectionEntryKind(run) : undefined}
          kind={kind}
          target={summary.target}
        />
      </span>
      <ToolRunStatus status={run.status} summaryTitle={summary.title} />
    </>
  );
  if (nestedDetails) {
    return (
      <ToolRunDisclosure
        disclosureId={`run:${run.id}`}
        className={`chat-tool-run chat-tool-run--panel ${toolRunGroupKindClassName(kind)} chat-tool-run--${run.status}`}
        summary={summaryNode}
      >
        <div className="chat-tool-run__body">{nestedDetails}</div>
      </ToolRunDisclosure>
    );
  }
  return (
    <div className={`chat-tool-run chat-tool-run--flat ${toolRunGroupKindClassName(kind)} chat-tool-run--${run.status}`}>
      <div className="chat-tool-run__summary">
        {summaryNode}
      </div>
    </div>
  );
}

function FileMutationRunRow({
  run,
  nestedDetails,
  onAnswerApproval,
}: {
  run: RuntimeToolRun;
  nestedDetails?: ReactNode;
  onAnswerApproval: AnswerApprovalHandler;
}) {
  const { t } = useI18n();
  const pendingApprovalId = isPendingApprovalRun(run) ? run.approvalId : undefined;
  const target = fileOperationTarget(run, t);
  const error = run.status === 'error' ? formatPreview(run.resultPreview ?? '') : '';
  const totals = isPreparingToolRun(run) ? null : fileOperationChangeTotals(run);
  const change = fileChangeFromToolRun(run);
  const summary = (
    <>
      <span className="chat-tool-run__icon">{toolRunIcon(run)}</span>
      <span className="chat-tool-run__summary-text">
        <span className="chat-tool-run__file-status">
          <span className="chat-tool-run__action-label">{fileOperationVerb(run, t)}</span>
          {target ? (
            <>
              <FileOperationTarget target={target} />
              <ChangeCounts additions={totals?.additions} deletions={totals?.deletions} showZero={totals?.showZero} />
            </>
          ) : null}
        </span>
      </span>
    </>
  );

  if (change?.lines.length) {
    return (
      <ToolRunDisclosure
        disclosureId={`run:${run.id}`}
        autoOpenKey={pendingApprovalDisclosureKey([run])}
        className={`chat-tool-run chat-tool-run--panel ${toolRunGroupKindClassName('fileMutation')} chat-tool-run--${run.status}`}
        lazy
        summary={summary}
      >
        <div className="chat-tool-run__body chat-tool-run__body--file-diff">
          <RuntimeFileDiffPreview change={change} />
          <RuntimeToolApprovalControl
            approvalId={pendingApprovalId}
            run={run}
            onAnswerApproval={onAnswerApproval}
          />
          {error ? <div className="chat-tool-run__file-error">{error}</div> : null}
          {nestedDetails}
        </div>
      </ToolRunDisclosure>
    );
  }

  if (nestedDetails) {
    return (
      <ToolRunDisclosure
        disclosureId={`run:${run.id}`}
        autoOpenKey={pendingApprovalDisclosureKey([run])}
        className={`chat-tool-run chat-tool-run--panel ${toolRunGroupKindClassName('fileMutation')} chat-tool-run--${run.status}`}
        summary={summary}
      >
        <div className="chat-tool-run__body">
          <RuntimeToolApprovalControl
            approvalId={pendingApprovalId}
            run={run}
            onAnswerApproval={onAnswerApproval}
          />
          {error ? <div className="chat-tool-run__file-error">{error}</div> : null}
          {nestedDetails}
        </div>
      </ToolRunDisclosure>
    );
  }

  return (
    <div className={`chat-tool-run chat-tool-run--flat ${toolRunGroupKindClassName('fileMutation')} chat-tool-run--${run.status}`}>
      <div className="chat-tool-run__summary">
        {summary}
      </div>
      <RuntimeToolApprovalControl
        approvalId={pendingApprovalId}
        run={run}
        onAnswerApproval={onAnswerApproval}
      />
      {error ? <div className="chat-tool-run__file-error">{error}</div> : null}
    </div>
  );
}

function InspectionTargetList({ runs }: { runs: RuntimeToolRun[] }) {
  const { t } = useI18n();
  const entries = inspectionEntries(runs);
  const activeLabels = new Map(runs.filter(isActiveRuntimeToolRun).flatMap((run) => {
    const entry = inspectionEntryFromRun(run);
    return entry ? [[`${entry.kind}:${entry.target}`, toolRunSummary(run, t).title] as const] : [];
  }));
  if (!entries.length) return null;
  return (
    <ul className="chat-tool-run__inspection-list">
      {entries.map((entry) => (
        <li className="chat-tool-run__inspection-item" key={`${entry.kind}:${entry.target}`}>
          <span aria-hidden="true" className="chat-tool-run__icon chat-tool-run__detail-icon">
            {inspectionEntryIcon(entry.kind)}
          </span>
          <span className="chat-tool-run__action-label">{activeLabels.get(`${entry.kind}:${entry.target}`) ?? inspectionEntryLabel(entry.kind, t)}</span>
          <InspectionTarget className="chat-tool-run__file-list-target" entry={entry} />
        </li>
      ))}
    </ul>
  );
}

function FileOperationTargetList({ runs }: { runs: RuntimeToolRun[] }) {
  const { t } = useI18n();
  const entries = fileOperationEntries(runs, { appliedOnlyWhenCompletedMutation: true });
  const stableEntriesByPath = new Map(fileOperationStableChangeEntries(runs)
    .map((entry) => [normalizeFileOperationPath(entry.path), entry]));
  const changesByPath = fileChangesByPath(runs);
  if (!entries.length) return null;
  return (
    <ul className="chat-tool-run__inspection-list chat-tool-run__file-operation-list">
      {entries.map((entry) => {
        const change = changesByPath.get(normalizeFileOperationPath(entry.path));
        const stableEntry = stableEntriesByPath.get(normalizeFileOperationPath(entry.path));
        const summary = (
          <>
            <span aria-hidden="true" className="chat-tool-run__icon chat-tool-run__detail-icon">
              {toolRunKindIcon('fileMutation')}
            </span>
            <span className="chat-tool-run__action-label">{fileOperationActionLabel(entry.action, t)}</span>
            <WorkspaceFileLink
              className="chat-tool-run__file-list-target"
              filePath={entry.path}
              linkKind="workspace-tool"
              onClick={change?.lines.length ? (event) => event.stopPropagation() : undefined}
            >
              {pathBaseName(entry.path, t)}
            </WorkspaceFileLink>
            <ChangeCounts
              additions={stableEntry?.additions}
              deletions={stableEntry?.deletions}
              showZero={stableEntry?.showZeroChangeCounts}
            />
          </>
        );
        return change?.lines.length ? (
          <li className="chat-file-diff__item" key={`${entry.action}:${entry.path}`}>
            <RuntimeFileDiffDisclosure disclosureId={`diff:${runs[0].id}:${entry.action}:${entry.path}`} change={change} summary={summary} />
          </li>
        ) : (
          <li className="chat-tool-run__inspection-item" key={`${entry.action}:${entry.path}`}>
            {summary}
          </li>
        );
      })}
    </ul>
  );
}

function fileChangesByPath(runs: RuntimeToolRun[]): Map<string, RuntimeFileChange> {
  const changes = new Map<string, RuntimeFileChange>();
  for (const run of runs) {
    for (const change of fileChangesFromToolRun(run)) {
      changes.set(normalizeFileOperationPath(change.path), change);
    }
  }
  return changes;
}

function ToolRunDetails({
  run,
  onAnswerApproval,
  pendingApprovalId,
}: {
  run: RuntimeToolRun;
  onAnswerApproval: AnswerApprovalHandler;
  pendingApprovalId?: string;
}) {
  const { t } = useI18n();
  const execPolicySummary = execPolicyApprovalSummary(run);
  const permissionDetails = <PermissionApprovalDetails run={run} />;
  const networkSummary = networkApprovalSummary(run);
  const approvalActions = run.userInput && pendingApprovalId
    ? <RuntimeUserInputActions approvalId={pendingApprovalId} run={run} onAnswerApproval={onAnswerApproval} />
    : run.elicitation && pendingApprovalId
      ? <McpElicitationActions approvalId={pendingApprovalId} run={run} onAnswerApproval={onAnswerApproval} />
      : (
          <RuntimeToolApprovalControl
            approvalId={pendingApprovalId}
            run={run}
            onAnswerApproval={onAnswerApproval}
          />
        );
  if (isShellRun(run)) {
    return (
      <>
        <ShellTerminalResult run={run} />
        {execPolicySummary ? <ToolPreview label={t('toolRun.preview.execPolicy')} value={execPolicySummary} /> : null}
        {networkSummary ? <ToolPreview label={t('toolRun.preview.network')} value={networkSummary} /> : null}
        {permissionDetails}
        {approvalActions}
      </>
    );
  }
  if (toolRunGroupKind(run) === 'inspection') {
    return (
      <>
        {execPolicySummary ? <ToolPreview label={t('toolRun.preview.execPolicy')} value={execPolicySummary} /> : null}
        {networkSummary ? <ToolPreview label={t('toolRun.preview.network')} value={networkSummary} /> : null}
        {permissionDetails}
        {approvalActions}
      </>
    );
  }
  if (isFileOperationRun(run)) {
    const changes = fileChangesFromToolRun(run);
    const singleChange = changes.length === 1 ? changes[0] : undefined;
    return (
      <>
        {changes.length > 1
          ? <FileOperationTargetList runs={[run]} />
          : singleChange?.lines.length
            ? <RuntimeFileDiffPreview change={singleChange} />
            : null}
        {run.status === 'error' && run.resultPreview ? <div className="chat-tool-run__file-error">{formatPreview(run.resultPreview)}</div> : null}
        {execPolicySummary ? <ToolPreview label={t('toolRun.preview.execPolicy')} value={execPolicySummary} /> : null}
        {networkSummary ? <ToolPreview label={t('toolRun.preview.network')} value={networkSummary} /> : null}
        {permissionDetails}
        {approvalActions}
      </>
    );
  }
  const diagnostic = displayedGenericToolRunDiagnostic(run, t);
  return (
    <>
      {execPolicySummary ? <ToolPreview label={t('toolRun.preview.execPolicy')} value={execPolicySummary} /> : null}
      {networkSummary ? <ToolPreview label={t('toolRun.preview.network')} value={networkSummary} /> : null}
      {permissionDetails}
      {diagnostic ? <ToolPreview label={t(run.status === 'cancelled'
        ? 'toolRun.preview.cancelled'
        : run.status === 'rejected'
          ? 'toolRun.preview.rejected'
          : 'toolRun.preview.error')} value={diagnostic} /> : null}
      {approvalActions}
    </>
  );
}

export {
  FileChangesSummaryCard,
} from './RuntimeFileChangesSummaryCard.js';
export {
  groupToolRuns,
  toolRunDisplayStableKey,
} from './RuntimeToolRunPresentation.js';
