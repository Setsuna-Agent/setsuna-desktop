import type { DesignSnapshot } from '../../contracts/index.js';
import type { DesignAgent, DesignTaskClient, DesignTaskResult, DesignTaskStep } from '../../contracts/design-task.js';
import type { DesignDocumentRef } from '../../contracts/operations.js';
import { designAgentFocus, type DesignAgentFocus } from './design-agent-focus.js';
import type { BlockedDesignTargets, DesignCommandContext } from './design-command.js';
import type { Bounds } from '../design-geometry.js';
import { designPreviewRegion } from '../export/design-export-scene.js';
import { designEditTargetRoots, maxDesignTaskEdits } from '../../contracts/design-task.js';
import { hasDesignLayerFilter } from './design-layer-query.js';
import { designEditWarnings, measureDesignTextBatch, type PrepareDesignFonts } from './design-text-measurement.js';
import { designLayerEntry, inspectDesignLayers } from './design-layer-inspection.js';
import { planTaskEdit, targets } from './design-edit-plan.js';
import { readDesignResources, createDesignTaskExporter, importDesignResource, type DesignEditorTools } from './design-editor-tools.js';
import { advanceDesignPrototype, designPrototypeBoardFor, designPrototypeBoards, designPrototypeHotspots, type PrototypeState } from '../prototype/design-prototype.js';

export type DesignTaskView = DesignCommandContext & {
  editor?: DesignEditorTools;
  prepareFonts?: PrepareDesignFonts;
  setNetworkAccess?(allowed: boolean): void;
  showFocus?(focus: DesignAgentFocus | undefined, deleted?: boolean, agent?: DesignAgent): void;
  preview(ids: readonly string[], signal: AbortSignal, networkAccess: boolean, rect?: Bounds, scale?: number, grid?: boolean): Promise<{ image: string; bounds: Bounds }>;
};

function blockedTargetDetails(matched: readonly string[], { editable, projected, locked }: BlockedDesignTargets) {
  // Nested projection paths can be much longer than authored IDs. Keep the counts complete.
  function sample(ids: readonly string[]) {
    let length = 0;
    const result = [];
    for (const id of ids) {
      length += id.length;
      if (result.length >= 64 || length > 16_000) break;
      result.push(id);
    }
    return result;
  }
  const error = [
    projected.length && 'Instance projections are read-only. Use projected:false in where to target authored layers, or override text or images on the instance.',
    locked.length && 'Some targets are locked directly or by a parent. Use locked:false in where to exclude them.',
  ].filter(Boolean).join(' ');
  return { code: 'NON_EDITABLE_TARGETS', error, matchedIds: sample(matched), editableCount: editable.length, editableIds: sample(editable),
    projectedCount: projected.length, projectedIds: sample(projected), lockedCount: locked.length, lockedIds: sample(locked) };
}

type DesignSelectionTask = {
  sessionId?: string; canvasRequestId?: string; clientId?: string; client: DesignTaskClient; ref: DesignDocumentRef; selection: readonly string[]; threadId: string; onReady(): void; signal: AbortSignal;
  view(): DesignTaskView; synchronize(signal: AbortSignal): Promise<DesignSnapshot>;
};

function designParticipant(input: DesignSelectionTask, sourceId: string, agent?: DesignAgent) {
  const { signal } = input;
  let roots = input.selection.length ? new Set(input.selection) : undefined;
  let focus: readonly string[] | undefined = input.selection.length ? input.selection : undefined;
  let pendingEdit: { selection: readonly string[]; deletion?: DesignAgentFocus; retargeted: boolean; insertedIds: string[]; reportUpdated: boolean } | undefined;
  const exportDesignTask = createDesignTaskExporter();
  let prototype: PrototypeState | undefined;
  let startBoard: string | undefined;
  function showTargets(view: DesignTaskView, ids: readonly string[]) {
    const focus = designAgentFocus(view.projected, view.scene, ids);
    view.showFocus?.(focus, false, agent);
    return focus;
  }

  async function process(step: Extract<DesignTaskStep, { kind: 'tool' }>, signal: AbortSignal): Promise<DesignTaskResult> {
    const snapshot = await input.synchronize(signal);
    signal.throwIfAborted();
    const view = input.view();
    if (snapshot.document.documentId !== sourceId || view.document !== snapshot.document) throw new Error('Design document changed.');
    const { name, args } = step;
    view.setNetworkAccess?.(step.networkAccess === true);
    const selection = focus?.filter((id) => Object.hasOwn(view.scene, id));
    if (name === 'design_inspect') {
      const searchDraft = args.scope === 'document' || (args.scope === undefined && (hasDesignLayerFilter(args) || args.changesOnly === true));
      const fallback = searchDraft ? view.document.rootIds : selection ?? (args.scope === 'selection' ? [] : view.document.rootIds);
      // Explicit document browsing takes precedence over a placeholder empty selection.
      const browseRoots = args.scope === 'document' && Array.isArray(args.ids) && !args.ids.length;
      const requested = browseRoots ? fallback : args.ids ?? fallback;
      const ids = args.mode === 'references' || args.mode === 'capabilities' ? [] : step.baseline && Array.isArray(requested)
        ? requested : targets(view, undefined, requested, args.maxDepth !== undefined || args.mode === 'svg');
      const { inspection, focusIds } = await inspectDesignLayers({ ...view, signal, baseline: step.baseline }, ids, snapshot.revision, searchDraft ? { ...args, scope: 'document' } : args,
        searchDraft || (!roots && args.scope !== 'selection'), selection ?? []);
      signal.throwIfAborted();
      if (args.mode !== 'capabilities') showTargets(view, focusIds);
      return { content: JSON.stringify({ ...inspection, taskScope: roots ? 'selection' : 'document',
        canEditSharedResources: step.canEditSharedResources === true }) };
    }
    if (name === 'design_measure_text') {
      const items = await measureDesignTextBatch(args.items, signal, view);
      return { content: JSON.stringify({ revision: snapshot.revision, items }) };
    }
    if (name === 'design_diff') throw new Error('Revision history belongs to the document service.');
    const explicitRoots = name === 'design_edit' ? designEditTargetRoots(args) : undefined;
    const commandRoots = explicitRoots ?? roots;
    const browse = name === 'design_preview' || name === 'design_view' || name === 'design_prototype';
    const individual = (name === 'design_view' && args.action === 'select') || (name === 'design_preview' && args.layout === 'grid');
    const ids = name === 'design_edit' ? [] : targets(view, browse ? undefined : commandRoots,
      args.ids === undefined ? selection ?? view.document.rootIds : args.ids, individual);
    if (name === 'design_preview') {
      const { rect, grid, coordinateSpace } = designPreviewRegion(view.projected, view.scene, ids, args.rect, args.layout);
      const scale = args.scale;
      if (scale !== undefined && (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0)) throw new Error('Preview scale must be a positive number.');
      showTargets(view, ids);
      const { image, ...preview } = await view.preview(ids, signal, step.networkAccess === true, rect, scale, grid);
      return { content: JSON.stringify({ revision: snapshot.revision, ids, ...preview, coordinateSpace }), image };
    }
    if (name === 'design_edit') {
      if (args.revision !== snapshot.revision) throw new Error(JSON.stringify({ applied: false, code: 'REVISION_CONFLICT', revision: snapshot.revision, error: 'Design revision changed. Inspect before editing again.' }));
      const dryRun = args.dryRun === true;
      const deleting = args.action === 'delete';
      const filtered = args.where !== undefined;
      const { plan, matched, editIds, operations, removal, operationIndex, batchDocument } = await planTaskEdit(view, view.editor, commandRoots, selection, args, signal, step.libraryId);
      // A blocked trial reports the exact failed operation without submitting a partial plan.
      if ('blocked' in plan || removal?.blockingReferenceCount) {
        const details = 'blocked' in plan ? blockedTargetDetails(matched, plan.blocked) : {
          code: 'REFERENCED_LAYERS', ...removal,
          error: 'Retarget or remove the incoming prototype links or instances before deleting these layers.',
        };
        const path = operationIndex === undefined ? undefined : 'fields.operations[' + operationIndex + ']';
        const content = JSON.stringify({ revision: snapshot.revision, applied: false, validated: false,
          operationIndex, path, matchedCount: matched.length, ...details });
        return { content, failed: !dryRun };
      }
      if (plan.edits.length > maxDesignTaskEdits) throw new Error('Too many layer operations. Split the batch.');
      if (!step.networkAccess && !dryRun) {
        (await import('./design-edit-preflight.js')).checkInstanceWebLayers(view, plan.edits, batchDocument);
      }
      const layout = dryRun
        ? await (await import('./design-edit-preflight.js')).inspectPlannedLayout(view, commandRoots, snapshot.revision, { ...plan, batchDocument }, args.layoutScope === 'document', args.validation, signal) : undefined;
      if (!dryRun && plan.edits.length) {
        signal.throwIfAborted();
        const existing = plan.ids.filter((id) => Object.hasOwn(view.scene, id));
        const focus = deleting || plan.ids.length ? showTargets(view, existing.length ? existing : editIds) : undefined;
        const insertedIds = ['insert', 'insertSvg', 'replaceSvg', 'detach', 'paste', 'replace', 'batch'].includes(String(args.action))
          ? plan.edits.flatMap((e) => e.kind === 'insert' ? [e.nodeId] : []) : [];
        pendingEdit = { retargeted: !!explicitRoots, selection: plan.ids, deletion: deleting ? focus : undefined, insertedIds,
          reportUpdated: args.action === 'update' || args.action === 'replaceSvg' };
      }
      const reportMatches = deleting || args.action === 'update' || args.action === 'batch' || (dryRun && args.ids !== undefined && matched.length > 0);
      const onlyDeletes = deleting || operations?.every(({ action }) => action === 'delete');
      const content = JSON.stringify({ ids: plan.ids.slice(0, 64), count: onlyDeletes ? undefined : plan.ids.length, changes: plan.edits.length,
        warnings: designEditWarnings(view.document, plan.edits, plan.warnings), removal, operations, matchedCount: reportMatches ? matched.length : undefined,
        matchedIds: filtered || (reportMatches && dryRun) ? matched.slice(0, 64) : undefined, layout });
      return { content, plan: { revision: snapshot.revision, edits: [...plan.edits], operationSizes: operations?.map(op => op.changes) } };
    }
    if (name === 'design_prototype') {
      const boards = designPrototypeBoards(view.projected, view.scene);
      if (!prototype || args.action === 'start' || args.action === 'restart') {
        // A running prototype has its own origin. Editor selections can change between steps.
        const resume = args.action === 'restart' && args.ids === undefined ? startBoard : undefined;
        const selected = designPrototypeBoardFor(ids[0] ?? null, view.scene);
        const fallback = args.ids === undefined && !roots ? boards[0] : undefined;
        const start = resume ?? (selected && boards.includes(selected) ? selected : fallback);
        if (!start || !boards.includes(start)) throw new Error('Select a visible prototype board with start and ids:[boardId].');
        startBoard = start;
        prototype = { board: start, history: [], overlays: [] };
      }
      const hotspots = () => designPrototypeHotspots(view.projected, view.scene, prototype!.overlays.at(-1) ?? prototype!.board);
      if (args.action === 'click') {
        const hotspot = hotspots().find(({ id }) => id === args.id);
        if (!hotspot) throw new Error('Choose a hotspot on the current board.');
        const action = hotspot.interaction;
        if ('targetId' in action && !boards.includes(action.targetId)) throw new Error('Prototype target is not a visible top-level board: ' + action.targetId);
        const next = advanceDesignPrototype(prototype, action, boards);
        if (next === prototype) throw new Error('Cannot perform ' + action.kind + ' in the current prototype state.');
        prototype = next;
      } else if (args.action === 'back') prototype = advanceDesignPrototype(prototype, { kind: 'back' }, boards);
      return { content: JSON.stringify({ ...prototype, startBoard, hotspots: hotspots() }) };
    }
    if (name === 'design_view' && args.action === 'select') {
      if (ids.some((id) => !Object.hasOwn(view.document.nodes, id))) throw new Error('Select the authored instance to edit projected content.');
      if (!agent) {
        if (!view.editor) throw new Error('Editor service unavailable.');
        view.editor.select(ids);
      }
      showTargets(view, ids);
      focus = ids;
      if (roots && args.ids !== undefined) roots = new Set(ids);
      return { content: JSON.stringify({ ids: ids.slice(0, 64) }) };
    }
    const editor = view.editor;
    if (!editor) throw new Error('Editor service unavailable.');
    switch (name) {
      case 'design_resources': return { content: JSON.stringify(await readDesignResources(view, editor, args, signal)) };
      case 'design_export': return { content: JSON.stringify(await exportDesignTask(view, editor, ids, args, signal, step.networkAccess === true, snapshot.revision)) };
      case 'design_view': {
        const canvas = editor.canvas();
        if (!canvas) throw new Error('Canvas unavailable.');
        if (args.action === 'fit') {
          canvas.fitLayers(ids);
          showTargets(view, ids);
        } else if (args.action === 'zoom' && typeof args.scale === 'number' && Number.isFinite(args.scale) && args.scale > 0) canvas.zoomTo(args.scale);
        else if (args.action === 'pan' && typeof args.x === 'number' && Number.isFinite(args.x) && typeof args.y === 'number' && Number.isFinite(args.y)) {
          canvas.panBy({ x: args.x, y: args.y });
        } else if (args.action === 'settings') {
          const key = args.key;
          if (key === undefined) return { content: JSON.stringify(editor.settings) };
          if ((key !== 'showPixelGrid' && key !== 'snapToObjects' && key !== 'snapToPixelGrid') || typeof args.enabled !== 'boolean') throw new Error('Invalid canvas setting.');
          if (editor.settings[key] !== args.enabled) editor.toggleSetting(key);
        } else throw new Error('Invalid canvas action.');
        return { content: JSON.stringify({ ids: ids.slice(0, 64) }) };
      }
      case 'design_asset':
        signal.throwIfAborted();
        return { content: JSON.stringify(await importDesignResource(editor, args, signal)) };
    }
  }
  async function acknowledge(step: Extract<DesignTaskStep, { kind: 'applied' }>) {
    const next = await input.synchronize(signal);
    signal.throwIfAborted();
    if (next.document.documentId !== sourceId) throw new Error('Design document changed.');
    const applied = pendingEdit;
    pendingEdit = undefined;
    const matches = next.revision === step.revision;
    const current = input.view();
    if (applied) {
      const existing = applied.selection.filter((id) => Object.hasOwn(next.document.nodes, id));
      if (!applied.retargeted) existing.forEach((id) => roots?.add(id));
      if (matches) {
        if (!applied.retargeted) {
          focus = existing;
          if (!agent) current.editor?.select(existing);
        }
        if (applied.deletion) current.showFocus?.(applied.deletion, true, agent);
        else showTargets(current, existing);
      }
    }
    if (!matches) current.showFocus?.(undefined, false, agent);
    // Later operations in the same batch can remove an earlier insertion.
    const insertedIds = matches && applied?.insertedIds.filter((id) => Object.hasOwn(current.scene, id));
    const inserted = insertedIds && insertedIds.length ? insertedIds.slice(0, 256).map((id) => designLayerEntry(current, id)) : undefined;
    const updated = matches && applied?.reportUpdated ? applied.selection.slice(0, 64).map((id) => designLayerEntry(current, id)) : undefined;
    return { content: JSON.stringify({ refreshed: matches, inserted, insertedCount: insertedIds && insertedIds.length || undefined, updated }) };
  }
  return { acknowledge, process(step: Extract<DesignTaskStep, { kind: 'tool' }>, signal: AbortSignal) {
    // A rejected write has no acknowledgement. Drop only this agent's provisional highlight.
    if (pendingEdit) input.view().showFocus?.(undefined, false, agent);
    pendingEdit = undefined;
    return process(step, signal);
  } };
}

// Ending the session or revoking the command also cancels any in-flight editor work.
async function runEditorCommand(client: DesignTaskClient, sessionId: string, step: Extract<DesignTaskStep, { kind: 'tool' }>, session: AbortSignal,
  run: (signal: AbortSignal) => Promise<DesignTaskResult>) {
  const controller = new AbortController();
  const signal = AbortSignal.any([session, controller.signal]);
  const key = { sessionId, id: step.id };
  const stop = () => {
    controller.abort();
    throw signal.reason;
  };
  const cancelled = client.watchCommand(key, signal).then(stop, stop);
  try { return await Promise.race([cancelled, run(signal)]); }
  finally { controller.abort(); }
}

export async function runDesignSelectionTask(input: DesignSelectionTask) {
  const { signal, client } = input;
  const sourceId = input.view().document.documentId;
  const sessionId = input.sessionId ?? crypto.randomUUID();
  const participants = new Map<string, ReturnType<typeof designParticipant>>();
  async function exchange() {
    await input.synchronize(signal);
    signal.throwIfAborted();
    if (input.view().document.documentId !== sourceId) throw new Error('Design document changed.');
    let step = await client.start({ sessionId, canvasRequestId: input.canvasRequestId, clientId: input.clientId, ref: input.ref, documentId: sourceId, selection: [...input.selection], threadId: input.threadId }, signal);
    while (step.kind !== 'done') {
      signal.throwIfAborted();
      if (step.kind === 'heartbeat') {
        step = await client.reply({ sessionId, id: step.id, kind: 'heartbeat' }, signal);
        continue;
      }
      let result: DesignTaskResult;
      try {
        if (step.kind === 'ready') { input.onReady(); result = { content: '' }; }
        else if (step.kind === 'agentDone') {
          participants.delete(step.agent.turnId);
          input.view().showFocus?.(undefined, false, step.agent);
          result = { content: '' };
        } else {
          const key = step.agent?.turnId ?? '';
          let participant = participants.get(key);
          if (!participant || (step.kind === 'tool' && !step.agent && step.selection !== undefined)) {
            participant = designParticipant({ ...input, selection: step.kind === 'tool' ? step.selection ?? input.selection : input.selection }, sourceId, step.agent);
            participants.set(key, participant);
          }
          if (step.kind === 'applied') result = await participant.acknowledge(step);
          else {
            const command = step;
            const handler = participant;
            result = await runEditorCommand(client, sessionId, command, signal, (signal) => handler.process(command, signal));
          }
        }
      } catch (error) { result = { failed: true, content: error instanceof Error ? error.message : String(error) }; }
      signal.throwIfAborted();
      step = await client.reply({ sessionId, id: step.id, result }, signal);
    }
    await input.synchronize(signal);
  }
  signal.throwIfAborted();
  // Some desktop image/clipboard operations cannot be interrupted. Release the editor after
  // the runtime stops and let the old read finish without submitting another command.
  let cancel!: () => void;
  const cancelled = new Promise<never>((_, reject) => { cancel = () => reject(signal.reason); });
  signal.addEventListener('abort', cancel, { once: true });
  try {
    return await Promise.race([exchange(), cancelled]);
  } catch (error) {
    await client.stop(sessionId).catch(() => null);
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}
