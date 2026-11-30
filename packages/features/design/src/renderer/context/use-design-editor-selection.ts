import { useCallback, useMemo, useState, type SetStateAction } from 'react';
import type { DesignAnnotationUpdate } from '../../contracts/design-annotations.js';
import type { DesignDocument } from '../../contracts/index.js';
import type { DesignNoteTextDraft, DesignNoteTextFieldState } from '../annotations/design-note-text.js';

const noLayers: readonly string[] = [];
type Selection = Readonly<{ kind: 'layers'; ids: readonly string[] }> | Readonly<{ kind: 'annotation'; id: string }>;

export function useDesignEditorSelection(document: DesignDocument, revision: string, clearWebMode: () => void) {
  const [selection, setSelection] = useState<Selection>({ kind: 'layers', ids: noLayers });
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  // A blur save can fail after selection has moved to another inspector.
  const [noteDrafts, setNoteDrafts] = useState<ReadonlyMap<string, DesignNoteTextDraft>>(() => new Map());
  const [preview, setPreview] = useState<Readonly<{ id: string; patch: DesignAnnotationUpdate; owner: string; revision: string }>>();
  const layerIds = selection.kind === 'layers' ? selection.ids : noLayers;
  const selectedIds = useMemo(() => {
    const existing = layerIds.filter((id) => Object.hasOwn(document.nodes, id));
    return existing.length === layerIds.length ? layerIds : existing;
  }, [document.nodes, layerIds]);
  const annotation = selection.kind === 'annotation' ? document.annotations?.find(({ id }) => id === selection.id) : undefined;
  const noteText: DesignNoteTextFieldState = {
    draft: annotation ? noteDrafts.get(annotation.id) : undefined,
    update(change) {
      if (!annotation) return;
      setNoteDrafts((current) => {
        const previous = current.get(annotation.id);
        const next = change(previous);
        if (next === previous) return current;
        const drafts = new Map(current);
        if (next) drafts.set(annotation.id, next);
        else drafts.delete(annotation.id);
        return drafts;
      });
    },
  };

  const selectLayers = useCallback((next: SetStateAction<readonly string[]>) => {
    setSelection((current) => ({
      kind: 'layers', ids: typeof next === 'function' ? next(current.kind === 'layers' ? current.ids : noLayers) : next,
    }));
    clearWebMode();
    setInspectorCollapsed(false);
    setPreview(undefined);
  }, [clearWebMode]);

  const selectAnnotation = useCallback((id: string | undefined) => {
    setSelection(id === undefined ? { kind: 'layers', ids: noLayers } : { kind: 'annotation', id });
    clearWebMode();
    setInspectorCollapsed(false);
    setPreview(undefined);
  }, [clearWebMode]);

  return {
    selectedIds, selectLayers, annotation, selectAnnotation, noteText, inspectorCollapsed, setInspectorCollapsed,
    annotationPreview: preview && preview.revision === revision && preview.id === annotation?.id ? preview.patch : undefined,
    previewAnnotation(patch: DesignAnnotationUpdate | undefined, owner: string) {
      if (!annotation) return;
      const id = annotation.id;
      setPreview((current) => patch ? { id, revision, owner, patch }
        : current?.owner === owner && current.id === id && current.revision === revision ? undefined : current);
    },
  };
}
