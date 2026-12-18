import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { expect, it } from 'vitest';
import { loadYoga } from 'yoga-layout/load';
import { createRuntimeServerTestHarness } from '../../../../desktop-runtime/test/support/runtime-server/harness.js';
import { readRequestText } from '../../../../desktop-runtime/test/support/runtime-server/shared.js';
import { chatDesignResult, designDocumentVersion, designMentionText, type DesignDocumentRef, type DesignSnapshot } from '../../src/contracts/index.js';
import type { DesignTaskClient } from '../../src/contracts/design-task.js';
import { runDesignSelectionTask, type DesignTaskView } from '../../src/renderer/agent/design-selection-task.js';
import { emptyDesignLibraryResources } from '../../src/renderer/components/design-library-resources.js';
import { resolveDesignScene } from '../../src/renderer/design-layout.js';

it.each(['design', 'main'] as const)('dispatches named designers in %s chat and recovers a concurrent edit without overwriting the other board', async (surface) => {
  const harness = await createRuntimeServerTestHarness();
  const boards = [{ id: 'nav', name: '导航' }, { id: 'chart', name: '图表' }];
  const releaseWrites = Promise.withResolvers<void>();
  const bothRead = Promise.withResolvers<void>();
  const reading = new Set<string>();
  const focuses = new Map<string, { board: string | null; color: number }>();
  let conflicts = 0;
  let spawned = 0;
  let callId = 0;
  let reference = '';
  let attemptedDispatch = false;
  let opened = false;
  const childTools = new Set<string>();
  const provider = createServer(async (req, res) => {
    const body = JSON.parse(await readRequestText(req)) as {
      messages: { role: string; content: string }[]; tools?: { function: { name: string } }[];
    };
    const names = body.tools?.map((tool) => tool.function.name) ?? [];
    const child = boards.find(({ id }) => body.messages.some((m) => m.role === 'user' && JSON.stringify(m.content).includes('work_on_' + id)));
    const tools = body.messages.filter((m) => m.role === 'tool');
    let call: { name: string; args: unknown } | undefined;
    if (child && names.includes('design_edit')) {
      names.forEach((name) => childTools.add(name));
      const last = tools.at(-1)?.content;
      if (!last) call = { name: 'design_view', args: { action: 'select', ids: [child.id] } };
      else if (tools.length === 1) call = { name: 'design_inspect', args: {} };
      else if (last.includes('REVISION_CONFLICT')) {
        conflicts++;
        call = { name: 'design_inspect', args: {} };
      } else if (last.includes('"layers"')) {
        const { revision } = JSON.parse(last);
        reading.add(child.id);
        if (reading.size === boards.length) bothRead.resolve();
        await releaseWrites.promise;
        call = { name: 'design_edit', args: { action: 'update', revision, fields: { name: child.name } } };
      }
    } else if (!child && surface === 'main' && !opened && names.includes('chat_design')) {
      if (!attemptedDispatch) {
        attemptedDispatch = true;
        call = { name: 'spawn_agent', args: { name: '导航', prompt: 'Design in ' + reference } };
      } else {
        opened = true;
        call = { name: 'chat_design', args: { action: 'open', reference } };
      }
    } else if (!child && names.includes('spawn_agent') && spawned < boards.length) {
      const { name, id } = boards[spawned++];
      call = { name: 'spawn_agent', args: { name, prompt: 'work_on_' + id } };
    }
    const delta = call ? { tool_calls: [{ id: 'call_' + ++callId, index: 0, type: 'function',
      function: { name: call.name, arguments: JSON.stringify(call.args) } }] } : { content: 'Done.' };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: call ? 'tool_calls' : 'stop' }] }) + '\n\ndata: [DONE]\n\n');
  });
  const live = new AbortController();
  let exchange: Promise<void> | undefined;
  try {
    await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve));
    const address = provider.address();
    if (!address || typeof address === 'string') throw new Error('Missing test port.');
    await harness.configureOpenAiProvider('designer', 'http://127.0.0.1:' + address.port + '/v1');
    const root = path.join(harness.runtimeDataDir, 'project');
    await mkdir(root);
    const post = (url: string, body: unknown, signal?: AbortSignal) => harness.runtimeFetch(url, { method: 'POST', body: JSON.stringify(body), signal });
    const project = await post('/v1/projects', { name: 'Design', path: root });
    const ref = { projectId: project.id as string, path: 'team.design.json' };
    const frame = { kind: 'frame', y: 0, width: 100, height: 100, childIds: [] };
    await writeFile(path.join(root, ref.path), JSON.stringify({ schemaVersion: designDocumentVersion, documentId: 'team',
      rootIds: boards.map((b) => b.id), nodes: { nav: { ...frame, x: 0 }, chart: { ...frame, x: 200 } } }));
    const base = '/v1/features/design';
    const owner = { ref, documentId: 'team' };
    reference = designMentionText(owner);
    const { id: threadId } = surface === 'design' ? await post(base + '/conversations', owner) : await post('/v1/threads', { projectId: project.id });
    const startParent = () => post('/v1/threads/' + threadId + '/turns', { input: 'Divide the canvas work.' });
    const mainTurn = surface === 'main' ? await startParent() : undefined;
    let canvasRequestId: string | undefined;
    let editorRef: DesignDocumentRef = ref;
    if (mainTurn) {
      const thread = await harness.waitForThread(threadId, (thread) => thread.messages.some((message) =>
        message.toolRuns?.some((run) => chatDesignResult(run.data)?.canvasRequestId)));
      const runs = thread.messages.flatMap((message) => message.toolRuns ?? []);
      expect(runs.find((run) => run.name === 'spawn_agent')?.status).toBe('error');
      canvasRequestId = chatDesignResult(runs.find((run) => run.name === 'chat_design')?.data)!.canvasRequestId;
      editorRef = await harness.runtimeFetch(base + '/documents/resource-root?' + new URLSearchParams(ref));
    }
    const client: DesignTaskClient = { bindInput: (input, signal) => post(base + '/tasks/bind-input', input, signal),
      watchCommand: (input, signal) => post(base + '/tasks/watch-command', input, signal),
      start: (input, signal) => post(base + '/tasks', input, signal),
      reply: (input, signal) => post(base + '/tasks/reply', input, signal), stop: (sessionId) => post(base + '/tasks/stop', { sessionId }) };
    const read = () => harness.runtimeFetch(base + '/documents?' + new URLSearchParams(ref)) as Promise<DesignSnapshot>;
    let snapshot = await read();
    const layoutEngine = await loadYoga();
    const ready = Promise.withResolvers<void>();
    exchange = runDesignSelectionTask({ client, ref: editorRef, canvasRequestId, selection: mainTurn ? [] : ['nav'], threadId, signal: live.signal, onReady: ready.resolve,
      synchronize: async () => snapshot = await read(), view(): DesignTaskView {
        const { document } = snapshot;
        return { document, projected: document, layoutEngine, resources: emptyDesignLibraryResources,
          scene: resolveDesignScene(layoutEngine, document, () => ({ width: 0, height: 0 })),
          preview: async () => { throw new Error('Unexpected preview.'); },
          showFocus(targets, _deleted, agent) {
            if (!agent) return;
            if (targets?.length) focuses.set(agent.name, { board: targets[0].boardId, color: agent.colorIndex });
            else focuses.delete(agent.name);
          },
        };
      } }).catch((error) => { if (!live.signal.aborted) throw error; });
    await Promise.race([ready.promise, exchange]);
    const turn = mainTurn ?? await startParent();
    const completed = harness.waitForCompletedTurn(threadId, turn.turnId);
    await Promise.race([bothRead.promise, completed]);
    expect(focuses.get('导航')?.board).toBe('nav');
    expect(focuses.get('图表')?.board).toBe('chart');
    expect(focuses.get('导航')?.color).not.toBe(focuses.get('图表')?.color);
    releaseWrites.resolve();
    await completed;
    expect(conflicts).toBe(1);
    expect((await read()).document.nodes).toMatchObject({ nav: { name: '导航' }, chart: { name: '图表' } });
    await expect.poll(() => focuses.size).toBe(0);
    expect(await post(base + '/conversations/list', owner)).toEqual(mainTurn ? [] : [expect.objectContaining({ id: threadId })]);
    if (mainTurn) {
      expect(childTools.has('exec_command')).toBe(false);
      expect(childTools.has('chat_design')).toBe(false);
    } else {
      const saved = await read();
      const ownerTurn = { threadId, turnId: turn.turnId };
      expect(saved.turnHistory).toMatchObject([{ ...ownerTurn, updated: 2, direction: 'undo', available: true }]);
      const navigate = (direction: 'undo' | 'redo', expectedRevision: string) =>
        post(base + '/documents/history', { ref, turn: ownerTurn, direction, expectedRevision });
      const undone = await navigate('undo', saved.revision);
      expect(undone.document.nodes.nav.name).toBeUndefined();
      expect(undone.document.nodes.chart.name).toBeUndefined();
      expect(undone.turnHistory).toMatchObject([{ direction: 'redo', available: true }]);
      const reapplied = await navigate('redo', undone.revision);
      expect(reapplied.document).toEqual(saved.document);

      // A current disk revision alone is insufficient when a newer, manual edit owns the undo step.
      const manual = await post(base + '/documents/edits', { ref, expectedRevision: reapplied.revision, edits: [
        { kind: 'update', nodeId: 'nav', node: { ...reapplied.document.nodes.nav, name: 'Manual' } },
      ] });
      expect(manual.turnHistory).toMatchObject([{ available: false }]);
      await expect(navigate('undo', manual.revision)).rejects.toThrow();
      expect((await read()).document.nodes.nav.name).toBe('Manual');
    }
  } finally {
    releaseWrites.resolve();
    live.abort();
    await exchange;
    await harness.close();
    await new Promise<void>((resolve) => provider.close(() => resolve()));
  }
});
