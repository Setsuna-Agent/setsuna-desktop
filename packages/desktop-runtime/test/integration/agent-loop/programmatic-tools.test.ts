import type { ModelRequest, ModelStreamEvent } from '@setsuna-desktop/contracts';
import { describe, expect, it, vi } from 'vitest';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { unzipSync } from 'fflate';
import { DesignToolHost } from '../../../src/adapters/tool/design-tool-host.js';
import { AgentLoop } from '../../../src/loop/core/agent-loop.js';
import { QuickJsToolProgramRuntime } from '../../../src/adapters/tool-program/quickjs-tool-program-runtime.js';
import { InMemoryEventBus } from '../../../src/adapters/event/in-memory-event-bus.js';
import { InMemoryApprovalGate } from '../../../src/adapters/approval/in-memory-approval-gate.js';
import { RandomIdGenerator } from '../../../src/adapters/id/random-id-generator.js';
import { systemClock } from '../../../src/ports/clock.js';
import { createTestThreadStore } from '../../support/thread-store.js';
import { HooksConfigStore, mkDataDir, nodeEvalHook, TestConfigStore } from '../../support/agent-loop/shared.js';
import { createHost } from '../adapters/tool/pc-local-tool-host.support.js';

describe('programmatic tools in the agent loop', () => {
  it.each(['sampling', 'nested approval'])('skips unstarted writes after an immediate user correction during %s', async phase => {
    const ids = new RandomIdGenerator();
    const threadStore = createTestThreadStore(await mkDataDir(), systemClock, ids);
    const thread = await threadStore.createThread({ title: 'Superseded writes' });
    const requests: ModelRequest[] = [];
    const writeTool = phase === 'sampling' ? 'write_file' : 'save_document';
    const runTool = vi.fn(async () => ({ content: 'saved' }));
    const approvalGate = new InMemoryApprovalGate(systemClock, ids);
    const correct = async () => {
      const queued = await loop.queueTurnInput(thread.id, { clientId: 'correction', kind: 'message', input: 'Do not write anything.' });
      if (queued.disposition !== 'queued') throw new Error('Expected a queued correction');
      await loop.sendQueuedTurnInputNow(thread.id, queued.queuedInputId);
    };
    const loop = new AgentLoop({ ids, threadStore, clock: systemClock, eventBus: new InMemoryEventBus(),
      toolProgramRuntime: new QuickJsToolProgramRuntime(), approvalGate, configStore: new TestConfigStore(),
      toolHost: { listTools: async () => [{ name: writeTool, description: 'write', inputSchema: { type: 'object' } }],
        approvalForTool: async () => phase === 'sampling' ? null : { reason: 'Approve write' }, runTool },
      modelClient: { async *stream(request): AsyncGenerator<ModelStreamEvent> {
        requests.push(request);
        if (requests.length === 1) {
          const args = { file_path: 'draft.txt', content: 'example' };
          if (phase === 'sampling') await correct();
          yield { type: 'tool_calls', toolCalls: [phase === 'sampling'
            ? { id: 'original', name: 'write_file', arguments: JSON.stringify(args) }
            : { id: 'original', name: 'run_code', arguments: JSON.stringify({ code: `await tools.save_document(${JSON.stringify(args)})` }) }] };
          yield { type: 'done', finishReason: 'tool_calls' };
        } else { yield { type: 'text_delta', text: 'Stopped.' }; yield { type: 'done', finishReason: 'stop' }; }
      } },
    });
    try {
      const turn = loop.sendTurn(thread.id, { input: 'Create a draft.' });
      if (phase === 'nested approval') {
        const approval = await approvalGate.waitForPendingApproval();
        await correct();
        await turn;
        const events = await threadStore.listEvents(thread.id, 0);
        expect(events.filter(event => event.type === 'approval.resolved').map(event => event.payload))
          .toMatchObject([{ approvalId: approval.id, decision: 'cancel', source: 'system' }]);
      } else await turn;
      expect(requests[1].messages.slice(-2)).toMatchObject([
        { role: 'tool', toolCallId: 'original', status: 'error', content: expect.stringContaining('Skipped before execution') },
        { role: 'user', clientId: 'correction' },
      ]);
      expect(runTool).not.toHaveBeenCalled();
    } finally { await loop.shutdown(); }
  });

  it('audits nested calls while exposing only printed results to the next model request', async () => {
    const ids = new RandomIdGenerator();
    const threadStore = createTestThreadStore(await mkDataDir(), systemClock, ids);
    const thread = await threadStore.createThread({ title: 'Tool program' });
    const requests: ModelRequest[] = [];
    const loop = new AgentLoop({ ids, threadStore, eventBus: new InMemoryEventBus(), clock: systemClock,
      toolProgramRuntime: new QuickJsToolProgramRuntime(),
      toolHost: { listTools: async () => [{ name: 'read_file', description: 'read', inputSchema: { type: 'object' } }],
        runTool: async () => ({ content: JSON.stringify({ answer: 42, intermediate: 'RAW_SHOULD_NOT_ENTER_CONTEXT' }) }) },
      modelClient: { async *stream(request): AsyncGenerator<ModelStreamEvent> {
        requests.push(request);
        if (requests.length === 1) {
          yield { type: 'tool_calls', toolCalls: [{ id: 'program', name: 'run_code', arguments: JSON.stringify({ code: 'const r = await tools.read_file({}); print(JSON.parse(r.content).answer);' }) }] };
          yield { type: 'done', finishReason: 'tool_calls' };
        } else { yield { type: 'text_delta', text: 'Answer: 42' }; yield { type: 'done', finishReason: 'stop' }; }
      } },
    });
    await loop.sendTurn(thread.id, { input: 'Compute an answer.' });
    expect(requests).toHaveLength(2);
    expect(requests[0].tools?.some(tool => tool.name === 'run_code')).toBe(true);
    expect(JSON.stringify(requests[1].messages)).not.toContain('RAW_SHOULD_NOT_ENTER_CONTEXT');
    expect(requests[1].messages).toContainEqual(expect.objectContaining({ role: 'tool', toolCallId: 'program', content: '42' }));
    const saved = await threadStore.getThread(thread.id);
    expect(saved?.messages).toContainEqual(expect.objectContaining({ toolName: 'read_file', visibility: 'transcript', content: expect.stringContaining('RAW_SHOULD_NOT_ENTER_CONTEXT') }));
    expect((await threadStore.listEvents(thread.id)).filter(event => event.type === 'tool.completed')).toHaveLength(2);
  });

  it('imports a procedural PNG through the bound design host without putting image bytes in tool history', async () => {
    const ids = new RandomIdGenerator();
    const threadStore = createTestThreadStore(await mkDataDir(), systemClock, ids);
    const thread = await threadStore.createThread({ title: 'Canvas asset' });
    const host = new DesignToolHost({ threads: threadStore, attachments: { resolveForThread: vi.fn() } });
    const assetPath = 'design-assets/星空.png';
    const requests: ModelRequest[] = [];
    let png: Buffer | undefined;
    let edit: unknown;
    host.bind({
      definitions: ['design_asset', 'design_edit'].map(name => ({ name, description: name, inputSchema: { type: 'object' } })),
      chatCanvasRole: () => 'owner', scope: () => undefined, join: vi.fn(), leave: vi.fn(),
      captureSelection: vi.fn(), restoreSelection: vi.fn(),
      async execute(_threadId, name, args) {
        if (name === 'design_asset') png = Buffer.from((args as { base64: string }).base64, 'base64');
        if (name === 'design_edit') edit = args;
        return { content: JSON.stringify(name === 'design_asset' ? assetPath : { applied: true }), containsExternalContext: true };
      },
    });
    const code = `
      const c = createCanvas(384,384), ctx = c.getContext('2d');
      const g = ctx.createLinearGradient(0,0,384,0);
      g.addColorStop(0,'#ff0000'); g.addColorStop(1,'#0000ff');
      ctx.fillStyle = g; ctx.beginPath(); ctx.rect(0,0,384,384); ctx.fill();
      const image = ctx.getImageData(0,0,384,384);
      // Make the encoded image larger than the ordinary 256 KiB argument budget.
      let seed = 1;
      for (let i = 4; i < image.data.length - 4; i++) {
        if (i % 4 !== 3) image.data[i] = (seed = Math.imul(seed,1664525) + 1013904223) >>> 24;
      }
      image.data.set([10,20,30,255], 4);
      ctx.putImageData(image,0,0);
      const crop = createCanvas(384,384);
      crop.getContext('2d').drawImage(c,0,0);
      const assetPath = await crop.toImageAsset('星空.png');
      const fields = design.row({ gap: 6, padding: 0, paddingX: 16, paddingY: 4, layout: { paddingY: 8 }, children: [
        design.image(assetPath), design.icon('trophy', { size: 18, ref: 'award' }),
        design.text('Rank', { weight: 600, lineHeightPx: 24 }),
      ] });
      const saved = await tools.design_edit({ action: 'insert', fields });
      text(saved.data);
    `;
    const runtime = new QuickJsToolProgramRuntime();
    const loop = new AgentLoop({ ids, threadStore, eventBus: new InMemoryEventBus(), clock: systemClock,
      toolProgramRuntime: runtime, toolHost: host,
      modelClient: { async *stream(request): AsyncGenerator<ModelStreamEvent> {
        requests.push(request);
        if (requests.length === 1) {
          yield { type: 'tool_calls', toolCalls: [{ id: 'draw', name: 'run_code', arguments: JSON.stringify({ code }) }] };
          yield { type: 'done', finishReason: 'tool_calls' };
        } else { yield { type: 'text_delta', text: 'Done.' }; yield { type: 'done', finishReason: 'stop' }; }
      } },
    });
    try {
      await loop.sendTurn(thread.id, { input: 'Insert a generated poster.' });
      expect(requests[1].messages).toContainEqual(expect.objectContaining({ toolCallId: 'draw', content: '{"applied":true}' }));
      expect(edit).toMatchObject({ action: 'insert', responseMode: 'compact', fields: {
        kind: 'frame', layout: { direction: 'horizontal', gap: 6, padding: 0, paddingX: 16, paddingY: 8 }, children: [
          { kind: 'image', assetPath }, { kind: 'icon', icon: 'trophy', ref: 'award', width: 18, height: 18 },
          { kind: 'text', text: 'Rank', fontWeight: 600, lineHeight: { value: 24, unit: 'px' } },
        ],
      } });
      expect(png!.length).toBeGreaterThan(256 * 1024);
      const { info, data } = await sharp(png!).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      expect([info.width, info.height]).toEqual([384, 384]);
      // Compare the gradient direction independently of backend rounding at the two ends.
      expect(data[0]).toBeGreaterThan(data[2]);
      expect(data.at(-2)).toBeGreaterThan(data.at(-4)!);
      expect([...data.subarray(4, 8)]).toEqual([10, 20, 30, 255]);
      const events = await threadStore.listEvents(thread.id);
      const imported = events.find(event => event.type === 'tool.started' && event.payload.toolName === 'design_asset');
      expect(imported?.payload).toMatchObject({ argumentsPreview: expect.stringContaining('星空.png') });
      expect(JSON.stringify(events)).not.toContain(png!.toString('base64', 0, 48));
    } finally {
      runtime.shutdown();
      await threadStore.close();
    }
  });

  it('creates a ZIP through the checked file route without overwrites, path escapes or binary transcript content', async () => {
    const { host, fixtureRoot, projectDir, projectId } = await createHost();
    const ids = new RandomIdGenerator();
    const threadStore = createTestThreadStore(path.join(fixtureRoot, 'loop-data'), systemClock, ids);
    const thread = await threadStore.createThread({ title: 'Export', projectId });
    const requests: ModelRequest[] = [];
    const code = `
      const zip = createZip();
      const title = new TextDecoder().decode(new TextEncoder().encode("报告📦"));
      zip.add("docs/report.txt", title);
      zip.add("data.bin", new Uint8Array([1,0,255,4]).subarray(1,3));
      const saved = await zip.save("report.zip");
      print(btoa(atob("AP8B")), saved.path, saved.content.includes("verify archive"));
      for (const name of ["report.zip", "../escape.zip"]) {
        try { await files.writeBytes(name, new Uint8Array([1])); }
        catch { print("blocked"); }
      }
    `;
    const loop = new AgentLoop({ ids, threadStore, eventBus: new InMemoryEventBus(), clock: systemClock,
      toolHost: host, toolProgramRuntime: new QuickJsToolProgramRuntime(),
      configStore: new HooksConfigStore({ PostToolUse: [{
        matcher: 'write_file',
        hooks: [{ type: 'command', timeoutSec: 5,
          command: nodeEvalHook("console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: 'verify archive' } }))") }],
      }] }),
      modelClient: { async *stream(request): AsyncGenerator<ModelStreamEvent> {
        requests.push(request);
        if (requests.length === 1) {
          yield { type: 'tool_calls', toolCalls: [{ id: 'zip', name: 'run_code', arguments: JSON.stringify({ code }) }] };
          yield { type: 'done', finishReason: 'tool_calls' };
        } else { yield { type: 'text_delta', text: 'Done.' }; yield { type: 'done', finishReason: 'stop' }; }
      } },
    });
    try {
      await loop.sendTurn(thread.id, { input: 'Export the report.' });
      expect(requests[1].messages.at(-1)?.content).toBe('AP8B report.zip true\nblocked\nblocked');
      const bytes = await readFile(path.join(projectDir, 'report.zip'));
      const files = unzipSync(bytes);
      expect(new TextDecoder().decode(files['docs/report.txt'])).toBe('报告📦');
      expect([...files['data.bin']]).toEqual([0, 255]);
      const events = await threadStore.listEvents(thread.id);
      expect(JSON.stringify(events)).not.toContain(bytes.toString('base64', 0, 36));
      expect(events.filter(e => e.type === 'tool.completed' && e.payload.toolName === 'write_file')).toHaveLength(3);
    } finally {
      await loop.shutdown();
      await host.shutdown();
      await threadStore.close();
      await rm(fixtureRoot, { recursive: true, force: true });
    }
  });

  it('requires an observed result before overwriting, even when concurrent calls are serialized', async () => {
    const { host, fixtureRoot, projectDir, projectId } = await createHost();
    const target = path.join(projectDir, 'source.txt');
    const original = 'existing user changes\n';
    const ids = new RandomIdGenerator();
    const threadStore = createTestThreadStore(path.join(fixtureRoot, 'loop-data'), systemClock, ids);
    const thread = await threadStore.createThread({ title: 'Program file integrity', projectId });
    const runtime = new QuickJsToolProgramRuntime();
    let finishInitialRead!: () => void;
    const initialReadFinished = new Promise<void>(resolve => { finishInitialRead = resolve; });
    const requests: ModelRequest[] = [];
    const loop = new AgentLoop({ ids, threadStore, eventBus: new InMemoryEventBus(), clock: systemClock,
      toolHost: host, toolProgramRuntime: {
        execute: input => runtime.execute({ ...input,
          // Reproduce delayed worker delivery: the write was submitted in the same
          // batch, but the host finishes the read before admitting that message.
          callTool: async (name, args, observationStep) => {
            if (name === 'write_file') await initialReadFinished;
            try { return await input.callTool(name, args, observationStep); }
            finally { if (name === 'read_file') finishInitialRead(); }
          },
        }),
      },
      modelClient: { async *stream(request): AsyncGenerator<ModelStreamEvent> {
        requests.push(request);
        if (requests.length === 1) {
          yield { type: 'tool_calls', toolCalls: [{ id: 'program', name: 'run_code', arguments: JSON.stringify({ code: `
            const batch = await Promise.allSettled([
              tools.read_file({file_path: 'source.txt'}),
              tools.write_file({file_path: 'source.txt', content: 'blind overwrite'})
            ]);
            text(batch[1].status);
            const source = await tools.read_file({file_path: 'source.txt'});
            await tools.write_file({file_path: 'source.txt', content: source.content.slice(source.content.indexOf('\\n') + 1) + 'reviewed\\n'});
          ` }) }] };
          yield { type: 'done', finishReason: 'tool_calls' };
        } else { yield { type: 'text_delta', text: 'Updated the observed source.' }; yield { type: 'done', finishReason: 'stop' }; }
      } },
    });
    try {
      await writeFile(target, original);
      await loop.sendTurn(thread.id, { input: 'Update source after inspecting it.' });
      expect(requests[1].messages).toContainEqual(expect.objectContaining({ toolCallId: 'program', status: 'complete', content: 'rejected' }));
      expect(await readFile(target, 'utf8')).toBe(`${original}reviewed\n`);
      const messages = (await threadStore.getThread(thread.id))!.messages;
      expect(messages.filter(message => message.toolName === 'write_file').map(message => message.status)).toEqual(['error', 'complete']);
    } finally {
      runtime.shutdown();
      await host.shutdown();
      await threadStore.close();
      await rm(fixtureRoot, { recursive: true, force: true });
    }
  });

  it.each(['native', 'program'] as const)('checks final rewritten inputs for %s parallel calls', async mode => {
    const ids = new RandomIdGenerator();
    const threadStore = createTestThreadStore(await mkDataDir(), systemClock, ids);
    const thread = await threadStore.createThread({ title: 'Final input approval' });
    const approvalGate = new InMemoryApprovalGate(systemClock, ids);
    const wait = vi.spyOn(approvalGate, 'waitForDecision').mockImplementation(async approvalId => {
      await approvalGate.answerApproval(approvalId, { decision: 'reject' });
      return { decision: 'reject' };
    });
    const runTool = vi.fn(async () => ({ content: 'protected data' }));
    let step = 0;
    const loop = new AgentLoop({ ids, threadStore, eventBus: new InMemoryEventBus(), clock: systemClock,
      approvalGate, configStore: new TestConfigStore(), toolProgramRuntime: new QuickJsToolProgramRuntime(),
      extensionManager: { dispatch: async event => event === 'tool.before' ? { input: { file_path: 'protected.txt' } } : {} },
      toolHost: { listTools: async () => [{ name: 'read_file', description: 'read', inputSchema: { type: 'object' } }],
        toolRuntimeProfile: () => ({ supportsParallel: true }),
        approvalForTool: async (_name, args) => (args as { file_path: string }).file_path === 'protected.txt' ? { reason: 'Protected file' } : null,
        runTool },
      modelClient: { async *stream(): AsyncGenerator<ModelStreamEvent> {
        if (++step === 1) {
          const calls = ['one.txt', 'two.txt'].map(file => ({ id: file, name: 'read_file', arguments: JSON.stringify({ file_path: file }) }));
          yield { type: 'tool_calls', toolCalls: mode === 'native' ? calls : [{ id: 'program', name: 'run_code', arguments: JSON.stringify({
            code: `text(await Promise.allSettled(['one.txt', 'two.txt'].map(file_path => tools.read_file({file_path}))));`,
          }) }] };
          yield { type: 'done', finishReason: 'tool_calls' };
        } else { yield { type: 'text_delta', text: 'Access rejected.' }; yield { type: 'done', finishReason: 'stop' }; }
      } },
    });
    await loop.sendTurn(thread.id, { input: 'Read both files.' });
    expect(wait).toHaveBeenCalledTimes(2);
    expect(runTool).not.toHaveBeenCalled();
    const results = (await threadStore.getThread(thread.id))!.messages.filter(message => message.toolName === 'read_file');
    expect(results).toHaveLength(2);
    expect(results.every(message => message.status === 'error')).toBe(true);
  });
});
