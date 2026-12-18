import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { applyDesignEdits } from '../../contracts/apply-design-edits.js';
import { maxDesignTaskEdits } from '../../contracts/design-task.js';
import { isDesignPrototypeBoard, parseDesignEdit, type DesignEdit } from '../../contracts/document.js';
import type { DesignCommandContext, DesignCommandPlan } from '../agent/design-command.js';
import { designCandidate } from '../agent/design-edit-preflight.js';
import { planDesignLayerInsertion } from '../agent/design-insert-layers.js';
import { duplicateDesignLayers } from '../design-canvas-edits.js';
import { unionBounds } from '../design-geometry.js';

function copyAlternatives(view: DesignCommandContext, base: string, fields: Record<string, unknown>) {
  const { names } = fields;
  if (Object.keys(fields).length !== 1 || !Array.isArray(names) || !names.length || names.length > 63
    || names.some((name) => typeof name !== 'string' || !name.trim())) {
    throw new Error('Supply fields.names with one name per new option.');
  }
  const edits: DesignEdit[] = [];
  const ids: string[] = [];
  for (const name of names) {
    const copy = duplicateDesignLayers(view.document, view.scene, [base]);
    ids.push(copy.copies[0]);
    for (const edit of copy.edits) {
      // Append the new roots together instead of interleaving them with the existing options.
      if (edit.kind !== 'insert') continue;
      edits.push(edit.parentId === null ? { ...edit, node: { ...edit.node, name: name.trim() } } : edit);
    }
    if (edits.length >= maxDesignTaskEdits) throw new Error('Too many layers. Create fewer variations at a time.');
  }
  return { ids, edits };
}

export async function planDesignAlternatives(view: DesignCommandContext, ids: readonly string[], fields: Record<string, unknown>,
  translate: RendererTranslate, signal: AbortSignal): Promise<DesignCommandPlan> {
  if (ids.some((id) => !view.scene[id].visible || view.scene[id].locked
    || view.scene[id].parentId !== null || !isDesignPrototypeBoard(view.document.nodes[id]))) {
    throw new Error('Choose visible, editable top-level boards.');
  }
  if (ids.length > 1) {
    if (Object.keys(fields).length) throw new Error('To group existing boards, omit fields.');
    return { ids, edits: [parseDesignEdit({ kind: 'addAlternatives', boardIds: ids })] };
  }
  if (!ids.length && !Array.isArray(fields.layers)) throw new Error('Supply fields.layers with named artboards.');
  const plan = ids.length ? copyAlternatives(view, ids[0], fields) : await planDesignLayerInsertion(fields, null, translate, signal);
  const group = parseDesignEdit({ kind: 'addAlternatives', boardIds: [...ids, ...plan.ids], extend: ids.length === 1 });
  // Solve the new trees first. A frame sized to its content can differ from its authored width.
  const draft = applyDesignEdits(view.document, [...plan.edits, group]);
  const { scene } = designCandidate(view, draft);
  const occupied = unionBounds(view.document.rootIds.map((id) => view.scene[id].paintBounds));
  const gap = 96;
  let left = occupied ? occupied.x + occupied.width + gap : 0;
  const top = ids.length ? view.scene[ids[0]].paintBounds.y : occupied?.y ?? 0;
  const edits = plan.edits.map((edit) => {
    if (edit.kind !== 'insert' || edit.parentId !== null) return edit;
    const { node, nodeId } = edit;
    const { paintBounds, visible, locked } = scene[nodeId];
    if (!visible || locked || !node.name?.trim() || node.variableIds?.x || node.variableIds?.y) {
      throw new Error('Use visible, editable named artboards with unbound x and y for automatic placement.');
    }
    const x = node.x + left - paintBounds.x;
    const y = node.y + top - paintBounds.y;
    left += paintBounds.width + gap;
    return { ...edit, node: { ...node, x, y } };
  });
  return { ...plan, edits: [...edits, group] };
}
