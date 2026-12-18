import { FeatureOperationFailure } from '@setsuna-desktop/feature-core/operation';
import type { DesignChatTurn, DesignDocument, DesignTurnHistory, DesignTurnSummary, NavigateDesignHistoryInput } from '../contracts/index.js';
import { designChangeCounts } from '../contracts/inspection/document-diff.js';

export const historyDepth = 32;
type Step = Readonly<{ before: DesignDocument; after: DesignDocument; summary?: DesignTurnSummary }>;
export type DesignHistory = {
  revision: string;
  document: DesignDocument;
  recent: readonly Pick<DesignHistory, 'revision' | 'document'>[];
  undo: readonly Step[];
  redo: readonly Step[];
};

function belongsTo(step: Step | undefined, turn: DesignChatTurn) {
  return step?.summary?.threadId === turn.threadId && step.summary.turnId === turn.turnId;
}

export function recordDesignEdit(state: DesignHistory, document: DesignDocument, turn?: DesignChatTurn) {
  const undo = [...state.undo];
  let start = undo.length;
  if (turn) while (start && belongsTo(undo[start - 1], turn)) start--;
  const before = undo[start]?.before ?? state.document;
  const summary = turn && { ...turn, ...designChangeCounts(before, document) };
  undo.push({ before: state.document, after: document, summary });
  if (undo.length > historyDepth) {
    // Keep the original baseline when the limit cuts through a long turn.
    const oldest = undo.shift()!;
    if (oldest.summary && belongsTo(undo[0], oldest.summary)) undo[0] = { ...undo[0], before: oldest.before };
  }
  return { document, undo, redo: [] };
}

type TurnRange = { start: number; end: number; change: DesignTurnHistory };

function turnRanges({ undo, redo }: DesignHistory) {
  const ranges = new Map<string, TurnRange>();
  const steps = [...undo, ...[...redo].reverse()];
  for (let start = 0; start < steps.length;) {
    const summary = steps[start].summary;
    if (!summary) { start++; continue; }
    let end = start + 1;
    while (end < steps.length && belongsTo(steps[end], summary)) end++;
    const key = JSON.stringify([summary.threadId, summary.turnId]);
    // Never cross a manual save or another conversation, even if an agent resumed afterwards.
    const available = start <= undo.length && undo.length <= end && !ranges.has(key);
    const direction = start < undo.length ? 'undo' : 'redo';
    ranges.set(key, { start, end, change: { ...steps[end - 1].summary!, direction, available } });
    start = end;
  }
  return [...ranges.values()];
}

export function designTurnHistory(state: DesignHistory) {
  return turnRanges(state).map(({ change }) => change);
}

export function navigateHistory(state: DesignHistory, { turn, direction }: NavigateDesignHistoryInput) {
  const undoing = direction === 'undo';
  const from = state[direction];
  let count = 1;
  if (turn) {
    const range = turnRanges(state).find(({ change }) => change.threadId === turn.threadId && change.turnId === turn.turnId);
    if (!range?.change.available || range.change.direction !== direction) throw new FeatureOperationFailure({
      code: 'REVISION_CONFLICT', message: 'The design turn is no longer current.', retryable: true,
    });
    count = undoing ? state.undo.length - range.start : range.end - state.undo.length;
  }
  if (!from.length) return;
  // Toolbar navigation moves one command. A chat action moves the whole range with one disk replacement.
  const moved = from.slice(-count).reverse();
  return undoing
    ? { document: moved.at(-1)!.before, undo: from.slice(0, -count), redo: [...state.redo, ...moved] }
    : { document: moved.at(-1)!.after, undo: [...state.undo, ...moved], redo: from.slice(0, -count) };
}
