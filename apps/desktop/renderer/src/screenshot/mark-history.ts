import type { Mark } from './marks.js';

type Edit = { index: number; before: Mark | null; after: Mark | null };

export class MarkHistory {
  readonly marks: Mark[] = [];
  private readonly edits: Edit[] = [];
  private position = 0;

  get canUndo() { return this.position > 0; }
  get canRedo() { return this.position < this.edits.length; }
  get hasEdits() { return this.edits.length > 0; }

  // Keep the paint index so undoing a deletion or move restores the original stacking order.
  replace(before: Mark | null, after: Mark | null) {
    const index = before ? this.marks.indexOf(before) : this.marks.length;
    if (index < 0 || before === after) return;
    this.edits.splice(this.position, this.edits.length - this.position, { index, before, after });
    this.position++;
    this.apply(index, before, after);
  }

  undo() {
    if (!this.canUndo) return;
    const { index, before, after } = this.edits[--this.position];
    this.apply(index, after, before);
  }

  redo() {
    if (!this.canRedo) return;
    const { index, before, after } = this.edits[this.position++];
    this.apply(index, before, after);
  }

  private apply(index: number, previous: Mark | null, next: Mark | null) {
    if (next) this.marks.splice(index, previous ? 1 : 0, next);
    else this.marks.splice(index, 1);
  }
}
