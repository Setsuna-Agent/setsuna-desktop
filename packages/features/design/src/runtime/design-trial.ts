import { designTaskRecord, maxDesignTaskEdits, stagesDesignTrial, type DesignTrialReplay, type DesignTaskResult, type DesignToolName } from '../contracts/design-task.js';
import { designOperationScope } from './design-task-scope.js';

type Plan = NonNullable<DesignTaskResult['plan']>;
type Args = Record<string, unknown>;
export type DesignTrial = DesignTrialReplay & { id: string; scopes: ReturnType<typeof designOperationScope>[] };

// Keep the complete mapping in the trial/checkpoint. A compact continuation only needs cache changes.
export function trialRefReceipt(refs: DesignTrial['refs'], previous?: DesignTrial) {
  const current = Object.entries(refs ?? {});
  const refCount = current.length;
  if (!previous) return { refs, refCount };
  const added = current.filter(([key, id]) => previous.refs?.[key] !== id);
  const removed = Object.keys(previous.refs ?? {}).filter(key => !refs || !Object.hasOwn(refs, key));
  return { refs: Object.fromEntries(added), refCount, removedRefs: removed.length ? removed : undefined };
}

export function requestedTrial(trial: DesignTrial | undefined, name: DesignToolName, args: Args) {
  const control = name === 'design_edit' && (args.action === 'commitTrial' || args.action === 'discardTrial' || args.action === 'restoreTrial');
  if (!control && args.trialId === undefined) return;
  if (!trial || args.trialId !== trial.id) throw new Error('Unknown or expired trialId. Inspect with mode:"index", ids:[] to find an active or recoverable trial before restarting.');
  if (control) {
    const keys = args.action === 'commitTrial' ? ['includeDiff', 'feedbackIds'] : [];
    if (Object.keys(args).some(key => !['revision', 'action', 'trialId', 'responseMode', 'includeRefs', ...keys].includes(key))) {
      throw new Error('Use only revision and trialId to commit, restore or discard a trial. Refine with a separate dryRun.');
    }
  } else if (name === 'design_edit' ? !stagesDesignTrial(args) : !(name === 'design_view' && args.action === 'fit')
    && !['design_inspect', 'design_preview', 'design_measure_text'].includes(name)) {
    throw new Error('Use trialId with inspect, preview, fit, measure, a batchable dryRun, commitTrial or discardTrial.');
  }
  if (name === 'design_edit' && args.revision !== trial.revision) throw new Error('Use the original trial revision or restart with a new dryRun.');
  if (args.changesOnly !== undefined || args.baseRevision !== undefined) throw new Error('Revision comparisons require saved drafts.');
  return trial;
}

// The editor sends only the new operations. Reuse the exact previously validated edits and
// per-operation permissions on the runtime side, then recheck the entire sequence on the saved base.
export function extendDesignTrial(id: string, args: Args, plan: Plan, prior?: DesignTrial): DesignTrial {
  if (args.action === 'commitTrial' || args.action === 'restoreTrial') {
    if (!prior || plan.edits.length || plan.operationSizes) throw new Error('Unexpected changes to a saved trial plan.');
    return args.action === 'restoreTrial' ? { ...prior, id } : prior;
  }
  const batch = args.action === 'batch';
  const requests = batch ? designTaskRecord(args.fields).operations : [args];
  const sizes = batch ? plan.operationSizes : [plan.edits.length];
  if (!Array.isArray(requests) || !requests.length || requests.length !== sizes?.length || (!batch && plan.operationSizes)
    || sizes.reduce((total, size) => total + size, 0) !== plan.edits.length) throw new Error('Unexpected design operation boundaries.');
  if ((prior?.scopes.length ?? 0) + requests.length > 64 || (prior?.edits.length ?? 0) + plan.edits.length > maxDesignTaskEdits) {
    throw new Error('Trial too large. Commit the previous trial or start a smaller batch.');
  }
  const edits = prior ? [...prior.edits, ...plan.edits] : plan.edits;
  // The editor returns surviving refs for the whole candidate, even though it sends only the new edits.
  if (plan.refs) {
    const inserted = new Set(edits.flatMap(edit => edit.kind === 'insert' ? [edit.nodeId] : []));
    if (Object.values(plan.refs).some(id => !inserted.has(id))) throw new Error('Layer refs must identify inserted layers.');
  }
  return { id, refs: plan.refs, ids: plan.ids ?? [], revision: plan.revision, edits,
    operationSizes: [...(prior?.operationSizes ?? []), ...sizes],
    scopes: [...(prior?.scopes ?? []), ...requests.map(item => designOperationScope(designTaskRecord(item)))] };
}
