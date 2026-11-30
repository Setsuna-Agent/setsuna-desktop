import { parseDesignAnnotationAnchor } from '../../contracts/design-annotations.js';
import { isDesignPrototypeBoard, parseDesignEdit } from '../../contracts/document.js';
import { designAnnotationAnchor } from '../annotations/design-annotation-placement.js';
import { toLocal } from '../design-geometry.js';
import { designPrototypeBoardFor } from '../prototype/design-prototype.js';
import type { DesignCommandContext } from './design-command.js';

const noteFields = new Set(['text', 'anchor', 'size', 'color', 'style', 'typography', 'target', 'leader']);

export function planDesignNote({ document, scene }: Pick<DesignCommandContext, 'document' | 'scene'>, ids: readonly string[], fields: Record<string, unknown>) {
  const unknown = Object.keys(fields).filter((key) => !noteFields.has(key));
  if (unknown.length) throw new Error('Unknown note fields: ' + unknown.join(', '));

  const layerId = ids.find((id) => scene[id]?.visible) ?? ids[0];
  const box = layerId ? scene[layerId]?.paintBounds : undefined;
  const point = box ? { x: box.x + box.width + 24, y: box.y } : { x: 0, y: 0 };
  const boardId = designPrototypeBoardFor(layerId ?? null, scene);
  // Keep the note associated with its board even when it is placed beside it.
  const defaultAnchor = boardId && isDesignPrototypeBoard(document.nodes[boardId]) ? { ...toLocal(scene[boardId], point), frameId: boardId } : point;
  function place(value: unknown) {
    const anchor = parseDesignAnnotationAnchor(value);
    return anchor.frameId ? anchor : designAnnotationAnchor(document, scene, anchor);
  }
  const { anchor, target, ...note } = fields;
  const edit = parseDesignEdit({ kind: 'addAnnotation', annotationId: crypto.randomUUID(),
    anchor: anchor === undefined ? defaultAnchor : place(anchor),
    content: { ...note, kind: 'note', target: target === undefined ? undefined : place(target) } });
  return { ids: layerId ? [layerId] : [], edits: [edit] };
}
