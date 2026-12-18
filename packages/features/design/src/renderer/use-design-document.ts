import { flushSync } from 'react-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { WatchDesignDirectories } from './design-images.js';
import { designDocumentFileExtension, designFileKey, isDesignLibraryPresetDocumentId } from '../contracts/index.js';
import { FeatureOperationFailure, isFeatureOperationCancelled } from '@setsuna-desktop/feature-core/operation';
import { useToast } from '@setsuna-desktop/renderer-ui';
import { commitDesignEdits, type DesignEdit, type DesignSnapshot, type NavigateDesignHistoryInput } from '../contracts/index.js';
import { applyDesignEdits } from '../contracts/apply-design-edits.js';
import { designPageDocument, type DesignPage } from '../contracts/document/pages.js';
import { sameDesignValue } from '../contracts/inspection/document-diff.js';
import type { DesignDocumentSurfaceProps } from './DesignDocumentSurface.js';
import { planDesignLayerUpdate, type DesignEditGeometry } from './design-canvas-edits.js';
import type { DesignFieldUpdates } from './inspector/design-inspector-edit.js';
import { pendingEditsFor } from './document/pending-design-edits.js';

type LayerInsertion = Extract<DesignEdit, { kind: 'insert' }>;
export type DesignEditorSnapshot = DesignSnapshot & Readonly<{
  drawingRevision: string;
  savedRevision: string | undefined;
  page?: DesignPage;
  pages?: readonly DesignPage[];
}>;

// Undo can return to identical file content with a different turn at the top of the history.
function sameSavedState(current: DesignSnapshot | undefined, next: DesignSnapshot) {
  return current?.revision === next.revision && current.canUndo === next.canUndo && current.canRedo === next.canRedo
    && sameDesignValue(current.turnHistory, next.turnHistory);
}

export function useDesignDocument({ client, documentRef, fileRevision, expectedDocumentId, readOnly = false, libraryPreview, watchAssetDirectories: boundWatch, watchDirectories, shouldRefresh, onDocumentMissing, translate }: DesignDocumentSurfaceProps) {
  const [snapshot, setSnapshot] = useState<DesignEditorSnapshot>();
  const [loading, setLoading] = useState(true);
  const [linkedProjectId, setLinkedProjectId] = useState<string | null>();
  const [busy, setBusy] = useState(false);
  const [workspaceRoot, setWorkspaceRoot] = useState<string>();
  const [changeCount, setChangeCount] = useState(0);
  const shown = useRef<DesignEditorSnapshot>();
  const saved = useRef<DesignSnapshot>();
  const tail = useRef<Promise<boolean>>();
  const blocking = useRef(false);
  const editSequence = useRef(0);
  const readGeneration = useRef(0);
  const mounted = useRef(false);
  const toast = useToast();
  const documentKey = designFileKey(documentRef);
  const pending = pendingEditsFor(client);
  const isLibraryPreview = Boolean(libraryPreview);

  const matchesReference = useCallback((next: DesignSnapshot) => {
    const canOpen = isLibraryPreview === isDesignLibraryPresetDocumentId(next.document.documentId);
    if (canOpen && (!expectedDocumentId || next.document.documentId === expectedDocumentId)) return true;
    saved.current = undefined;
    shown.current = undefined;
    if (mounted.current) {
      setSnapshot(undefined);
      if (canOpen) toast.error(translate('feature.design.replacedDraft'));
      else onDocumentMissing?.();
    }
    return false;
  }, [expectedDocumentId, isLibraryPreview, onDocumentMissing, toast, translate]);

  function publish(next: DesignEditorSnapshot) {
    shown.current = next;
    if (mounted.current) setSnapshot(next);
  }

  function publishSaved(next: DesignSnapshot, revision = next.revision, drawingRevision = revision, pageId = shown.current?.page?.id) {
    const pages = next.document.pages;
    const page = pages?.find(({ id }) => id === pageId) ?? pages?.[0];
    const document = page ? designPageDocument(next.document, page) : next.document;
    // The editor can retain an edit token after saving to keep active canvas interactions valid.
    publish({ ...next, document, page, pages, revision, drawingRevision, savedRevision: next.revision });
  }

  function selectPage(pageId: string) {
    const current = saved.current;
    if (!current || tail.current || pageId === shown.current?.page?.id || !current.document.pages?.some(({ id }) => id === pageId)) return;
    // Invalidate gestures from the previous page without creating a disk revision or undo step.
    const revision = `page:${++editSequence.current}`;
    publishSaved(current, revision, revision, pageId);
  }

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const watchAssetDirectories = useMemo<WatchDesignDirectories | undefined>(() => {
    if (boundWatch) return boundWatch;
    if (workspaceRoot && watchDirectories) return (paths, changed, options) => watchDirectories(workspaceRoot, paths, changed, options);
  }, [boundWatch, watchDirectories, workspaceRoot]);
  useEffect(() => {
    if (!watchAssetDirectories) return;
    const refresh = () => { if (shouldRefresh?.() !== false) setChangeCount((count) => count + 1); };
    const folder = documentRef.path.slice(0, documentRef.path.lastIndexOf('/') + 1) || '.';
    const stop = watchAssetDirectories([folder], refresh, { contentExtensions: [designDocumentFileExtension] });
    window.addEventListener('focus', refresh);
    return () => { stop(); window.removeEventListener('focus', refresh); };
  }, [documentRef.path, shouldRefresh, watchAssetDirectories]);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      if (!saved.current) setLoading(true);
      // A reopened editor waits for submitted writes from the previous mount as well.
      for (let task = pending.get(documentKey); task && !controller.signal.aborted; task = pending.get(documentKey)) await task;
      if (controller.signal.aborted || (!watchAssetDirectories && saved.current && saved.current.revision === fileRevision)) return;
      const generation = ++readGeneration.current;
      try {
        const next = await client.read(documentRef, controller.signal);
        if (controller.signal.aborted || generation !== readGeneration.current) return;
        if (!matchesReference(next)) return;
        setWorkspaceRoot(next.workspaceRoot);
        setLinkedProjectId(next.linkedProjectId);
        if (sameSavedState(saved.current, next)) return;
        saved.current = next;
        publishSaved(next);
      } catch (error) {
        if (!controller.signal.aborted && generation === readGeneration.current && !isFeatureOperationCancelled(error)) {
          toast.error(translate('feature.design.loadFailed', { error: errorMessage(error) }));
          if (error instanceof FeatureOperationFailure && error.code === 'DESIGN_NOT_FOUND') onDocumentMissing?.();
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void refresh();
    return () => controller.abort();
  }, [changeCount, client, documentKey, documentRef, matchesReference, fileRevision, onDocumentMissing, pending, toast, translate, watchAssetDirectories]);

  function canSubmit(expectedRevision: string) {
    const pendingWrite = pending.get(documentKey);
    return mounted.current && !readOnly && !isLibraryPreview && !blocking.current && (!pendingWrite || pendingWrite === tail.current)
      && shown.current?.revision === expectedRevision;
  }

  function enqueue(operation: (base: DesignSnapshot) => Promise<DesignSnapshot>, exclusive: boolean): Promise<boolean> {
    readGeneration.current += 1;
    if (exclusive) {
      blocking.current = true;
      setBusy(true);
    }
    // The renderer advances immediately, but each request uses the last revision acknowledged by the runtime.
    const task = (tail.current ?? Promise.resolve(true)).then(async (ok) => {
      if (!ok || !saved.current) return false;
      try {
        saved.current = await operation(saved.current);
        return true;
      } catch (error: unknown) {
        if (isFeatureOperationCancelled(error)) return false;
        if (error instanceof FeatureOperationFailure && error.code === 'REVISION_CONFLICT') {
          const next = mounted.current ? await client.read(documentRef).catch(() => undefined) : undefined;
          if (next) {
            if (!matchesReference(next)) return false;
            saved.current = next;
          }
          toast.error(translate('feature.design.conflict'));
        } else toast.error(translate('feature.design.saveFailed', { error: errorMessage(error) }));
        return false;
      }
    }).then((ok) => {
      if (pending.get(documentKey) === task) pending.delete(documentKey);
      if (tail.current !== task) return ok;
      tail.current = undefined;
      const acknowledged = saved.current;
      const current = shown.current;
      if (acknowledged && current) {
        if (ok && !exclusive) publishSaved(acknowledged, current.revision, current.drawingRevision);
        else publishSaved(acknowledged, ok ? acknowledged.revision : `edit:${++editSequence.current}`);
      }
      if (exclusive) {
        blocking.current = false;
        if (mounted.current) setBusy(false);
      }
      return ok;
    });
    tail.current = task;
    pending.set(documentKey, task);
    return task;
  }

  function submit(edits: readonly DesignEdit[], expectedRevision: string, exclusive: boolean, drawingRevision?: string): Promise<boolean> {
    const current = shown.current;
    if (!current || !canSubmit(expectedRevision)) return Promise.resolve(false);
    if (!edits.length) return Promise.resolve(true);
    let submitted = edits;
    if (!exclusive) {
      try {
        const input = commitDesignEdits.input.parse({ ref: documentRef, expectedRevision, edits });
        submitted = input.edits;
        const document = applyDesignEdits(current.document, submitted);
        const revision = `edit:${++editSequence.current}`;
        publish({ ...current, document, revision, drawingRevision: drawingRevision ?? revision, savedRevision: undefined, canRedo: false });
      } catch (error: unknown) {
        toast.error(translate('feature.design.saveFailed', { error: errorMessage(error) }));
        return Promise.resolve(false);
      }
    }
    return enqueue((base) => client.commit({ ref: documentRef, expectedRevision: base.revision, edits: submitted, pageId: current.page?.id }), exclusive);
  }

  function editFields(updates: DesignFieldUpdates, expectedRevision: string, geometry?: DesignEditGeometry): Promise<boolean> {
    const current = shown.current;
    if (!current || !canSubmit(expectedRevision)) return Promise.resolve(false);
    const edits: DesignEdit[] = [];
    for (const [id, apply] of updates) {
      const node = current.document.nodes[id];
      if (!node) return Promise.resolve(false);
      const next = apply(node);
      if (next !== node) edits.push(...planDesignLayerUpdate(current.document, id, next, geometry));
    }
    return submit(edits, expectedRevision, false);
  }

  // A tool request can arrive before the file watcher, or while a manual optimistic edit is saving.
  // Bind the returned disk revision to the React scene that is actually used to plan this command.
  async function synchronize(signal: AbortSignal) {
    for (let task = pending.get(documentKey); task; task = pending.get(documentKey)) {
      signal.throwIfAborted();
      if (!await task) throw new Error('A pending design edit could not be saved.');
    }
    const generation = ++readGeneration.current;
    const next = await client.read(documentRef, signal);
    signal.throwIfAborted();
    if (!mounted.current || pending.has(documentKey)
      || (generation !== readGeneration.current && saved.current?.revision !== next.revision)) throw new Error('The editor changed. Inspect again.');
    if (!matchesReference(next)) throw new Error(translate('feature.design.replacedDraft'));
    const current = shown.current;
    if (!current || !sameSavedState(saved.current, next)) {
      saved.current = next;
      flushSync(() => publishSaved(next));
    } else {
      // A watcher may have advanced the refs before React paints that revision.
      flushSync(() => setSnapshot(current));
    }
    // Agent operations and previews must see the same page object as the scene rendered above.
    return { ...saved.current!, document: shown.current!.document };
  }

  function appendStroke(edit: LayerInsertion, drawingRevision: string): Promise<boolean> {
    const current = shown.current;
    return current?.drawingRevision === drawingRevision ? submit([edit], current.revision, false, drawingRevision) : Promise.resolve(false);
  }

  return {
    snapshot,
    pageNavigation: snapshot?.page && snapshot.pages ? {
      current: snapshot.page, pages: snapshot.pages, select: selectPage, disabled: !snapshot.savedRevision,
    } : undefined,
    loading: !snapshot && loading,
    watchAssetDirectories,
    linkedProjectId,
    synchronize,
    busy: busy || readOnly,
    editFields,
    appendStroke,
    currentRevision: () => shown.current?.revision,
    commit: (edits: readonly DesignEdit[], expectedRevision: string) => submit(edits, expectedRevision, edits.some(changesLayerTree)),
    navigate: (direction: NavigateDesignHistoryInput['direction'], expectedRevision: string, turn?: NavigateDesignHistoryInput['turn']) =>
      canSubmit(expectedRevision) && (!turn || shown.current?.savedRevision)
        ? enqueue((base) => client.navigate({ ref: documentRef, direction, expectedRevision: base.revision, turn }), true) : Promise.resolve(false),
  };
}

function changesLayerTree(edit: DesignEdit) {
  return edit.kind === 'insert' || edit.kind === 'remove' || edit.kind === 'replaceSvg' || edit.kind === 'reparent' || edit.kind === 'reorder' || edit.kind === 'unlinkLibrary';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
