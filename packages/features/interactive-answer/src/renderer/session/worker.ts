import { validateFrame, type Reply, type Run } from '../jsx/protocol.js';

const active = new Set<AnswerWorker>();
const waiting = new Set<() => void>();
function schedule() {
  // Let the first frame reach the owning session before another visible block reclaims its VM.
  queueMicrotask(() => waiting.values().next().value?.());
}

// Own exactly one ordered stream of replies per Worker. Termination invalidates the pending request.
export class AnswerWorker {
  private worker: Worker;
  private ready: Promise<Reply>;
  private cancel?: () => void;
  private disposed = false;
  private occupied = true;
  private focused = false;
  static async acquire(evict: () => void, signal: AbortSignal): Promise<AnswerWorker> {
    while (active.size >= 3) {
      signal.throwIfAborted();
      const idle = [...active].find(worker => !worker.focused && !worker.occupied);
      if (idle) { idle.evict(); break; }
      await new Promise<void>(resolve => {
        const resume = () => { waiting.delete(resume); signal.removeEventListener('abort', resume); resolve(); };
        waiting.add(resume);
        signal.addEventListener('abort', resume, { once: true });
      });
    }
    signal.throwIfAborted();
    try { return new AnswerWorker(evict); }
    catch (error) { schedule(); throw error; }
  }
  setFocus(focused: boolean) {
    this.focused = focused;
    if (!focused) schedule();
  }
  private constructor(private evict: () => void) {
    this.worker = new Worker(new URL('../worker/entry.ts', import.meta.url), { type: 'module' });
    active.add(this);
    this.ready = this.receive(3000);
  }
  touch() {
    if (!this.disposed) { active.delete(this); active.add(this); }
  }
  dispose() {
    this.disposed = true;
    this.cancel?.();
    active.delete(this);
    this.worker.terminate();
    schedule();
  }
  private receive(timeout: number): Promise<Reply> {
    return new Promise(resolve => {
      const finish = (reply: Reply) => {
        clearTimeout(timer);
        this.cancel = undefined;
        this.worker.onmessage = this.worker.onerror = this.worker.onmessageerror = null;
        resolve(reply);
      };
      const timer = setTimeout(() => finish({ type: 'failed' }), timeout);
      this.cancel = () => finish({ type: 'failed' });
      this.worker.onmessage = event => finish(event.data);
      this.worker.onerror = this.worker.onmessageerror = this.cancel;
    });
  }
  async run(input: Run) {
    this.occupied = true;
    try { return await this.exchange(input); }
    finally { this.occupied = false; schedule(); }
  }
  private async exchange(input: Run) {
    if ((await this.ready).type !== 'ready' || this.disposed) throw Error('worker unavailable');
    const result = this.receive(300);
    this.worker.postMessage(input);
    const reply = await result;
    if (reply.type === 'failed' || reply.type === 'ready') throw Error('worker failed');
    if (reply.type !== 'frame') return null;
    if (!input.source.startsWith(reply.committed) || (input.final && input.source !== reply.committed)) throw Error('source');
    validateFrame(reply.frame, input.resources);
    return reply;
  }
}
