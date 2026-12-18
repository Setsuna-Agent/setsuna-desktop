import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { designDocumentVersion, type DesignSnapshot } from '../../src/contracts/index.js';
import { DesignTasks } from '../../src/runtime/design-tasks.js';

const minute = 60_000;

afterEach(() => vi.useRealTimers());

function editorConnection() {
  const cancel = vi.fn(async () => {});
  const ref = { projectId: 'project', path: 'canvas.design.json' };
  const snapshot: DesignSnapshot = { document: { schemaVersion: designDocumentVersion, documentId: 'canvas', rootIds: [], nodes: {} },
    revision: '1', canUndo: false, canRedo: false };
  const tasks = new DesignTasks({ cancel, resolveOwnedRoot: async () => process.cwd() },
    { read: async () => snapshot, withSnapshot: vi.fn(), commit: vi.fn(), diff: vi.fn(), revisionPair: vi.fn() });
  const sessionId = randomUUID();
  const signal = new AbortController().signal;
  const bind = async (canvasRequestId?: string) => {
    const ready = await tasks.start({ sessionId, canvasRequestId, documentId: 'canvas', threadId: 'design-chat', ref, selection: [] }, signal);
    if (ready.kind !== 'ready') throw new Error('Expected the editor binding.');
    return ready.id;
  };
  const reply = (id: string, content = '') => tasks.reply({ sessionId, id, result: { content } }, signal);
  const renew = (id: string) => tasks.reply({ sessionId, id, kind: 'heartbeat' }, signal);
  return { tasks, sessionId, ref, bind, reply, renew, signal, cancel };
}

it('keeps a design turn alive through long periods without a canvas command and delivers a command during renewal', async () => {
  vi.useFakeTimers();
  const { tasks, sessionId, bind, reply, renew, signal, cancel } = editorConnection();
  try {
    let waiting = reply(await bind());
    let heartbeatId = '';
    const start = Date.now();
    for (;;) {
      // Electron closes a local request that has received no headers for five minutes.
      const connectionTimeout = setTimeout(() => { void tasks.stop(sessionId); }, 5 * minute);
      try {
        await vi.advanceTimersToNextTimerAsync();
        const next = await waiting;
        if (next.kind !== 'heartbeat') throw new Error('The idle editor connection ended.');
        heartbeatId = next.id;
      } finally { clearTimeout(connectionTimeout); }
      if (Date.now() - start >= 6 * minute) break;
      waiting = renew(heartbeatId);
    }

    const inspection = tasks.execute('design-chat', 'design_inspect', {}, signal);
    // Hold the editor acknowledgement in transit while the tool queues its command.
    const inTransit = Promise.withResolvers<void>();
    const delivery = inTransit.promise.then(() => renew(heartbeatId));
    setTimeout(inTransit.resolve, 100);
    await vi.advanceTimersToNextTimerAsync();
    const command = await delivery;
    if (command.kind !== 'tool' || command.name !== 'design_inspect') throw new Error('The queued inspection was lost.');
    waiting = reply(command.id, 'layer details');
    await expect(inspection).resolves.toMatchObject({ content: 'layer details' });
    expect(cancel).not.toHaveBeenCalled();
    await tasks.stop(sessionId);
    await expect(waiting).resolves.toEqual({ kind: 'done' });
    expect(cancel).toHaveBeenCalledExactlyOnceWith('design-chat');
  } finally { await tasks.dispose(); }
});

it('releases the design turn if the editor disappears between polls', async () => {
  vi.useFakeTimers();
  const { tasks, bind, reply, renew, cancel } = editorConnection();
  try {
    const waiting = reply(await bind());
    await vi.advanceTimersToNextTimerAsync();
    const next = await waiting;
    if (next.kind !== 'heartbeat') throw new Error('Expected an idle editor response.');
    await vi.advanceTimersByTimeAsync(5 * minute);
    expect(cancel).toHaveBeenCalledExactlyOnceWith('design-chat');
    await expect(renew(next.id)).resolves.toEqual({ kind: 'done' });
  } finally { await tasks.dispose(); }
});

it('ends an abandoned canvas and its pending inspection without cancelling the chat that opened it', async () => {
  vi.useFakeTimers();
  const { tasks, ref, bind, reply, renew, signal, cancel } = editorConnection();
  const reading = Promise.withResolvers<void>();
  try {
    const receipt = await tasks.openChatCanvas('design-chat', { ref, documentId: 'canvas' }, {
      turnId: 'turn', listDocuments: vi.fn(), libraryId: vi.fn(), authorize: vi.fn(),
      verify(signal) {
        reading.resolve();
        return new Promise<DesignSnapshot>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      },
    }, signal);
    // A child interrupted before mount must not hold up cancellation or greet the editor later.
    const worker = { threadId: 'child', turnId: 'child-turn', name: 'Navigation', colorIndex: 0 };
    tasks.join('design-chat', worker, 'turn');
    const controller = new AbortController();
    const childRead = tasks.execute(worker.threadId, 'design_inspect', {}, controller.signal, worker.turnId);
    controller.abort();
    await expect(childRead).rejects.toMatchObject({ name: 'AbortError' });
    await tasks.leave(worker.threadId, worker.turnId);
    const waiting = reply(await bind(receipt));
    await vi.advanceTimersToNextTimerAsync();
    const next = await waiting;
    if (next.kind !== 'heartbeat') throw new Error('Expected an idle editor response.');
    expect(tasks.chatCanvasRole('design-chat', 'turn')).toBe('owner');
    const inspection = tasks.execute('design-chat', 'design_inspect', {}, signal, 'turn');
    const failed = expect(inspection).rejects.toMatchObject({ name: 'Error', message: 'The design editor is unavailable.' });
    await reading.promise;
    await vi.advanceTimersByTimeAsync(5 * minute);
    await failed;
    expect(tasks.chatCanvasRole('design-chat', 'turn')).toBeUndefined();
    expect(cancel).not.toHaveBeenCalled();
    await expect(renew(next.id)).resolves.toEqual({ kind: 'done' });
  } finally { await tasks.dispose(); }
});
