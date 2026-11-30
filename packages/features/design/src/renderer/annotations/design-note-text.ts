import type { DesignTextSubmitTrigger } from '../text/use-design-text-submission.js';

export type DesignNoteTextDraft = Readonly<{ original: string; text: string; conflictingText?: string }>;
export type DesignNoteTextFieldState = Readonly<{
  draft?: DesignNoteTextDraft;
  update(change: (current: DesignNoteTextDraft | undefined) => DesignNoteTextDraft | undefined): void;
}>;

export function designNoteTextChange(text: string, original: string, latest: string | undefined,
  trigger: DesignTextSubmitTrigger, conflictingText?: string) {
  if (text === original || text === latest) return 'unchanged';
  // A watcher may refresh this note mid-edit. Replacing that text requires an explicit retry after the conflict.
  if (latest === undefined || (latest !== original && (trigger === 'blur' || conflictingText !== latest))) return 'conflict';
  return 'save';
}
