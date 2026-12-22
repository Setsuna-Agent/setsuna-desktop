import type { FeatureOperationTransport } from '@setsuna-desktop/feature-core/operation';
import * as api from '../../contracts/index.js';
import { accepts, resolveInput, type ElementNode, type Frame, type InputValue, type QueuedInput, type ResourceMap } from '../jsx/protocol.js';
import { displayAnswer } from '../jsx/display.js';
import { viewEnds } from '../jsx/compiler.js';
import { AnswerWorker } from './worker.js';
import { recall, remember } from './answerCache.js';
import { loadAnswer, needsImages, persistAnswer } from './answerPersistence.js';

type Snapshot = {
  frame?: Frame; failed?: boolean; pendingInput?: boolean; block?: api.Block; saved?: api.Snapshot;
};

export class AnswerSession {
  private worker?: AnswerWorker;
  private snapshot: Snapshot = {};
  private listeners = new Set<() => void>();
  private events: QueuedInput[] = [];
  private cachedRevision?: number;
  private displayEnd = 0;
  private attempted = 0;
  private committed = '';
  private source = '';
  private closed = false;
  private finished = false;
  private visible = false;
  private busy = false;
  private dirty = false;
  private epoch = 0;
  private seconds = 0;
  private state: Frame['state'] = {};
  private resources?: ResourceMap;
  private timer?: ReturnType<typeof setTimeout>;
  private tick?: ReturnType<typeof setTimeout>;
  private ready = false;
  private approved: api.SavedValues = {};
  private cacheKey: string;
  private abort = new AbortController();
  private focused = false;

  constructor(private transport: FeatureOperationTransport, private location: api.Location | undefined, surface: string) {
    this.cacheKey = JSON.stringify([surface, location]);
  }

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  read = () => this.snapshot;
  values = () => ({ ...this.approved });
  finalized = (code: string) => this.finished && this.closed && this.source === code &&
    this.committed === code && !!this.snapshot.saved;
  private publish(next: Snapshot) {
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }

  update(source: string, closed: boolean, finished: boolean) {
    if (this.source === source && closed === this.closed && finished === this.finished) return;
    // Markdown owns the closing fence. Its removal can shorten the uncommitted
    // tail with any delimiter or indentation, without changing a displayed view.
    const closing = closed && !this.closed && this.source.startsWith(source) && source.startsWith(this.committed);
    const appended = source.startsWith(this.source);
    const from = appended ? this.source.length : 0;
    if (!appended && !closing) {
      this.pause();
      this.dirty = false;
      this.committed = '';
      this.displayEnd = this.attempted = 0;
      this.cachedRevision = undefined;
      this.state = {};
      this.approved = {};
      this.resources = undefined;
      this.seconds = 0;
      this.publish({});
      remember(this.cacheKey);
    }
    this.source = source;
    this.closed = closed;
    this.finished = finished;
    if (!this.committed) {
      const cached = recall(this.cacheKey, source);
      if (cached) {
        this.cachedRevision = cached.revision;
        this.committed = cached.source;
        this.state = cached.state;
        this.approved = cached.approved;
        this.seconds = cached.seconds;
      }
    }
    if (!closed && (!source.includes('\n', from) ||
      !viewEnds(source, this.committed.length || this.displayEnd, this.attempted).length)) return;
    // A failed streaming candidate must not block a later complete view.
    if (this.snapshot.failed) this.publish({ frame: this.snapshot.frame });
    this.dirty = true;
    if (closed) { clearTimeout(this.timer); this.timer = undefined; void this.pump(); }
    else this.timer ??= setTimeout(() => { this.timer = undefined; void this.pump(); }, 50);
  }

  setVisible(visible: boolean) {
    this.visible = visible;
    if (!visible) this.pause();
    else this.wake();
  }
  setFocus(focused: boolean) {
    this.focused = focused;
    this.worker?.setFocus(focused);
    if (focused) this.wake();
  }
  wake = () => {
    this.worker?.touch();
    if (!this.worker && this.source && (this.committed || this.dirty)) {
      this.dirty = true;
      void this.pump();
    }
  };
  private pause = () => {
    ++this.epoch;
    clearTimeout(this.timer);
    clearTimeout(this.tick);
    this.timer = undefined;
    this.abort.abort();
    this.abort = new AbortController();
    this.worker?.dispose();
    this.worker = undefined;
    // The first run may have consumed the pending source without committing a frame.
    // Reconsider its view boundaries on resume, including an unfinished stream.
    if (this.busy && !this.committed) {
      this.dirty = true;
      this.attempted = this.displayEnd;
    }
    this.ready = this.busy = false;
    this.events = [];
    if (this.committed) remember(this.cacheKey, { source: this.committed, revision: this.snapshot.saved?.revision, state: this.state,
      approved: this.approved, seconds: this.seconds });
  };

  dispatch(frame: Frame, node: ElementNode, handler: number, value: InputValue) {
    if (!this.visible || this.snapshot.failed) return;
    const { props } = node;
    if (props.onChange !== undefined && !accepts(node, value)) return;
    const key = props.onChange === handler ? frame.bindings[handler] : undefined;
    const event = { frame, node, handler, value, key };
    const last = this.events.at(-1);
    if (last?.node === node && props.onChange !== undefined && node.tag !== 'EditableTable') this.events[this.events.length - 1] = event;
    else if (this.events.length < 32) this.events.push(event);
    else return;
    // The visible input can be ahead of the guest's computed message until the next frame.
    if (this.finished && !this.snapshot.pendingInput) this.publish({ ...this.snapshot, pendingInput: true });
    this.wake();
    void this.pump();
  }

  private needsRead() {
    return !this.resources || (this.finished && !this.snapshot.saved) ||
      (this.dirty && !this.resources.images && needsImages(this.source));
  }

  private async load(epoch: number) {
    if (!this.location) throw Error('Missing answer source');
    const result = await loadAnswer(this.transport, this.location, this.source, this.finished);
    if (epoch !== this.epoch) return;
    this.resources = result.resources;
    if (!result.saved) return;
    const { block, saved } = result;
    if (!this.committed || (this.cachedRevision !== undefined && saved.revision !== this.cachedRevision)) {
      this.state = saved.values;
      this.approved = { ...saved.values };
    }
    this.publish({ ...this.snapshot, block, saved });
  }

  private async pump(tick = false) {
    if (this.busy || !this.visible || this.snapshot.failed || !(this.dirty || tick || this.events.length)) return;
    this.busy = true;
    clearTimeout(this.tick);
    const epoch = this.epoch;
    const closed = this.closed;
    try {
      // A complete display prefix is usable immediately. If later views add
      // computation, the VM must receive the whole program and own its callbacks.
      if (!this.worker && !this.committed) {
        const result = displayAnswer(this.source, this.closed, this.displayEnd, this.attempted);
        this.attempted = this.source.lastIndexOf('\n') + 1;
        if (result.type !== 'program') {
          this.dirty = false;
          if (result.type === 'display') {
            this.displayEnd = result.committed.length;
            this.publish({ frame: result.frame });
          }
          return;
        }
      }
      if (this.needsRead()) await this.load(epoch);
      if (epoch !== this.epoch) return;
      const worker = this.worker ?? await AnswerWorker.acquire(this.pause, this.abort.signal);
      if (epoch !== this.epoch) { worker.dispose(); return; }
      this.worker = worker;
      worker.setFocus(this.focused);
      // A later view may introduce images or finish the turn during either await.
      // Leave that revision dirty until its own resource and state read completes.
      if (!this.resources || this.needsRead()) { this.dirty = true; return; }
      // Recreate the same callback table before delivering input to a reclaimed VM.
      const rebuilding = !this.ready && !!this.committed;
      const event = this.ready ? this.events.shift() : undefined;
      const source = rebuilding || event || tick ? this.committed : this.source;
      const final = rebuilding || !!event || tick || this.closed;
      if (!event && !tick && (!rebuilding || source === this.source)) this.dirty = false;
      if (!final) this.attempted = source.lastIndexOf('\n') + 1;
      const callback = event && this.snapshot.frame && resolveInput(this.snapshot.frame, event);
      if (event && !callback) return;
      const input = { source, final, resources: this.resources, state: this.state, seconds: this.seconds, tick, event: callback };
      let reply;
      try {
        reply = await worker.run(input);
      } catch (error) {
        // A previously saved subset can violate a dependent input's limits. Start at
        // defaults once and retain the revision so the user can still reset or save.
        if (this.epoch !== epoch || this.ready || !this.snapshot.saved || !Object.keys(this.state).length) throw error;
        this.approved = {};
        reply = await worker.run({ ...input, state: {} });
      }
      if (this.epoch !== epoch || !reply) return;
      this.ready = true;
      this.committed = reply.committed;
      this.state = reply.frame.state;
      // Text and multi-select labels stay local, including when bound directly to state.
      if (event?.key && (typeof event.value === 'number' || typeof event.value === 'boolean') && this.state[event.key] === event.value) {
        this.approved[event.key] = event.value;
      }
      for (const key of Object.keys(this.approved)) if (this.state[key] !== this.approved[key]) delete this.approved[key];
      this.publish({ ...this.snapshot, frame: reply.frame, pendingInput: this.events.length > 0 });
    } catch {
      if (epoch === this.epoch) {
        this.pause();
        // The closing fence can arrive while a streaming candidate is in flight.
        if (!closed && this.closed) {
          this.dirty = true;
          void this.pump();
          return;
        }
        // Retain verified output without callbacks or host actions. On a fresh
        // mount only the literal reader may recover a complete display prefix.
        let frame = this.snapshot.frame;
        if (!frame && this.closed) {
          const prefix = displayAnswer(this.source, false);
          if (prefix.type === 'display') frame = prefix.frame;
        }
        this.publish({ failed: true, frame });
      }
    } finally {
      if (epoch === this.epoch) {
        this.busy = false;
        if (this.dirty || this.events.length) void this.pump();
        else {
          if (this.snapshot.pendingInput) this.publish({ ...this.snapshot, pendingInput: false });
          this.animate();
        }
      }
    }
  }

  private animate() {
    const fps = this.snapshot.frame?.fps;
    if (!fps || !this.ready || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const start = performance.now();
    this.tick = setTimeout(() => {
      this.seconds += (performance.now() - start) / 1000;
      void this.pump(true);
    }, 1000 / fps);
  }

  async persist(values: api.SavedValues | null) {
    const { block, saved } = this.snapshot;
    if (!block || !saved) return;
    let updated = false;
    await persistAnswer(this.transport, { block, saved }, values, result => {
      if (this.snapshot.block !== block || this.snapshot.saved!.revision > result.revision) return;
      this.publish({ ...this.snapshot, saved: result });
      updated = true;
    });
    if (updated && !values) {
      this.pause();
      remember(this.cacheKey);
      this.approved = {};
      this.state = {};
      this.seconds = 0;
      this.committed = '';
      this.dirty = true;
      this.wake();
    }
  }
}
