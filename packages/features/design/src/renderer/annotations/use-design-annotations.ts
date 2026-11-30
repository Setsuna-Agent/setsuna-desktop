import { useState } from 'react';
import type { DesignAnnotation, DesignAnnotationAnchor, DesignAnnotationEdit, DesignAnnotationSize } from '../../contracts/design-annotations.js';
import type { DesignDocument } from '../../contracts/index.js';
import type { Point } from '../design-geometry.js';
import type { DesignScene } from '../design-layout.js';
import type { DesignTextSubmitTrigger } from '../text/use-design-text-submission.js';
import { defaultDesignAnnotationTarget, designAnnotationAnchor, designAnnotationBounds, designAnnotationSize,
  type DesignAnnotationTool } from './design-annotation-placement.js';
import { designNoteTextChange } from './design-note-text.js';

export type DesignNoteDraft = Readonly<{
  id: string; anchor: DesignAnnotationAnchor; canvasPoint: Point; size: DesignAnnotationSize; original?: string; conflictingText?: string;
}> & Pick<Extract<DesignAnnotation, { kind: 'note' }>, 'target' | 'color' | 'style' | 'typography' | 'leader'>;

export function useDesignAnnotations({ document, scene, commit, onSelect, onPlaceNote, onConflict, restoreDraftFocus }: Readonly<{
  document: DesignDocument;
  scene: DesignScene;
  commit(edit: DesignAnnotationEdit): Promise<boolean>;
  onSelect(): void;
  onPlaceNote(): void;
  onConflict(): void;
  restoreDraftFocus(id: string): void;
}>) {
  const [visible, setVisible] = useState(true);
  const [draft, setDraft] = useState<DesignNoteDraft>();

  function place(tool: DesignAnnotationTool, point: Point, start?: Point) {
    if (draft && (tool === 'note' || tool === 'callout')) return;
    const annotationId = crypto.randomUUID();
    setVisible(true);
    onSelect();
    if (tool === 'number') {
      const anchor = designAnnotationAnchor(document, scene, point);
      void commit({ kind: 'addAnnotation', annotationId, anchor, content: { kind: 'number' } });
      return;
    }
    const { x, y, width, height } = designAnnotationBounds(tool, point, start);
    const anchor = designAnnotationAnchor(document, scene, { x, y });
    const size = { width, height };
    if (tool === 'highlight') {
      void commit({ kind: 'addAnnotation', annotationId, anchor, content: { kind: 'highlight', size } });
      return;
    }
    const target = tool === 'callout' ? defaultDesignAnnotationTarget(anchor, size, scene) : undefined;
    setDraft({ id: annotationId, anchor, canvasPoint: { x, y }, size, target, leader: target ? { mode: 'tail' } : undefined });
    onPlaceNote();
  }

  function edit(note: Extract<DesignAnnotation, { kind: 'note' }>, canvasPoint: Point) {
    setDraft({ id: note.id, anchor: note.anchor, canvasPoint, size: designAnnotationSize(note), target: note.target,
      original: note.text, color: note.color, style: note.style, typography: note.typography, leader: note.leader });
  }

  function close() {
    if (draft) restoreDraftFocus(draft.id);
    setDraft((current) => current === draft ? undefined : current);
  }

  async function save(text: string, trigger: DesignTextSubmitTrigger) {
    if (!draft) return true;
    const { id: annotationId, anchor, original, size, target, leader } = draft;
    if (original === undefined) {
      if (!await commit({ kind: 'addAnnotation', annotationId, anchor, content: { kind: 'note', text, size, target, leader } })) return false;
    } else {
      const latest = document.annotations?.find(({ id }) => id === annotationId);
      const latestText = latest?.kind === 'note' ? latest.text : undefined;
      const change = designNoteTextChange(text, original, latestText, trigger, draft.conflictingText);
      if (change === 'conflict') {
        setDraft({ ...draft, conflictingText: latestText });
        onConflict();
        return false;
      }
      if (change === 'save' && !await commit({ kind: 'updateAnnotation', annotationId, text })) return false;
    }
    close();
    return true;
  }

  function move(annotationId: string, point: Point) {
    void commit({ kind: 'updateAnnotation', annotationId, anchor: designAnnotationAnchor(document, scene, point) });
  }

  function remove(annotationId: string) {
    void commit({ kind: 'removeAnnotation', annotationId });
  }

  function resize(annotationId: string, size: DesignAnnotationSize) {
    void commit({ kind: 'updateAnnotation', annotationId, size });
  }

  function moveTarget(annotationId: string, point: Point) {
    void commit({ kind: 'updateAnnotation', annotationId, target: designAnnotationAnchor(document, scene, point) });
  }

  function moveBend(annotationId: string, bend: Point) {
    void commit({ kind: 'updateAnnotation', annotationId, leader: { bend } });
  }

  return { visible, setVisible, draft, place, edit, close, save, move, resize, moveTarget, moveBend, remove };
}
