import { applyDesignEdits, applyDesignOperations } from '../../../contracts/apply-design-edits.js';
import { designLayerRefs, maxDesignTaskEdits, type DesignTrialReplay } from '../../../contracts/design-task.js';
import type { DesignCommandContext, DesignCommandPlan } from '../design-command.js';
import type { TaskPlan } from '../design-edit-plan.js';

// A paint-only snapshot. Never retain the editor, run scripts or publish it as the saved document.
export type DesignTrialPreview = Required<Pick<DesignCommandContext, 'projected' | 'scene' | 'scriptResults'>> & {
  revision: string; fitIds?: readonly string[];
};

export function trialPreview({ projected, scene, scriptResults }: DesignCommandContext, revision: string): DesignTrialPreview {
  return { revision, projected, scene, scriptResults: scriptResults ?? new Map() };
}

type ReadyPlan = Exclude<DesignCommandPlan, { blocked: unknown }>;
export type EditorTrial = {
  id: string; revision: string; plan: ReadyPlan; batchDocument: DesignCommandContext['document']; operationCount: number;
};

export function replayEditorTrial(id: string, view: DesignCommandContext, replay: DesignTrialReplay): EditorTrial {
  const { revision, edits, operationSizes, ids } = replay;
  const batchDocument = applyDesignOperations(view.document, edits, operationSizes);
  return { id, revision, batchDocument, operationCount: operationSizes.length,
    plan: { edits, refs: replay.refs, ids: ids.filter(key => Object.hasOwn(batchDocument.nodes, key)) } };
}

export function extendEditorTrial(id: string, revision: string, view: DesignCommandContext, plan: ReadyPlan,
  step: TaskPlan, prior?: EditorTrial): EditorTrial {
  const operationCount = (prior?.operationCount ?? 0) + (step.operations?.length ?? 1);
  if (operationCount > 64 || (prior?.plan.edits.length ?? 0) + plan.edits.length > maxDesignTaskEdits) {
    throw new Error('Trial too large. Commit the previous trial or start a smaller batch.');
  }
  const batchDocument = step.batchDocument ?? applyDesignEdits(view.document, plan.edits);
  // Keep authored data, never a captured editor view. Every read uses current resources and a fresh projection.
  if (prior) {
    const ids = [...new Set([...plan.ids, ...prior.plan.ids])].filter(id => Object.hasOwn(batchDocument.nodes, id));
    const warnings = [...new Set([...(prior.plan.warnings ?? []), ...(plan.warnings ?? [])])];
    const refs = designLayerRefs([...Object.entries(prior.plan.refs ?? {}), ...Object.entries(plan.refs ?? {})], batchDocument.nodes);
    plan = { ids, warnings, refs, edits: [...prior.plan.edits, ...plan.edits] };
  }
  return { id, revision, operationCount, batchDocument, plan };
}

export function trialRoots(roots: ReadonlySet<string> | undefined, trial?: EditorTrial) {
  if (!roots || !trial) return roots;
  const extended = new Set(roots);
  for (const edit of trial.plan.edits) if (edit.kind === 'insert' || edit.kind === 'reparent') extended.add(edit.nodeId);
  return extended;
}
