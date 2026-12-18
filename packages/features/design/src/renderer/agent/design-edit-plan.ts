import { applyDesignEdits } from '../../contracts/apply-design-edits.js';
import { designLayerRefs, isBatchableDesignAction, designTaskRecord, maxDesignTaskEdits } from '../../contracts/design-task.js';
import { maxDesignTreeDepth, type DesignDocument, type DesignEdit } from '../../contracts/document.js';
import { selectedBranches } from '../design-canvas-edits.js';
import { planEditorCommand } from './design-advanced-commands.js';
import { DesignCommandFailure, type DesignCommandContext, type DesignCommandPlan } from './design-command.js';
import type { DesignEditorTools } from './design-editor-tools.js';
import { matchingDesignLayers, readDesignEditFilter } from './design-layer-query.js';

function permits(view: DesignCommandContext, roots: ReadonlySet<string> | undefined, id: string) {
  if (!Object.hasOwn(view.scene, id)) return false;
  if (!roots) return true;
  for (let ancestor: string | null = id; ancestor; ancestor = view.scene[ancestor]?.parentId ?? null) {
    if (roots.has(ancestor)) return true;
  }
  return false;
}

export function targets(view: DesignCommandContext, roots: ReadonlySet<string> | undefined, requested: unknown, exact = false) {
  if (!Array.isArray(requested) || requested.some((id) => typeof id !== 'string' || !Object.hasOwn(view.scene, id))) throw new Error('Unknown layer in the current draft.');
  if (roots && requested.some((id) => !permits(view, roots, id))) throw new Error('Select the target layers with design_view for subsequent commands, or pass explicit ids and retarget:true for one update or delete.');
  const ids = [...new Set<string>(requested)];
  return exact ? ids : selectedBranches(ids, view.scene);
}

type Args = Record<string, unknown>;
type Roots = ReadonlySet<string> | undefined;
type Removal = ReturnType<typeof import('./design-edit-preflight.js').designDeletionImpact>;
type OperationResult = { action: string; changes: number; matchedCount: number; ids: string[]; removedCount?: number } & Partial<Removal>;
export type TaskPlan = { plan: DesignCommandPlan; matched: string[]; editIds: string[]; removal?: Removal; operationIndex?: number; operations?: OperationResult[]; batchDocument?: DesignDocument };

async function planOne(view: DesignCommandContext, editor: DesignEditorTools | undefined, roots: Roots, selection: readonly string[] | undefined,
  args: Args, signal: AbortSignal, libraryId?: string): Promise<TaskPlan> {
  if (args.coordinateSpace !== undefined && !['insert', 'insertSvg', 'update'].includes(String(args.action))) {
    throw new Error('coordinateSpace applies to insert, insertSvg and update.');
  }
  const deleting = args.action === 'delete';
  const filtered = args.where !== undefined;
  if (filtered && !deleting && args.action !== 'update') throw new Error('where is available for update and delete.');
  const branches = filtered ? [...(roots ?? view.document.rootIds)].filter((id) => Object.hasOwn(view.scene, id)) : selection;
  const requested = args.ids === undefined ? branches ?? view.document.rootIds : args.ids;
  const exact = (deleting && !filtered) || args.action === 'update' || args.action === 'bindTokens' || args.action === 'replaceSvg' || args.action === 'convertScript';
  const ids = targets(view, roots, requested, exact);
  const matched = filtered ? targets(view, roots, [...matchingDesignLayers(view, ids, readDesignEditFilter(args.where))], true) : ids;
  const editIds = deleting ? selectedBranches(matched, view.scene) : matched;
  const plan = filtered && !matched.length ? { ids: [], edits: [] }
    : await planEditorCommand(view, editor, editIds, args, !roots, (id) => permits(view, roots, id), signal, libraryId);
  const removal = deleting && !('blocked' in plan)
    ? (await import('./design-edit-preflight.js')).designDeletionImpact(view, editIds) : undefined;
  return { plan, matched, editIds, removal };
}

// Resolve only layer references. Text, tokens, URLs and other user strings may legitimately start with $.
function resolveBatchRefs(operation: Args, refs: ReadonlyMap<string, string>) {
  function resolve(value: unknown): unknown {
    if (typeof value !== 'string' || !value.startsWith('$')) return value;
    const id = refs.get(value.slice(1));
    if (!id) throw new Error('Unknown or forward layer reference: ' + value);
    return id;
  }
  function resolveFields(input: unknown, depth = 0): unknown {
    // Leave malformed layers to the insert validator so it can report all affected field paths.
    if (!input || typeof input !== 'object' || Array.isArray(input) || depth > maxDesignTreeDepth + 1) return input;
    const fields = { ...designTaskRecord(input) };
    for (const key of ['beforeId', 'parentId', 'maskId', 'instanceOf']) {
      if (Object.hasOwn(fields, key)) fields[key] = resolve(fields[key]);
    }
    if (fields.interaction && typeof fields.interaction === 'object') {
      const interaction = designTaskRecord(fields.interaction);
      if (Object.hasOwn(interaction, 'targetId')) fields.interaction = { ...interaction, targetId: resolve(interaction.targetId) };
    }
    if (operation.action === 'insert') {
      for (const key of ['layers', 'children']) {
        const children = fields[key];
        if (Array.isArray(children)) fields[key] = children.map(child => resolveFields(child, depth + 1));
      }
    }
    if (operation.action === 'bindTokens' && Array.isArray(fields.bindings)) fields.bindings = fields.bindings.map(item => {
      const binding = designTaskRecord(item);
      return Array.isArray(binding.ids) ? { ...binding, ids: binding.ids.map(resolve) } : binding;
    });
    return fields;
  }
  return { ...operation, fields: resolveFields(operation.fields), where: resolveFields(operation.where),
    ids: Array.isArray(operation.ids) ? operation.ids.map(resolve) : operation.ids,
    mode: operation.action === 'insertInstance' || operation.action === 'variant' ? resolve(operation.mode) : operation.mode };
}

export async function planTaskEdit(view: DesignCommandContext, editor: DesignEditorTools | undefined, roots: Roots,
  selection: readonly string[] | undefined, args: Args, signal: AbortSignal, libraryId?: string): Promise<TaskPlan> {
  if (args.action !== 'batch') return planOne(view, editor, roots, selection, args, signal, libraryId);
  const fields = designTaskRecord(args.fields);
  const items = fields.operations;
  if (args.ids !== undefined || args.where !== undefined || args.mode !== undefined || Object.keys(fields).length !== 1
    || !Array.isArray(items) || !items.length || items.length > 64) throw new Error('Supply 1–64 fields.operations with targets on each operation.');
  const { designCandidate } = await import('./design-edit-preflight.js');
  const edits: DesignEdit[] = [];
  const operations: OperationResult[] = [];
  const refs = new Map<string, string>();
  const allowed = roots && new Set(roots);
  const warnings = new Set<string>();
  const matched = new Set<string>();
  const result = new Set<string>();
  // Plan against the preceding operation's solved state, never the live editor. Only the combined plan crosses the write boundary.
  let candidate = view;
  let document = view.document;
  for (const [index, item] of items.entries()) {
    signal.throwIfAborted();
    try {
      if (document !== candidate.document) candidate = designCandidate(view, document);
      const operation = designTaskRecord(item);
      const { action } = operation;
      if (!isBatchableDesignAction(action)
        || Object.keys(operation).some((key) => !['action', 'ids', 'where', 'mode', 'fields', 'coordinateSpace'].includes(key))) {
        throw new Error('Unsupported batch action or argument.');
      }
      const shared = ['setStyle', 'moveVariable', 'setVariableCollection'].includes(action);
      if (!shared && operation.ids === undefined && operation.where === undefined) throw new Error('Specify ids or where.');
      if (action === 'delete' && (operation.mode !== undefined || Object.keys(designTaskRecord(operation.fields ?? {})).length)) {
        throw new Error('delete takes ids or where.');
      }
      const space = ['insert', 'insertSvg', 'update'].includes(action) ? operation.coordinateSpace ?? args.coordinateSpace : operation.coordinateSpace;
      const step = await planOne(candidate, editor, allowed, [], { ...resolveBatchRefs(operation, refs), coordinateSpace: space }, signal);
      // Surface the same diagnostic as a standalone edit before applying an invalid intermediate state.
      if ('blocked' in step.plan || step.removal?.blockingReferenceCount) return { ...step, operationIndex: index };
      if (operation.where !== undefined && !step.matched.length) throw new Error('No matching layers.');
      const { ids, edits: changes } = step.plan;
      for (const [key, id] of Object.entries(step.plan.refs ?? {})) {
        if (refs.has(key)) throw new Error('Duplicate layer ref: ' + key);
        refs.set(key, id);
      }
      // A board created at the root can be addressed by later steps even in a selection-scoped batch.
      if (allowed) for (const change of changes) {
        if (change.kind === 'insert' && change.parentId === null) allowed.add(change.nodeId);
      }
      for (const warning of step.plan.warnings ?? []) warnings.add(warning);
      if (edits.length + changes.length > maxDesignTaskEdits) throw new Error('Too many layer operations.');
      for (const id of step.matched) matched.add(id);
      for (const id of ids) result.add(id);
      edits.push(...changes);
      if (changes.length) document = applyDesignEdits(document, changes);
      const removedCount = step.removal && !args.dryRun
        ? Object.keys(candidate.document.nodes).length - Object.keys(document.nodes).length : undefined;
      operations.push({ action, changes: changes.length, matchedCount: step.matched.length, ids: ids.slice(0, 2),
        ...step.removal, externalReferences: step.removal?.externalReferences.slice(0, 2), removedCount });
    } catch (cause) {
      const prefix = 'fields.operations[' + index + ']';
      if (cause instanceof DesignCommandFailure) {
        const { path } = cause.details;
        throw new DesignCommandFailure({ ...cause.details, operationIndex: index, path: path ? prefix + '.' + path : prefix });
      }
      throw new Error(prefix + ': ' + (cause instanceof Error ? cause.message : String(cause)), { cause });
    }
  }
  const ids = [...result].filter((id) => Object.hasOwn(document.nodes, id));
  return { plan: { edits, ids, refs: designLayerRefs(refs, document.nodes), warnings: [...warnings] }, operations, batchDocument: document, matched: [...matched], editIds: [...matched] };
}
