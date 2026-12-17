import type { DesignScene } from '../../design-layout.js';
import { reportBounds } from '../design-report-geometry.js';

export function layoutSample(scene: DesignScene, ids: readonly string[]) {
  const positions = new Map<string, string>();
  for (const id of ids.slice(0, 64)) {
    const box = scene[id];
    if (box) positions.set(id, JSON.stringify([box.parentId, reportBounds(box)]));
  }
  return positions;
}

// Advice is private to this participant. Sample solved geometry only and never retain a scene or draft.
export class DesignLayoutActivity {
  private revision?: string;
  private readonly inspections: string[] = [];
  private readonly positions: Map<string, string>[] = [];
  private noChange?: string;

  reset(revision?: string) {
    this.revision = revision;
    this.inspections.length = this.positions.length = 0;
    this.noChange = undefined;
  }

  inspect(revision: string, args: Record<string, unknown>) {
    if (this.revision !== revision) this.reset(revision);
    if (args.mode !== 'index' && args.mode !== 'layers' && args.mode !== undefined) return;
    if (Array.isArray(args.ids) && !args.ids.length && args.scope === undefined) return;
    const key = JSON.stringify(args);
    if (key.length > 8192) return;
    const repeated = this.inspections.includes(key);
    this.inspections.push(key);
    if (this.inspections.length > 8) this.inspections.shift();
    if (repeated) return { code: 'REPEATED_INSPECTION', message: 'Same query and revision. Reuse IDs and feedback, or narrow the next read with ids, name or maxDepth.' };
  }

  saved(base: string, revision: string, before: Map<string, string>, scene: DesignScene) {
    if (this.revision !== base) this.reset(base);
    if (base === revision) {
      const key = JSON.stringify([...before.keys()]);
      const repeated = before.size && this.noChange === key;
      this.noChange = key;
      if (repeated) return { code: 'REPEATED_NO_CHANGE', message: 'These targets are unchanged again. Check the existing values, layout owner and sizing modes before another write.' };
      return;
    }
    this.revision = revision;
    this.inspections.length = 0;
    this.noChange = undefined;
    const returned: string[] = [];
    const after = layoutSample(scene, [...before.keys()]);
    for (const [id, position] of before) {
      const next = after.get(id);
      if (!next || next === position) before.delete(id);
      else if (this.positions.some(sample => sample.get(id) === next)) returned.push(id);
    }
    this.positions.push(before);
    if (this.positions.length > 8) this.positions.shift();
    if (returned.length) return { code: 'LAYOUT_OSCILLATION', ids: returned.slice(0, 8),
      message: 'Solved positions or sizes returned to earlier values. Check coordinateSpace, flow and parent content. Refine a dryRun with trialId before saving again.' };
  }
}
