import type { RuntimeEditorSelection } from '@setsuna-desktop/contracts';
import { designFileKey, parseDesignTurnSummary, type DesignConversationOwner, type DesignSnapshot, type DesignDocumentRef, type DesignTurnSummary, type DesignWorkspaceDocument } from '../contracts/index.js';
import type { DesignCommandKey } from '../contracts/design-command-key.js';
import { randomUUID } from 'node:crypto';
import { FeatureOperationFailure } from '@setsuna-desktop/feature-core/operation';
import { designTrialValidations } from '../contracts/inspection/layout-checks.js';
import { designDocumentDiff } from '../contracts/inspection/document-diff.js';
import { extendDesignTrial, requestedTrial, trialRefReceipt, type DesignTrial } from './design-trial.js';
import { maxTaskDeckBytes, designEditTargetRoots, stagesDesignTrial, designToolNames, designResourcePage, designTaskRecord, readDesignSelection, type DesignAgent, type DesignInputBinding, type DesignToolPolicy, type DesignTaskReply, type DesignTaskResult, type DesignTaskStart, type DesignTaskStep,
  type DesignToolName, type DesignToolService, type DesignTurnHost } from '../contracts/design-task.js';
import { ChatDesignAssets } from './chat-design-assets.js';
import type { DesignTrialStore } from './design-trial-store.js';
import type { DesignDocumentService } from './design-document-service.js';
import { designEditProperties, designResponseModes, designToolDefinitions } from './design-tool-definitions.js';
import { resolveDesignInputSelection } from '../contracts/design-selection-mention.js';
import { parseDesignLibraryPath } from '../contracts/design-resource-id.js';
import { checkDesignWebEdits, checkDesignTaskEdits } from './design-task-scope.js';

const editorPollIntervalMs = 60_000;
const editorReplyTimeoutMs = 5 * 60_000;

function validateEditArguments(args: Record<string, unknown>) {
  // run_code sends arguments directly. Reject a misplaced filter before it can broaden a write.
  for (const key of Object.keys(args)) {
    if (!Object.hasOwn(designEditProperties, key)) throw new Error('Unknown design_edit argument: ' + key + '. Use where for layer filters.');
  }
  if (args.responseMode !== undefined && !designResponseModes.some(mode => mode === args.responseMode)) {
    throw new Error('Choose responseMode compact, normal or full.');
  }
  if (args.feedbackIds !== undefined && readDesignSelection(args.feedbackIds).length > 16) throw new Error('Choose at most 16 feedbackIds.');
  if (args.coordinateSpace !== undefined && !['parent', 'board', 'canvas'].includes(String(args.coordinateSpace))) {
    throw new Error('Choose parent, board or canvas coordinates.');
  }
  if (args.action === 'delete' && (args.mode !== undefined || (args.fields !== undefined && Object.keys(designTaskRecord(args.fields)).length))) {
    throw new Error('delete takes layer filters in where and does not accept mode or nonempty fields.');
  }
  for (const key of ['dryRun', 'includeDiff', 'includeRefs']) {
    if (args[key] !== undefined && typeof args[key] !== 'boolean') throw new Error(key + ' must be a boolean.');
  }
  if (args.validation !== undefined && (args.dryRun !== true || !designTrialValidations.some((mode) => mode === args.validation))) {
    throw new Error('validation requires dryRun:true and must be layout, audit, full or stress.');
  }
  if (args.layoutScope !== undefined && (args.dryRun !== true || (args.layoutScope !== 'branch' && args.layoutScope !== 'document'))) {
    throw new Error('layoutScope requires dryRun:true and must be branch or document.');
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
// The binding controls shared resources. Explicit selections change the targets, while
// writes may additionally authorize new siblings for the lifetime of this participant.
type Participant = { trial?: DesignTrial; selection: string[]; targets: string[]; roots: Set<string>; reset: boolean; agent?: DesignAgent };
function participant(selection: string[], reset: boolean, agent?: DesignAgent): Participant {
  return { selection, targets: selection, roots: new Set(selection), reset, agent };
}

type ChatCanvas = {
  requestId: string; turnId: string;
  listDocuments(signal: AbortSignal): Promise<readonly string[]>;
  libraryId(path: string, signal: AbortSignal): Promise<string>;
  assets?: ChatDesignAssets;
  verify(signal: AbortSignal): Promise<DesignSnapshot>;
  authorize(documentId: string, file: DesignWorkspaceDocument): Promise<void>;
};

type Session = {
  canvas?: ChatCanvas;
  start: DesignTaskStart;
  controller: AbortController;
  main: Participant;
  inputs: Map<string, string[]>;
  sampledSelection?: string[];
  workspaceRoot?: string;
  next: ReturnType<typeof deferred<DesignTaskStep>>;
  pending?: { id: string; signal: AbortSignal; reply: ReturnType<typeof deferred<DesignTaskResult>> };
  heartbeat?: { id: string; lease: ReturnType<typeof setTimeout> };
  ready?: Promise<DesignTaskResult>;
  closing?: Promise<void>;
  queue: Promise<void>;
  saving?: ReturnType<DesignDocumentService['commit']>;
  checkpoint?: Promise<boolean>;
};

function createSession(start: DesignTaskStart): Session {
  return { start, main: participant(start.selection, false), inputs: new Map(), queue: Promise.resolve(),
    controller: new AbortController(), next: deferred() };
}

/** Only the originating editor holds the session key. Its polls receive commands or idle
 * heartbeats. Edit plans return to the runtime for a revision-checked commit. */
export class DesignTasks implements DesignToolService {
  readonly definitions = designToolDefinitions;
  private readonly sessions = new Map<string, Session>();
  private readonly threads = new Map<string, Session>();
  private readonly workers = new Map<string, {
    session: Session; agent: DesignAgent; parentTurnId?: string; participant: Participant; controller: AbortController; announced: boolean;
  }>();

  constructor(private readonly host: Pick<DesignTurnHost, 'resolveOwnedRoot' | 'cancel'>,
    private readonly documents: Pick<DesignDocumentService, 'read' | 'commit' | 'diff' | 'revisionPair' | 'withSnapshot'>,
    private readonly checkpoints?: DesignTrialStore) {}

  chatCanvasRole(threadId: string, turnId?: string) {
    if (!turnId) return;
    const owner = this.threads.get(threadId);
    if (owner?.canvas?.turnId === turnId && !owner.closing) return 'owner' as const;
    const shared = this.worker(threadId, turnId)?.session;
    if (shared?.canvas && !shared.closing) return 'participant' as const;
  }

  async openChatCanvas(threadId: string, owner: DesignConversationOwner & { selection?: string[] }, canvas: Omit<ChatCanvas, 'requestId'>, signal: AbortSignal) {
    const previous = this.threads.get(threadId);
    if (previous) {
      if (!previous.canvas) throw new Error('This conversation already owns another editor.');
      await this.close(previous);
      if (this.threads.get(threadId) !== previous) throw new Error('The active canvas changed.');
    }
    signal.throwIfAborted();
    const requestId = randomUUID();
    const session = createSession({ ...owner, threadId, selection: owner.selection ?? [], sessionId: requestId });
    // The first command carries the selection from the message even if the user has since clicked elsewhere.
    session.main.reset = session.main.selection.length > 0;
    session.canvas = { ...canvas, requestId };
    this.threads.set(threadId, session);
    // Publish the receipt before waiting for the renderer. The next model command can arrive
    // while the canvas is still mounting, but cannot run until the editor acknowledges ready.
    session.ready = this.request(session, { kind: 'ready', id: randomUUID() }, session.controller.signal);
    void session.ready.catch(() => undefined);
    return requestId;
  }

  join(parentThreadId: string, agent: DesignAgent, parentTurnId?: string) {
    const session = this.threads.get(parentThreadId);
    if (!session || session.controller.signal.aborted || this.workers.has(agent.threadId)
      || (session.canvas ? session.canvas.turnId !== parentTurnId : !session.workspaceRoot)) {
      throw new Error('Open the design in the parent conversation for this turn before dispatching a canvas agent.');
    }
    const worker = { session, agent, parentTurnId, participant: participant(session.sampledSelection ?? session.main.selection, true, agent),
      controller: new AbortController(), announced: false };
    this.workers.set(agent.threadId, worker);
    // Dispatch can precede the editor's ready acknowledgement. Order presence before the
    // first tool without making the child wait to start sampling.
    void this.enqueue(session, async () => {
      await session.ready;
      if (worker.controller.signal.aborted || session.controller.signal.aborted) return;
      worker.announced = true;
      await this.request(session, { kind: 'agentJoined', agent, id: randomUUID() }, session.controller.signal);
    });
  }

  async leave(threadId: string, turnId: string) {
    const canvas = this.threads.get(threadId);
    if (canvas?.canvas?.turnId === turnId) {
      await this.close(canvas);
      if (this.threads.get(threadId) === canvas) this.threads.delete(threadId);
    }
    const worker = this.workers.get(threadId);
    if (!worker || worker.agent.turnId !== turnId) return;
    worker.controller.abort();
    this.workers.delete(threadId);
    if (!worker.announced) return;
    const { session, agent } = worker;
    await this.enqueue(session, async () => {
      if (!session.controller.signal.aborted) {
        await this.request(session, { kind: 'agentDone', agent, id: randomUUID() }, session.controller.signal);
      }
    });
  }

  private worker(threadId: string, turnId?: string) {
    const worker = this.workers.get(threadId);
    return worker && worker.agent.turnId === turnId ? worker : undefined;
  }

  // Resolve by the input actually sampled. Queue edits, reordering and failed submissions cannot retarget an earlier turn.
  private mainParticipant(session: Session, clientId?: string) {
    const selection = clientId ? session.inputs.get(clientId) : undefined;
    if (clientId && selection) {
      session.inputs.delete(clientId);
      session.sampledSelection = undefined;
      // Follow-up messages also carry an editor selection (including []). Only a changed
      // selection should reset the active trial and tell the editor to drop its projection.
      const { selection: binding, targets } = session.main;
      const sameAccess = Boolean(binding.length) === Boolean(selection.length);
      if (!sameAccess || selection.length !== targets.length || selection.some((id, index) => id !== targets[index])) {
        session.main = participant(selection, true);
      } else {
        // The user may now be referencing a layer previously selected with design_view.
        session.main.selection = selection;
      }
    }
    return session.main;
  }

  scope(threadId: string, turnId?: string, inputClientId?: string): ReturnType<DesignToolService['scope']> {
    const worker = this.worker(threadId, turnId);
    const session = worker?.session ?? this.threads.get(threadId);
    if (!session?.workspaceRoot || session.controller.signal.aborted) return;
    // Inspecting tool availability must not consume a queued input ahead of its first command.
    // A delegated designer can be the first operation after a new input.
    if (!worker && inputClientId) session.sampledSelection = session.inputs.get(inputClientId);
    const selection = worker?.participant.selection ?? session.sampledSelection ?? session.main.selection;
    return { kind: selection.length ? 'selection' : 'document', root: session.workspaceRoot, path: session.start.ref.path };
  }

  async start(input: DesignTaskStart, signal: AbortSignal) {
    signal.throwIfAborted();
    if (this.sessions.has(input.sessionId)) throw new Error('Design task already started.');
    if (input.canvasRequestId) {
      const session = this.threads.get(input.threadId);
      // A restored tab or another window can observe the same receipt after the turn ends.
      if (!session?.canvas || session.canvas.requestId !== input.canvasRequestId || session.controller.signal.aborted
        || session.start.canvasRequestId) return { kind: 'done' as const };
      if (session.start.documentId !== input.documentId || input.selection.length || designFileKey(input.ref) !== designFileKey(session.start.ref)) {
        throw new Error('This canvas request belongs to a different design.');
      }
      // Each window has a private session ID. A second or stale window cannot stop the owner.
      session.start = input;
      this.sessions.set(input.sessionId, session);
      return this.wait(session, signal);
    }
    const session = createSession(input);
    this.sessions.set(input.sessionId, session);
    const run = async () => {
      const { signal } = session.controller;
      const { document } = await this.documents.read(input.ref, signal);
      if (document.documentId !== input.documentId || input.selection.some((id) => !Object.hasOwn(document.nodes, id))) throw new Error('Design selection changed.');
      signal.throwIfAborted();
      session.workspaceRoot = await this.host.resolveOwnedRoot(input.threadId, input);
      if (!session.workspaceRoot) throw new Error('This chat belongs to another design document.');
      session.controller.signal.throwIfAborted();
      signal.throwIfAborted();
      if (this.threads.has(input.threadId)) throw new Error('This design chat is already bound to an editor.');
      this.threads.set(input.threadId, session);
      // The ordinary chat endpoint starts the turn after the editor has acknowledged this binding.
      session.ready = this.request(session, { kind: 'ready', id: randomUUID() }, signal);
      await session.ready;
    };
    void run().catch((error: unknown) => { session.next.reject(taskError(error)); void this.close(session); });
    return this.wait(session, signal);
  }

  reply(input: DesignTaskReply, signal: AbortSignal) {
    signal.throwIfAborted();
    const session = this.sessions.get(input.sessionId);
    if (input.kind === 'heartbeat') {
      // The turn may finish between polls. Only a heartbeat can acknowledge a closed session.
      if (!session || session.closing) return Promise.resolve({ kind: 'done' } as const);
      if (session.heartbeat?.id !== input.id) throw new Error('The design command is no longer active.');
      clearTimeout(session.heartbeat.lease);
      session.heartbeat = undefined;
    } else {
      if (!session || session.closing || session.pending?.id !== input.id) throw new Error('The design command is no longer active.');
      const { reply } = session.pending;
      session.next = deferred();
      session.pending = undefined;
      reply.resolve(input.result);
    }
    return this.wait(session, signal);
  }

  private async wait(session: Session, signal: AbortSignal) {
    const cancel = () => { void this.close(session); };
    signal.addEventListener('abort', cancel, { once: true });
    const next = session.next;
    // A turn can spend several minutes in browser or shell tools. Renew the idle HTTP
    // request before the transport times out, without replaying the last editor command.
    const timer = session.ready && setTimeout(() => {
      const id = randomUUID();
      session.heartbeat = { id, lease: setTimeout(cancel, editorReplyTimeoutMs) };
      // A real command can arrive while the heartbeat acknowledgement is in flight.
      session.next = deferred();
      next.resolve({ kind: 'heartbeat', id });
    }, editorPollIntervalMs);
    try { return await next.promise; }
    finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
    }
  }

  // One editor request/acknowledgement at a time. Independent agents continue sampling in parallel.
  private enqueue<T>(session: Session, operation: () => Promise<T>): Promise<T> {
    const result = session.queue.then(operation);
    session.queue = result.then(() => undefined, () => undefined);
    return result;
  }

  async bindInput({ sessionId, clientId, selection }: DesignInputBinding): Promise<null> {
    const session = this.sessions.get(sessionId);
    if (!session || session.controller.signal.aborted) throw new Error('The design editor is unavailable.');
    session.inputs.set(clientId, selection);
    return null;
  }

  async captureSelection(threadId: string, clientId: string, content: string) {
    const session = this.threads.get(threadId);
    if (!session || session.controller.signal.aborted) return;
    const ids = session.inputs.get(clientId) ?? (session.start.clientId === clientId ? session.start.selection : undefined);
    if (!ids) return;
    const snapshot = { documentId: session.start.documentId, ids: [...ids], ownerThreadId: threadId };
    const target = resolveDesignInputSelection(content, snapshot);
    if (target.status !== 'resolved') throw new Error('Selection belongs to another design.');
    await this.verifySelectionRefs(session, target.refs);
    return snapshot;
  }

  async restoreSelection(threadId: string, clientId: string, selection: RuntimeEditorSelection, refs: readonly DesignDocumentRef[]) {
    const session = this.threads.get(threadId);
    if (!session || session.controller.signal.aborted || session.start.documentId !== selection.documentId) throw new Error('The design editor is unavailable.');
    if (selection.ownerThreadId !== threadId) await this.verifySelectionRefs(session, refs);
    session.inputs.set(clientId, [...selection.ids]);
  }

  private async verifySelectionRefs(session: Session, refs: readonly DesignDocumentRef[]) {
    const { threadId, documentId } = session.start;
    for (const ref of refs) {
      if (designFileKey(ref) !== designFileKey(session.start.ref)
        && !await this.host.resolveOwnedRoot(threadId, { ref, documentId })) throw new Error('Selection belongs to another design.');
    }
    if (session.controller.signal.aborted) throw new Error('The design editor is unavailable.');
  }

  async watchCommand({ sessionId, id }: DesignCommandKey, signal: AbortSignal) {
    const pending = this.sessions.get(sessionId)?.pending;
    if (pending?.id !== id || pending.signal.aborted) return null;
    const until = AbortSignal.any([pending.signal, signal]);
    if (!until.aborted) await new Promise<void>((resolve) => until.addEventListener('abort', () => resolve(), { once: true }));
    return null;
  }

  async execute(threadId: string, name: DesignToolName, input: unknown, turnSignal: AbortSignal, turnId?: string, policy?: DesignToolPolicy) {
    if (!designToolNames.includes(name)) throw new Error('Design tool unavailable.');
    const worker = this.worker(threadId, turnId);
    const session = worker?.session ?? this.threads.get(threadId);
    if (!session || (!worker && session.canvas && session.canvas.turnId !== turnId)) throw new Error('The design editor is unavailable.');
    try {
      turnSignal.throwIfAborted();
      session.controller.signal.throwIfAborted();
      const commandSignal = worker ? AbortSignal.any([turnSignal, worker.controller.signal]) : turnSignal;
      // The join notification can be waiting for the editor in the queue. Observe cancellation
      // before entering that queue so an interrupted worker never has to wait for mounting.
      const cancelled = deferred<never>();
      const stop = () => {
        if (session.canvas && !worker) void this.close(session);
        cancelled.reject(commandSignal.reason);
      };
      commandSignal.addEventListener('abort', stop, { once: true });
      try { await Promise.race([session.ready, cancelled.promise]); }
      finally { commandSignal.removeEventListener('abort', stop); }
      return await this.enqueue(session, async () => {
        commandSignal.throwIfAborted();
        session.controller.signal.throwIfAborted();
        if (worker && this.workers.get(threadId) !== worker) throw new Error('The design agent has finished.');
        const snapshot = await session.canvas?.verify(AbortSignal.any([commandSignal, session.controller.signal]));
        const bound = worker?.participant ?? this.mainParticipant(session, policy?.inputClientId);
        // The session may outlive a queued turn. Use the dispatching turn for all its canvas participants.
        const ownerTurnId = worker ? worker.parentTurnId : turnId;
        return this.executeBound(session, bound, name, input, commandSignal, policy, snapshot, ownerTurnId);
      });
    } catch (error) {
      turnSignal.throwIfAborted();
      // An ordinary chat can continue after its attached editor and in-flight file reads close.
      if (session.canvas && session.controller.signal.aborted) throw new Error('The design editor is unavailable.', { cause: error });
      throw error;
    }
  }

  private async executeBound(session: Session, bound: Participant, name: DesignToolName, input: unknown, turnSignal: AbortSignal, policy?: DesignToolPolicy, snapshot?: DesignSnapshot, ownerTurnId?: string) {
    const networkAccess = policy?.networkAccess === true;
    const { agent, roots } = bound;
    const signal = AbortSignal.any([session.controller.signal, turnSignal]);
    signal.throwIfAborted();
    const args = designTaskRecord(input);
    // Workers cannot recover or overwrite the owner's checkpoint. Reopening a draft
    // never stages a previous edit until the caller explicitly asks to restore it.
    const store = agent || policy?.readOnly ? undefined : this.checkpoints;
    if (name === 'design_edit' && policy?.readOnly) throw new Error('Design edits are not allowed.');
    if (name === 'design_export' && policy?.readOnly) throw new Error('Design exports are not allowed.');
    const replaceCheckpoint = (trial?: DesignTrial) => {
      if (!store || session.controller.signal.aborted) return;
      session.checkpoint = store.replace(session.start, bound, trial);
      return session.checkpoint;
    };
    const restoring = name === 'design_edit' && args.action === 'restoreTrial';
    if (restoring && bound.trial) throw new Error('A trial is already active. Inspect it before trying to restore a checkpoint.');
    const restore = restoring ? await store?.read(session.start, bound, args.revision) : undefined;
    const prior = requestedTrial(restore ?? bound.trial, name, args);
    if (name === 'design_diff') {
      const diff = await this.documents.diff(session.start.ref, session.start.documentId, args, signal, session.canvas?.authorize, session.start.pageId);
      return { content: JSON.stringify(diff), containsExternalContext: true as const };
    }
    if (name === 'design_edit') validateEditArguments(args);
    if (name === 'design_inspect' && args.includeRefs !== undefined
      && (typeof args.includeRefs !== 'boolean' || (args.includeRefs && (!prior || args.mode !== 'index')))) {
      throw new Error('Use includeRefs:true with mode:"index" and the active trialId.');
    }
    const explicitRoots = name === 'design_edit' ? designEditTargetRoots(args) : undefined;
    const assets = session.canvas?.assets;
    if (name === 'design_resources') {
      if (args.unusedOnly !== undefined && (args.kind !== 'images' || typeof args.unusedOnly !== 'boolean')) {
        throw new Error('unusedOnly is a boolean for kind:"images".');
      }
      let paths: readonly string[] | undefined;
      if (args.unusedOnly) {
        // A project search also finds other drafts' assets. Only list verified imports owned by this draft.
        const saved = snapshot ?? await this.documents.read(session.start.ref, signal);
        if (saved.document.documentId !== session.start.documentId) throw new Error('Design document changed.');
        const source = assets ?? new ChatDesignAssets(session.start.ref, this.documents);
        paths = await source.images(saved.document, signal, { revision: saved.revision, trial: bound.trial, pageId: session.start.pageId });
      } else if (args.kind === 'documents' && session.canvas) paths = await session.canvas.listDocuments(signal);
      else if (args.kind === 'images' && assets && snapshot) paths = await assets.images(snapshot.document, signal);
      if (paths) return { content: JSON.stringify(designResourcePage(paths, args)), containsExternalContext: true as const };
    }
    // The renderer only needs the authorized library ID to plan the link.
    const libraryPath = session.canvas && name === 'design_edit' && args.action === 'linkLibrary'
      ? parseDesignLibraryPath(designTaskRecord(args.fields).path) : undefined;
    const libraryId = session.canvas && libraryPath ? await session.canvas.libraryId(libraryPath, signal) : undefined;
    const selecting = name === 'design_view' && args.action === 'select';
    if (selecting && args.ids === undefined) throw new Error('design_view select requires explicit ids. Use ids:[] to clear the selection.');
    const selection = selecting ? readDesignSelection(args.ids) : undefined;
    if (bound.reset && bound.selection.length) {
      const { document } = await this.documents.read(session.start.ref, signal);
      if (bound.selection.some((id) => !Object.hasOwn(document.nodes, id))) throw new Error('A referenced design layer is no longer available.');
      signal.throwIfAborted();
    }
    let baseline: DesignSnapshot['document'] | undefined;
    let requestArgs = args;
    if (name === 'design_inspect' && (args.baseRevision !== undefined || args.changesOnly !== undefined)) {
      if (args.mode !== 'audit' || args.changesOnly !== true || typeof args.baseRevision !== 'string' || !args.baseRevision) {
        throw new Error('To compare audits, supply mode:"audit", changesOnly:true and baseRevision.');
      }
      // The historical snapshot stays inside the editor bridge. Pin the current revision across the read and rendering.
      const pair = await this.documents.revisionPair(session.start.ref, session.start.documentId, args, signal, session.canvas?.authorize, session.start.pageId);
      baseline = pair.base.document;
      requestArgs = { ...args, revision: pair.current.revision };
    }
    const id = randomUUID();
    // Selecting different roots changes layer targets only. Resource access follows the original binding.
    const canEditSharedResources = !policy?.readOnly && !bound.selection.length;
    const result = await this.request(session, { kind: 'tool', id, name, args: requestArgs, baseline, agent, libraryId, networkAccess,
      activeTrialId: bound.trial?.id, canEditSharedResources, selection: bound.reset ? bound.selection : undefined,
      restore: restore && { revision: restore.revision, edits: restore.edits, operationSizes: restore.operationSizes, ids: restore.ids, refs: restore.refs } },
      agent ? session.controller.signal : signal, signal);
    bound.reset = false;
    signal.throwIfAborted();
    if (result.failed) throw new Error(result.content);
    if (name === 'design_export' && args.format === 'pptx' && args.action === 'artifact') {
      if (!result.pptx || result.plan) throw new Error('PowerPoint export unavailable.');
      const pptx = Buffer.from(result.pptx, 'base64');
      if (pptx.byteLength > maxTaskDeckBytes || pptx.toString('base64') !== result.pptx) throw new Error('Invalid PowerPoint export.');
      return { content: result.content, pptx, containsExternalContext: true as const };
    }
    // Only an acknowledged select command can retarget future writes. Use its full request,
    // since the display receipt can abbreviate large selections.
    if (!result.plan && name === 'design_edit' && args.action === 'discardTrial') {
      bound.trial = undefined;
      if (await replaceCheckpoint() === false) {
        throw new Error('Trial discarded, but its local checkpoint could not be removed.');
      }
    }
    if (selection && !result.plan) {
      bound.trial = undefined;
      if (bound.selection.length) {
        bound.roots = new Set(selection);
        bound.targets = [...bound.roots];
      }
    }
    let content = result.content;
    let designSummary: DesignTurnSummary | undefined;
    if (name === 'design_inspect' && args.includeRefs && prior) {
      content = JSON.stringify({ ...designTaskRecord(JSON.parse(content)), ...trialRefReceipt(prior.refs) });
    }
    if (name === 'design_inspect' && args.mode === 'index' && !args.trialId && !policy?.readOnly) {
      const inspection = designTaskRecord(JSON.parse(content));
      const trial = bound.trial ?? await store?.read(session.start, bound, inspection.revision);
      if (trial && trial.revision === inspection.revision) {
        const key = bound.trial ? 'activeTrial' : 'recoverableTrial';
        content = JSON.stringify({ ...inspection, [key]: { trialId: trial.id, trialOperations: trial.scopes.length } });
      }
    }
    if (result.plan) {
      if (name !== 'design_edit' || result.plan.revision !== args.revision) throw new Error('Unexpected design mutation.');
      if (args.action === 'discardTrial') throw new Error('Design edits are not allowed.');
      const plan = extendDesignTrial(id, args, result.plan, prior);
      const { revision, edits, operationSizes, scopes } = plan;
      const includeDiff = args.includeDiff === true || (args.responseMode === 'full' && args.includeDiff !== false);
      const onlyDeletes = scopes.every(scope => scope.action === 'delete');
      if (assets && session.canvas && snapshot) {
        const base = snapshot.revision === revision ? snapshot : await session.canvas.verify(signal);
        await assets.check(base.document, edits, signal);
      }
      if (session.canvas) {
        for (const edit of edits) {
          if (edit.kind === 'linkLibrary' && (edit.path !== libraryPath || edit.documentId !== libraryId
            || await session.canvas.libraryId(edit.path, signal) !== libraryId)) throw new Error('Unauthorized design library.');
        }
      }
      const summary = designTaskRecord(JSON.parse(content || '{}'));
      let savedRevision = revision;
      const dryRun = args.dryRun === true || restoring;
      let refresh: Record<string, unknown> = {};
      let diff: ReturnType<typeof designDocumentDiff> | undefined;
      let removedCount: number | undefined;
      if (edits.length || dryRun || prior || args.where !== undefined || includeDiff) {
        let base: DesignSnapshot['document'] | undefined;
        const allowed = new Set(roots);
        const turn = !session.canvas && ownerTurnId ? { threadId: session.start.threadId, turnId: ownerTurnId } : undefined;
        session.saving = this.documents.commit({ ref: session.start.ref, expectedRevision: revision, edits, pageId: session.start.pageId }, signal, {
          dryRun, operationSizes, turn,
          async authorize(document, file) {
            await session.canvas?.authorize(document.documentId, file);
            if (document.documentId !== session.start.documentId) throw new Error('Design document changed.');
            if ((includeDiff || onlyDeletes) && !dryRun) base = document;
          },
          checkOperation(document, changes, index) {
            // Only a direct editor gesture may record a choice, including in whole-document tasks.
            if (changes.some((edit) => edit.kind === 'setBoardAdoption')) throw new Error('Only the user can adopt a design alternative.');
            if (!networkAccess && !dryRun) checkDesignWebEdits(document, changes);
            if (explicitRoots) {
              if ([...explicitRoots].some((id) => !Object.hasOwn(document.nodes, id))
                || changes.some((edit) => edit.kind !== (args.action === 'delete' ? 'remove' : 'update'))) throw new Error('Invalid retargeted edit.');
              checkDesignTaskEdits(document, changes, explicitRoots, scopes[index]);
            } else if (bound.selection.length) {
              // A root destination belongs only to the operation that requested it.
              for (const id of checkDesignTaskEdits(document, changes, allowed, scopes[index])) allowed.add(id);
            }
          },
        });
        try {
          const saved = await session.saving;
          savedRevision = saved.revision;
          if (turn && savedRevision !== revision) {
            const change = saved.turnHistory?.find((item) => item.threadId === turn.threadId && item.turnId === turn.turnId);
            // The transcript may retain counts, but only live document history grants undo/redo.
            if (change) designSummary = parseDesignTurnSummary(change);
          }
          if (base && includeDiff) diff = designDocumentDiff(base, saved.document, revision, savedRevision);
          if (base && onlyDeletes) removedCount = Object.keys(base.nodes).length - Object.keys(saved.document.nodes).length;
          if (!dryRun) for (const id of allowed) roots.add(id);
        } catch (error) {
          if (error instanceof FeatureOperationFailure && error.code === 'REVISION_CONFLICT') {
            throw new Error(JSON.stringify({ applied: false, error: error.message, code: error.code }));
          }
          throw error;
        } finally { session.saving = undefined; }
        if (dryRun) {
          // Only expose the renderer's candidate after the file lock, revision and scope checks have succeeded.
          const ack = await this.request(session, { kind: 'trialReady', trialId: id, agent, id: randomUUID() },
            agent ? session.controller.signal : signal, signal);
          if (ack.failed) throw new Error(ack.content);
        } else if (edits.length) {
          // The save already succeeded. A lost canvas acknowledgement must not invite a duplicate write.
          try {
            const ack = await this.request(session, { kind: 'applied', revision: savedRevision, agent, id: randomUUID() }, session.controller.signal);
            refresh = ack.failed ? { refreshed: false } : designTaskRecord(JSON.parse(ack.content || '{}'));
          } catch { refresh = { refreshed: false }; }
        }
      }
      const staged = stagesDesignTrial(args) || restoring;
      let checkpointed: boolean | undefined;
      if (staged) {
        bound.trial = plan;
        if (edits.length) checkpointed = await replaceCheckpoint(plan);
        else await replaceCheckpoint();
      } else if (!dryRun) {
        bound.trial = undefined;
        await replaceCheckpoint();
      }
      const annotationId = dryRun ? undefined : edits.find((edit) => edit.kind === 'addAnnotation')?.annotationId;
      const compact = args.responseMode === 'compact';
      const layout = dryRun && summary.layout ? designTaskRecord(summary.layout) : undefined;
      const feedback = dryRun || !edits.length ? summary.feedback : refresh.feedback;
      const insertedCount = dryRun ? summary.insertedCount : refresh.insertedCount;
      // Reuse the bounded layout details instead of transporting the same inserted tree twice.
      const inserted = dryRun && args.responseMode === 'full' && Array.isArray(layout?.layers)
        ? layout.layers.filter(layer => layer.temporary && !layer.projected) : refresh.inserted;
      const delta = compact && dryRun && !restoring && !args.includeRefs;
      content = JSON.stringify({ revision: savedRevision, applied: savedRevision !== revision, ids: summary.ids,
        ...trialRefReceipt(plan.refs, delta ? prior : undefined),
        created: insertedCount, issues: layout?.issueCount,
        ...(args.action === 'delete' && summary.removal ? designTaskRecord(summary.removal) : {}),
        checkpointed, trialId: staged ? id : undefined, trialOperations: staged ? scopes.length : undefined,
        feedback: compact && !args.feedbackIds && Array.isArray(feedback) ? feedback.slice(0, 2) : feedback, advice: refresh.advice,
        warnings: summary.warnings, operations: summary.operations, count: onlyDeletes ? undefined : summary.count,
        matchedCount: summary.matchedCount, matchedIds: summary.matchedIds, diff, changes: summary.changes, validated: dryRun || undefined, layout,
        refreshed: refresh.refreshed, insertedCount, inserted, updated: refresh.updated, removedCount, annotationId });
    }
    const image = name === 'design_preview' ? result.image : undefined;
    return { content, containsExternalContext: true as const, ...(designSummary ? { data: { designSummary } } : {}),
      ...(image ? { attachments: [{ id, name: 'selection.png', type: 'image/png', url: image,
        size: Buffer.from(image.slice('data:image/png;base64,'.length), 'base64').length }] } : {}) };
  }

  private async request(session: Session, step: Exclude<DesignTaskStep, { kind: 'done' | 'heartbeat' }>, signal: AbortSignal, commandSignal = signal): Promise<DesignTaskResult> {
    signal.throwIfAborted();
    if (session.pending) throw new Error('Another design command is pending.');
    const reply = deferred<DesignTaskResult>();
    const finished = new AbortController();
    session.pending = { id: step.id, reply, signal: AbortSignal.any([commandSignal, finished.signal]) };
    const cancel = () => { void this.close(session); };
    signal.addEventListener('abort', cancel, { once: true });
    // A window may disappear between receiving its command and returning its plan.
    const lease = setTimeout(cancel, session.canvas && step.kind === 'ready' ? 30_000 : editorReplyTimeoutMs);
    try {
      session.next.resolve(step);
      return await reply.promise;
    } finally {
      finished.abort();
      clearTimeout(lease);
      signal.removeEventListener('abort', cancel);
    }
  }

  async stop(id: string): Promise<null> {
    const session = this.sessions.get(id);
    if (session) await this.close(session);
    return null;
  }

  private close(session: Session) {
    // Disconnect and the explicit handoff request can arrive together. Both must drain the same save.
    return session.closing ??= Promise.resolve().then(() => this.finish(session));
  }

  private async finish(session: Session) {
    clearTimeout(session.heartbeat?.lease);
    if (!session.controller.signal.aborted) {
      session.controller.abort();
      const reason = new Error('The editor ended the design task.');
      session.pending?.reply.reject(reason);
      session.next.resolve({ kind: 'done' });
    }
    const children = [...this.workers.values()].filter((worker) => worker.session === session);
    for (const { agent } of children) this.workers.delete(agent.threadId);
    await Promise.all(children.map(({ agent }) => this.host.cancel(agent.threadId, agent.turnId).catch(() => undefined)));
    // A replacement session for this conversation must not race a late checkpoint rename.
    await session.checkpoint;
    if (!session.canvas && this.threads.get(session.start.threadId) === session) {
      await this.host.cancel(session.start.threadId).catch(() => undefined);
      if (this.threads.get(session.start.threadId) === session) this.threads.delete(session.start.threadId);
    }
    await session.saving?.catch(() => undefined);
    if (this.sessions.get(session.start.sessionId) === session) this.sessions.delete(session.start.sessionId);
  }

  async dispose() {
    await Promise.all([...new Set([...this.threads.values(), ...this.sessions.values()])].map((session) => this.close(session)));
    this.threads.clear();
  }
}

function taskError(error: unknown) {
  return new FeatureOperationFailure({ code: 'INVALID_INPUT', message: error instanceof Error ? error.message : String(error), retryable: false });
}
