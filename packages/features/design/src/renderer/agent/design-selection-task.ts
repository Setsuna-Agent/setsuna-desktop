import type { DesignSnapshot } from '../../contracts/index.js';
import { maxTaskDeckBytes, type DesignAgent, type DesignTaskClient, type DesignTaskResult, type DesignTaskStep } from '../../contracts/design-task.js';
import type { DesignDocumentRef } from '../../contracts/operations.js';
import { designAgentFocus, type DesignAgentFocus } from './design-agent-focus.js';
import type { BlockedDesignTargets, DesignCommandContext } from './design-command.js';
import type { Bounds } from '../design-geometry.js';
import { designPreviewRegion } from '../export/design-export-scene.js';
import { extendEditorTrial, replayEditorTrial, trialPreview, trialRoots, type DesignTrialPreview, type EditorTrial } from './layout/design-edit-trial.js';
import { DesignLayoutActivity, layoutSample } from './layout/design-layout-activity.js';
import { designEditFeedback } from './layout/design-layer-geometry.js';
import { designEditTargetRoots, maxDesignTaskEdits, readDesignSelection, stagesDesignTrial } from '../../contracts/design-task.js';
import { hasDesignLayerFilter } from './design-layer-query.js';
import { designEditWarnings, measureDesignTextBatch, type PrepareDesignFonts } from './design-text-measurement.js';
import { designLayerEntry, inspectDesignLayers } from './design-layer-inspection.js';
import { planTaskEdit, targets, type TaskPlan } from './design-edit-plan.js';
import { readDesignResources, createDesignTaskExporter, importDesignResource, type DesignEditorTools } from './design-editor-tools.js';
import { advanceDesignPrototype, designPrototypeBoardFor, designPrototypeBoards, designPrototypeHotspots, type PrototypeState } from '../prototype/design-prototype.js';

export type DesignTaskView = DesignCommandContext & {
  pageId?: string;
  editor?: DesignEditorTools;
  prepareFonts?: PrepareDesignFonts;
  setNetworkAccess?(allowed: boolean): void;
  showFocus?(focus: DesignAgentFocus | undefined, deleted?: boolean, agent?: DesignAgent, preview?: DesignTrialPreview): void;
  onAgentChange?(agent: DesignAgent, active: boolean): void;
  preview(ids: readonly string[], signal: AbortSignal, networkAccess: boolean, rect?: Bounds, scale?: number, grid?: boolean, candidate?: DesignCommandContext): Promise<{ image: string; bounds: Bounds }>;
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
  const activity = new DesignLayoutActivity();
  let activeTrial: (EditorTrial & { preview: DesignTrialPreview }) | undefined;
  let pendingTrial: { trial: EditorTrial; preview: DesignTrialPreview; focus?: DesignAgentFocus; staged: boolean } | undefined;
  let pendingEdit: { revision: string; before: Map<string, string>; feedbackIds?: string[]; selection: readonly string[]; deletion?: DesignAgentFocus; retargeted: boolean; insertedIds: string[]; compact: boolean; reportUpdated: boolean; alternatives: boolean } | undefined;
  const exportDesignTask = createDesignTaskExporter();
  let prototype: PrototypeState | undefined;
  let startBoard: string | undefined;
  function showTargets(view: DesignTaskView, ids: readonly string[], preview?: DesignTrialPreview) {
    const { projected, scene } = preview ?? view;
    const focus = designAgentFocus(projected, scene, ids);
    view.showFocus?.(focus, false, agent, preview);
    return focus;
  }

  function confirmTrial(id: string) {
    const pending = pendingTrial;
    pendingTrial = undefined;
    if (!pending || pending.trial.id !== id) throw new Error('Unknown trial confirmation.');
    if (pending.staged) activeTrial = { ...pending.trial, preview: pending.preview };
    input.view().showFocus?.(pending.focus, false, agent, pending.preview);
    return { content: '' };
  }

  async function process(step: Extract<DesignTaskStep, { kind: 'tool' }>, signal: AbortSignal): Promise<DesignTaskResult> {
    const snapshot = await input.synchronize(signal);
    signal.throwIfAborted();
    const live = input.view();
    if (snapshot.document.documentId !== sourceId || live.document !== snapshot.document) throw new Error('Design document changed.');
    const { name, args } = step;
    if (activeTrial?.id !== step.activeTrialId) activeTrial = undefined;
    const prior = activeTrial?.id === args.trialId ? activeTrial : undefined;
    if (args.trialId !== undefined && !prior && !step.restore) throw new Error('Trial expired. Inspect the draft before restarting.');
    if (name === 'design_edit' && args.action === 'discardTrial' && prior) {
      activeTrial = undefined;
      live.showFocus?.(undefined, false, agent);
      return { content: JSON.stringify({ revision: snapshot.revision, applied: false, discarded: true }) };
    }
    if (prior && prior.revision !== snapshot.revision) {
      throw new Error(JSON.stringify({ applied: false, code: 'REVISION_CONFLICT', revision: snapshot.revision, error: 'Trial expired. Inspect and restart the dryRun.' }));
    }
    const committing = name === 'design_edit' && args.action === 'commitTrial';
    const view = prior && !committing ? { ...live, ...(await import('./design-edit-preflight.js')).designCandidate(live, prior.batchDocument) } : live;
    if (!prior || committing) live.setNetworkAccess?.(step.networkAccess === true);
    // A read without trialId returns saved data, but its cursor still belongs on the
    // visible, approved scene. Never carry that scene across a revision change.
    const previewScene = activeTrial?.revision === snapshot.revision ? activeTrial.preview : undefined;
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
      if (args.mode !== 'capabilities' && (!previewScene || focusIds.length)) showTargets(view, focusIds, previewScene);
      return { content: JSON.stringify({ ...inspection, advice: activity.inspect(snapshot.revision, args), trialId: prior?.id, taskScope: roots ? 'selection' : 'document',
        canEditSharedResources: step.canEditSharedResources === true }) };
    }
    if (name === 'design_measure_text') {
      const items = await measureDesignTextBatch(args.items, signal, view);
      const layerIds = Array.isArray(args.items) ? args.items.flatMap(item => item.layerId ?? []) : [];
      if (layerIds.length) showTargets(view, layerIds, previewScene);
      return { content: JSON.stringify({ revision: snapshot.revision, trialId: prior?.id, items }) };
    }
    if (name === 'design_diff') throw new Error('Revision history belongs to the document service.');
    const explicitRoots = name === 'design_edit' ? designEditTargetRoots(args) : undefined;
    const commandRoots = explicitRoots ?? trialRoots(roots, prior);
    const browse = name === 'design_preview' || name === 'design_view' || name === 'design_prototype';
    const powerpoint = name === 'design_export' && args.format === 'pptx';
    const individual = powerpoint || (name === 'design_view' && args.action === 'select') || (name === 'design_preview' && args.layout === 'grid');
    const ids = name === 'design_edit' ? [] : targets(view, browse ? undefined : commandRoots,
      args.ids === undefined ? selection ?? view.document.rootIds : args.ids, individual);
    function fitTargets(canvas = view.editor?.canvas()) {
      if (!canvas) throw new Error('Canvas unavailable.');
      // Trial navigation must share the canvas's bookmark with automatic framing.
      if (prior) showTargets(view, ids, { ...trialPreview(view, snapshot.revision), fitIds: ids });
      else {
        canvas.fitLayers(ids);
        showTargets(view, ids, previewScene);
      }
    }
    if (name === 'design_preview') {
      const { rect, grid, coordinateSpace } = designPreviewRegion(view.projected, view.scene, ids, args.rect, args.layout);
      const scale = args.scale;
      if (scale !== undefined && (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0)) throw new Error('Preview scale must be a positive number.');
      if (args.fit !== undefined && typeof args.fit !== 'boolean') throw new Error('fit must be a boolean.');
      let audit;
      if (args.audit !== undefined) {
        const { auditDesignBoard, designAuditPage } = await import('./design-board-audit.js');
        const report = await auditDesignBoard({ ...view, signal, preset: args.audit }, ids, snapshot.revision);
        audit = designAuditPage(report, 0, 16_000, 8);
      }
      signal.throwIfAborted();
      if (!args.fit) showTargets(view, ids, previewScene);
      const { image, ...preview } = await view.preview(ids, signal, !prior && step.networkAccess === true, rect, scale, grid, prior ? view : undefined);
      signal.throwIfAborted();
      if (args.fit) fitTargets();
      return { content: JSON.stringify({ revision: snapshot.revision, trialId: prior?.id, ids, ...preview, coordinateSpace, audit }), image };
    }
    if (name === 'design_edit') {
      if (args.revision !== snapshot.revision) throw new Error(JSON.stringify({ applied: false, code: 'REVISION_CONFLICT', revision: snapshot.revision, error: 'Design revision changed. Inspect before editing again.' }));
      const restored = step.restore && replayEditorTrial(step.id, live, step.restore);
      const dryRun = args.dryRun === true || !!restored;
      const deleting = args.action === 'delete';
      const filtered = args.where !== undefined;
      const feedbackIds = args.feedbackIds === undefined ? undefined : readDesignSelection(args.feedbackIds);
      const replay = restored ?? (committing ? prior : undefined);
      const current: TaskPlan = replay ? { ...replay, matched: [], editIds: [] }
        : await planTaskEdit(view, view.editor, commandRoots, selection, args, signal, step.libraryId);
      const { plan, matched, editIds, operations, removal, operationIndex, batchDocument } = current;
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
      const compact = args.responseMode === 'compact';
      let layout, feedback, insertedCount;
      if (dryRun) {
        const { designCandidate, inspectPlannedLayout } = await import('./design-edit-preflight.js');
        const trial = restored ?? extendEditorTrial(step.id, snapshot.revision, view, plan, current, prior);
        const candidate = designCandidate(live, trial.batchDocument);
        layout = await inspectPlannedLayout(live, explicitRoots ?? roots, snapshot.revision, trial.plan, candidate, {
          scope: args.layoutScope, validation: args.validation, signal, compact, step: prior && { before: view, plan },
        });
        feedback = designEditFeedback(candidate, plan.ids, feedbackIds);
        insertedCount = trial.plan.edits.filter(e => e.kind === 'insert' && Object.hasOwn(candidate.scene, e.nodeId)).length;
        // The runtime can still reject this request. Keep the projection private until trialReady.
        const targets = designAgentFocus(candidate.projected, candidate.scene, plan.ids);
        pendingTrial = { trial, staged: !!restored || stagesDesignTrial(args), preview: trialPreview(candidate, snapshot.revision),
          focus: targets ?? (deleting ? designAgentFocus(view.projected, view.scene, editIds) : undefined) };
      } else if (!plan.edits.length) feedback = designEditFeedback(live, plan.ids, feedbackIds);
      if (!dryRun && !plan.edits.length) live.showFocus?.(undefined, false, agent);
      if (!dryRun && plan.edits.length) {
        signal.throwIfAborted();
        const existing = plan.ids.filter((id) => Object.hasOwn(view.scene, id));
        // Keep the approved preview mounted until the matching saved scene arrives.
        const focus = !committing && (deleting || plan.ids.length) ? showTargets(view, existing.length ? existing : editIds) : undefined;
        const insertedIds = ['alternatives', 'insert', 'insertSvg', 'replaceSvg', 'detach', 'paste', 'replace', 'batch', 'commitTrial'].includes(String(args.action))
          ? plan.edits.flatMap((e) => e.kind === 'insert' ? [e.nodeId] : []) : [];
        pendingEdit = { revision: snapshot.revision, before: layoutSample(live.scene, plan.ids), feedbackIds,
          retargeted: !!explicitRoots, selection: plan.ids, deletion: deleting ? focus : undefined, insertedIds, compact,
          alternatives: args.action === 'alternatives', reportUpdated: !compact && (args.action === 'update' || args.action === 'replaceSvg') };
      }
      const reportMatches = dryRun || deleting || args.action === 'update' || args.action === 'batch';
      const onlyDeletes = deleting || operations?.every(({ action }) => action === 'delete');
      const result = pendingTrial?.trial.plan ?? plan;
      // Public targets belong to this operation. Only the replay plan accumulates earlier roots.
      const content = JSON.stringify({ ids: plan.ids.slice(0, 64), count: onlyDeletes ? undefined : plan.ids.length, changes: plan.edits.length,
        insertedCount, warnings: designEditWarnings(view.document, plan.edits, plan.warnings), removal,
        operations: compact ? undefined : operations, matchedCount: reportMatches ? matched.length : undefined,
        matchedIds: filtered || (reportMatches && dryRun) ? matched.slice(0, 64) : undefined, layout, feedback });
      return { content, plan: { revision: snapshot.revision, edits: replay ? [] : [...plan.edits],
        refs: result.refs, ids: pendingTrial?.staged ? [...result.ids] : undefined, operationSizes: operations?.map(op => op.changes) } };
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
      activity.reset();
      activeTrial = undefined;
      if (roots) roots = new Set(ids);
      return { content: JSON.stringify({ ids: ids.slice(0, 64) }) };
    }
    const editor = view.editor;
    if (!editor) throw new Error('Editor service unavailable.');
    if (powerpoint) {
      const boards = new Set(designPrototypeBoards(view.projected, view.scene));
      if (prior || !ids.length || ids.some(id => !boards.has(id))) throw new Error('Choose visible, committed top-level boards in slide order.');
      if (args.action !== 'save' && args.action !== 'artifact') throw new Error('PowerPoint requires save or artifact.');
      const result = await editor.deliver(ids, { kind: 'pptx', action: args.action }, signal, step.networkAccess === true);
      signal.throwIfAborted();
      if (typeof result === 'boolean') return { content: JSON.stringify({ exported: result }) };
      if (!(result instanceof Uint8Array) || result.byteLength > maxTaskDeckBytes) {
        throw new Error('PowerPoint export exceeds the 22 MiB task limit. Use action:"save" for the desktop save dialog.');
      }
      // Encode in multiples of three to avoid padding inside the transport payload.
      const chunks: string[] = [];
      for (let i = 0; i < result.length; i += 24_576) chunks.push(btoa(String.fromCharCode(...result.subarray(i, i + 24_576))));
      return { content: JSON.stringify({ pages: ids.length }), pptx: chunks.join('') };
    }
    switch (name) {
      case 'design_resources': return { content: JSON.stringify(await readDesignResources(view, editor, args, signal)) };
      case 'design_export': return { content: JSON.stringify(await exportDesignTask(view, editor, ids, args, signal, step.networkAccess === true, snapshot.revision)) };
      case 'design_view': {
        const canvas = editor.canvas();
        if (!canvas) throw new Error('Canvas unavailable.');
        if (args.action === 'fit') fitTargets(canvas);
        else if (args.action === 'zoom' && typeof args.scale === 'number' && Number.isFinite(args.scale) && args.scale > 0) canvas.zoomTo(args.scale);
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
    activeTrial = undefined;
    const matches = next.revision === step.revision;
    const current = input.view();
    if (applied) {
      const existing = applied.selection.filter((id) => Object.hasOwn(next.document.nodes, id));
      if (!applied.retargeted) existing.forEach((id) => roots?.add(id));
      if (matches) {
        if (!applied.retargeted) {
          focus = existing;
          if (!agent && applied.alternatives) {
            current.editor?.select(existing.slice(0, 1));
            current.editor?.canvas()?.fitLayers(existing);
          } else if (!agent) current.editor?.select(existing);
        }
        if (applied.deletion) current.showFocus?.(applied.deletion, true, agent);
        else showTargets(current, existing);
      }
    }
    if (!matches) current.showFocus?.(undefined, false, agent);
    // Later operations in the same batch can remove an earlier insertion.
    const insertedIds = matches && applied?.insertedIds.filter((id) => Object.hasOwn(current.scene, id));
    const inserted = !applied?.compact && insertedIds && insertedIds.length ? insertedIds.slice(0, 256).map((id) => designLayerEntry(current, id)) : undefined;
    const updated = matches && applied?.reportUpdated ? applied.selection.slice(0, 64).map((id) => designLayerEntry(current, id)) : undefined;
    const feedback = matches && applied ? designEditFeedback(current, applied.selection, applied.feedbackIds) : undefined;
    const advice = matches && applied ? activity.saved(applied.revision, next.revision, applied.before, current.scene) : undefined;
    return { content: JSON.stringify({ refreshed: matches, feedback, advice, inserted, insertedCount: insertedIds && insertedIds.length || undefined, updated }) };
  }
  return { acknowledge, confirmTrial, process(step: Extract<DesignTaskStep, { kind: 'tool' }>, signal: AbortSignal) {
    // A rejected write has no acknowledgement. Drop only this agent's provisional highlight.
    if (pendingEdit) input.view().showFocus?.(undefined, false, agent);
    pendingEdit = undefined;
    pendingTrial = undefined;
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
    let step = await client.start({ sessionId, canvasRequestId: input.canvasRequestId, clientId: input.clientId, ref: input.ref,
      documentId: sourceId, pageId: input.view().pageId, selection: [...input.selection], threadId: input.threadId }, signal);
    while (step.kind !== 'done') {
      signal.throwIfAborted();
      if (step.kind === 'heartbeat') {
        step = await client.reply({ sessionId, id: step.id, kind: 'heartbeat' }, signal);
        continue;
      }
      let result: DesignTaskResult;
      try {
        if (step.kind === 'ready') { input.onReady(); result = { content: '' }; }
        else if (step.kind === 'agentJoined' || step.kind === 'agentDone') {
          const view = input.view();
          view.onAgentChange?.(step.agent, step.kind === 'agentJoined');
          if (step.kind === 'agentDone') {
            participants.delete(step.agent.turnId);
            view.showFocus?.(undefined, false, step.agent);
          }
          result = { content: '' };
        } else {
          const key = step.agent?.turnId ?? '';
          let participant = participants.get(key);
          if (!participant || (step.kind === 'tool' && !step.agent && step.selection !== undefined)) {
            if (participant) input.view().showFocus?.(undefined, false, step.agent);
            participant = designParticipant({ ...input, selection: step.kind === 'tool' ? step.selection ?? input.selection : input.selection }, sourceId, step.agent);
            participants.set(key, participant);
          }
          if (step.kind === 'applied') result = await participant.acknowledge(step);
          else if (step.kind === 'trialReady') result = participant.confirmTrial(step.trialId);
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
