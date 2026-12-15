import type { WorkspaceFileChange } from '@setsuna-desktop/contracts';
import { mkdir, readFile, readdir, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InMemoryApprovalGate } from '../../../../src/adapters/approval/in-memory-approval-gate.js';
import { RandomIdGenerator } from '../../../../src/adapters/id/random-id-generator.js';
import { CompositeToolHost } from '../../../../src/adapters/tool/composite-tool-host.js';
import { FileWorkspaceProjectStore } from '../../../../src/adapters/workspace/file-workspace-project-store.js';
import { applyWorkspaceFileChanges } from '../../../../src/adapters/workspace/workspace-file-changes.js';
import { ToolOrchestrator } from '../../../../src/loop/tools/tool-orchestrator.js';
import { systemClock } from '../../../../src/ports/clock.js';
import type { RuntimeToolExecutionContext, ToolExecutionResult } from '../../../../src/ports/tool-host.js';
import { saveRuntimeWorkspaceFile } from '../../../../src/runtime/use-cases/workspace-operations.js';
import { createHost, nodeCommand } from './pc-local-tool-host.support.js';

function change(result: ToolExecutionResult): WorkspaceFileChange {
  const { diff } = result.data as { diff: { path: string; absolutePath: string; undo: WorkspaceFileChange['patch'] } };
  return { path: diff.path, absolutePath: diff.absolutePath, patch: diff.undo };
}

function gate() {
  let open!: () => void;
  const ready = new Promise<void>((resolve) => { open = resolve; });
  return { open, ready };
}

describe('two conversations sharing a workspace', () => {
  let fixture: Awaited<ReturnType<typeof createHost>>;
  let root: string;
  let a: RuntimeToolExecutionContext;
  let b: RuntimeToolExecutionContext;
  const target = 'shared.txt';
  const edit = (old_string: string, new_string: string) => ({ file_path: target, old_string, new_string });
  const contents = (file = target) => readFile(path.join(root, file), 'utf8');
  const set = (value: string, file = target) => writeFile(path.join(root, file), value);

  beforeEach(async () => {
    fixture = await createHost();
    root = await realpath(fixture.projectDir);
    a = {
      threadId: 'a', turnId: 'turn', permissionProfile: 'workspace-write', projectId: fixture.projectId,
      environment: { id: 'local', cwd: root, workspaceRoot: root, workspaceRoots: [root] },
      sandboxWorkspaceWrite: {}, signal: new AbortController().signal,
    };
    b = { ...a, threadId: 'b', signal: new AbortController().signal };
  });
  afterEach(async () => {
    await fixture.host.shutdown();
    await rm(fixture.fixtureRoot, { recursive: true, force: true });
  });

  // Force an intervening change after the real preview without timing retries.
  async function interleave(name: string, args: Record<string, unknown>, intervening: () => Promise<unknown>, strict = false) {
    const approvalGate = new InMemoryApprovalGate(systemClock, new RandomIdGenerator());
    const runner = new ToolOrchestrator({
      toolHost: new CompositeToolHost([fixture.host]), approvalGate, clock: systemClock,
      events: {
        publishToolStarted: async () => { if (!strict) await intervening(); },
        publishToolCompleted: async () => undefined,
        publishToolOutputDelta: async () => undefined,
        publishHookStarted: async () => undefined,
        publishHookCompleted: async () => undefined,
        publishApprovalRequested: async (approval) => {
          if (strict) await intervening();
          await approvalGate.answerApproval(approval.id, { decision: 'approve' });
        },
        publishApprovalResolved: async () => undefined,
      },
    });
    return runner.runToolCall({ id: 'call', name, arguments: JSON.stringify(args) }, args, b, strict ? 'strict' : 'on-request');
  }

  it('reconciles a stale automatic preview and records only the effective diff for undo and redo', async () => {
    const { host } = fixture;
    await set('one\r\nmiddle\r\nthree\r\n');
    const result = await interleave('edit', edit('three', 'THREE'), () => host.runTool('edit', edit('one', 'first\nextra'), a));
    expect(result.status).toBe('success');
    expect(result.content).toContain('new lines 4-4');
    expect(await contents()).toBe('first\r\nextra\r\nmiddle\r\nTHREE\r\n');
    const record = change(result.result!);
    expect(record.patch.insert).not.toContain('one');
    await host.runTool('edit', edit('middle', 'other'), a);
    await applyWorkspaceFileChanges(root, [record], 'undo');
    expect(await contents()).toBe('first\r\nextra\r\nother\r\nthree\r\n');
    await applyWorkspaceFileChanges(root, [record], 'redo');
    expect(await contents()).toBe('first\r\nextra\r\nother\r\nTHREE\r\n');
    await host.runTool('edit', edit('first', 'THREE'), a);
    await expect(applyWorkspaceFileChanges(root, [record], 'undo')).rejects.toMatchObject({ code: 'conflict' });
    expect(await contents()).toBe('THREE\r\nextra\r\nother\r\nTHREE\r\n');
  });

  it('does not hold a queue during approval or substitute a new diff after confirmation', async () => {
    await set('one\ntwo\n');
    const result = await interleave('edit', edit('two', 'TWO'), () => fixture.host.runTool('edit', edit('one', 'ONE'), a), true);
    expect(result.status).toBe('error');
    expect(result.content).toContain('preview_changed');
    expect(await contents()).toBe('ONE\ntwo\n');
  });

  it.each([false, true])('preserves a file created after a failed deletion preview (strict = %s)', async (strict) => {
    const result = await interleave('delete_file', { file_path: target }, () => set('new content'), strict);
    expect(result.status).toBe('error');
    expect(result.content).toContain('preview_changed');
    expect(await contents()).toBe('new content');
  });

  it('guards local sources during an external path grant and accepts the unchanged batch', async () => {
    const external = path.join(fixture.fixtureRoot, 'external.txt');
    const args = { patch: [
      '*** Begin Patch', '*** Delete File: shared.txt', `*** Add File: ${external}`, '+external', '*** End Patch',
    ].join('\n') };
    await set('original');
    const stale = await interleave('apply_patch', args, () => set('someone else'), true);
    expect(stale.content).toContain('preview_changed');
    expect(await contents()).toBe('someone else');
    await expect(readFile(external)).rejects.toMatchObject({ code: 'ENOENT' });
    const fresh = await interleave('apply_patch', args, async () => undefined, true);
    expect(fresh.status).toBe('success');
    await expect(contents()).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(external, 'utf8')).toBe('external\n');
  });

  it('keeps the local move destination bound while waiting to access its external source', async () => {
    const external = path.join(fixture.fixtureRoot, 'external.txt');
    await writeFile(external, 'source\n');
    await set('occupied');
    const patch = [
      '*** Begin Patch', `*** Update File: ${external}`, '*** Move to: shared.txt',
      '@@', '-source', '+moved', '*** End Patch',
    ].join('\n');
    const result = await interleave('apply_patch', { patch }, () => rm(path.join(root, target)), true);
    expect(result.content).toContain('preview_changed');
    await expect(contents()).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(external, 'utf8')).toBe('source\n');
  });

  it('requires a new observation before recreating a deleted file, even through a casing alias', async () => {
    const { host } = fixture;
    await set('original');
    const file_path = await stat(path.join(root, target.toUpperCase())).then(() => target.toUpperCase(), () => target);
    await host.runTool('read_file', { file_path }, a);
    await host.runTool('delete_file', { file_path: target }, b);
    const input = { file_path, content: 'new' };
    await expect(host.runTool('write_file', input, a)).rejects.toMatchObject({ data: { reason: 'stale' } });
    const step = { ...a, samplingStepId: 'step_1' };
    await expect(host.runTool('read_file', { file_path }, step)).rejects.toThrow('ENOENT');
    await expect(host.runTool('write_file', input, step)).rejects.toMatchObject({ data: { reason: 'stale' } });
    await host.runTool('write_file', input, { ...a, samplingStepId: 'step_2' });
    expect(await contents(file_path)).toBe('new');

    await host.runTool('delete_file', { file_path }, b);
    await expect(host.runTool('read_file', { file_path }, a)).rejects.toThrow('ENOENT');
    await host.runTool('write_file', { file_path: target, content: 'another writer' }, b);
    await expect(host.runTool('delete_file', { file_path }, a)).rejects.toMatchObject({ data: { reason: 'target_exists' } });
    expect(await contents()).toBe('another writer');
    await host.runTool('read_file', { file_path }, a);
    await host.runTool('delete_file', { file_path }, a);
    await expect(contents()).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('shares observations across casing aliases without conflating distinct files on a sensitive volume', async () => {
    const { host } = fixture;
    await set('original');
    const alias = target.toUpperCase();
    const same = await stat(path.join(root, alias)).then(() => true, () => false);
    if (!same) await set('other file', alias);
    await host.runTool('read_file', { file_path: target }, a);
    await host.runTool('edit', edit('original', 'changed'), b);
    const deletion = host.runTool('delete_file', { file_path: alias }, a);
    if (same) {
      await expect(deletion).rejects.toMatchObject({ data: { source: 'another_thread', reason: 'stale' } });
    } else {
      await deletion;
      await expect(contents(alias)).rejects.toMatchObject({ code: 'ENOENT' });
    }
    expect(await contents()).toBe('changed');
  });

  it('distinguishes an identical intent from a competing replacement, including a surviving substring', async () => {
    const { host } = fixture;
    await set('name = old\nother\n');
    const input = edit('old', 'old + extension');
    const duplicate = await interleave('edit', input, () => host.runTool('edit', input, a));
    expect(duplicate.status).toBe('success');
    expect(duplicate.result?.data).toMatchObject({ applied: false });
    expect(duplicate.result?.preview).toBeUndefined();
    expect(await contents()).toBe('name = old + extension\nother\n');
    await host.runTool('read_file', { file_path: target }, b);
    await host.runTool('edit', edit('extension', 'updated'), a);
    await expect(host.runTool('edit', edit('old', 'mine'), b)).rejects.toMatchObject({
      data: { code: 'FILE_EDIT_CONFLICT', source: 'another_thread', reason: 'overlap', path: target, applied: false },
    });
    expect(await contents()).toBe('name = old + updated\nother\n');
  });

  it.each([
    {
      context: 'repeated braces',
      original: 'function f() {\n  old\n}\nfunction g() {\n  other\n}\n',
      moved: (text: string) => `function f() {\n  user\n}\nfunction g() {\n  ${text}\n}\n`,
    },
    {
      context: 'a new section at EOF',
      original: 'primary:\n  name: old\n',
      moved: (text: string) => `primary:\n  name: user\nfallback:\n  name: ${text}\n`,
    },
  ])('does not relocate an edit or undo across $context', async ({ original, moved }) => {
    const { host } = fixture;
    await set(original);
    await host.runTool('read_file', { file_path: target }, b);
    const record = change(await host.runTool('edit', edit('old', 'edited'), a));
    await set(moved('old'));
    await expect(host.runTool('edit', edit('old', 'replacement'), b)).rejects.toMatchObject({ failureKind: 'file_edit_conflict' });
    expect(await contents()).toBe(moved('old'));
    await set(moved('edited'));
    await expect(applyWorkspaceFileChanges(root, [record], 'undo')).rejects.toMatchObject({ code: 'conflict' });
    expect(await contents()).toBe(moved('edited'));
  });

  it('keeps unrelated text across undo and redo of an anchored insertion, but rejects a lost anchor', async () => {
    const { host } = fixture;
    await set('header\nanchor\n');
    const record = change(await host.runTool('append_file', { file_path: target, content: 'added\n' }, a));
    await host.runTool('edit', edit('header', 'other'), b);
    await applyWorkspaceFileChanges(root, [record], 'undo');
    expect(await contents()).toBe('other\nanchor\n');
    await applyWorkspaceFileChanges(root, [record], 'redo');
    expect(await contents()).toBe('other\nanchor\nadded\n');
    await expect(applyWorkspaceFileChanges(root, [record], 'redo')).rejects.toMatchObject({ code: 'conflict' });
    await applyWorkspaceFileChanges(root, [record], 'undo');
    await host.runTool('edit', edit('anchor', 'gone'), b);
    await expect(applyWorkspaceFileChanges(root, [record], 'redo')).rejects.toMatchObject({ code: 'conflict' });
    expect(await contents()).toBe('other\ngone\n');
  });

  it('keeps replace_all scoped to the observed matches and refuses stale deletes, moves and full writes', async () => {
    const { host } = fixture;
    await set('value\ntail\n');
    await host.runTool('read_file', { file_path: target }, b);
    await host.runTool('append_file', { file_path: target, content: 'value\n' }, a);
    for (const [name, args] of [
      ['edit', { ...edit('value', 'all'), replace_all: true }],
      ['delete_file', { file_path: target }],
      ['apply_patch', { patch: '*** Begin Patch\n*** Update File: shared.txt\n*** Move to: moved.txt\n@@\n-tail\n+end\n*** End Patch' }],
      ['write_file', { file_path: target, content: 'overwrite' }],
    ] as const) {
      await expect(host.runTool(name, args, b)).rejects.toMatchObject({
        failureKind: 'file_edit_conflict', data: { applied: false, source: 'another_thread' },
      });
    }
    expect(await contents()).toBe('value\ntail\nvalue\n');
    await host.runTool('delete_file', { file_path: target }, a);
    await expect(host.runTool('write_file', { file_path: target, content: 'resurrect' }, b))
      .rejects.toMatchObject({ data: { reason: 'stale' } });
    expect(await readdir(root)).toEqual([]);
  });

  it('serializes concurrent appends across project roots and directory aliases, with one winning creator', async () => {
    const { host } = fixture;
    const nested = path.join(root, 'nested');
    await mkdir(nested);
    await symlink(nested, path.join(root, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
    const otherRoot = { ...b, environment: { id: 'nested', cwd: nested, workspaceRoot: nested, workspaceRoots: [nested] } };
    const inputs = Array.from({ length: 16 }, (_, index) => `line ${index}\n`);
    await Promise.all(inputs.map((content, index) => index % 2
      ? host.runTool('append_file', { file_path: 'alias/log.txt', content }, a)
      : host.runTool('append_file', { file_path: 'log.txt', content }, otherRoot)));
    expect((await contents('nested/log.txt')).trimEnd().split('\n').sort()).toEqual(inputs.map((line) => line.trim()).sort());
    const created = await Promise.allSettled([a, b].map((context) =>
      host.runTool('write_file', { file_path: target, content: context.threadId }, context)));
    expect(created.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await contents()).toBe(created[0].status === 'fulfilled' ? 'a' : 'b');
  });

  it('validates every patch target atomically, including a second stale hunk and reverse target order', async () => {
    await Promise.all(['a.txt', 'b.txt'].map((file) => set('one\ntwo\n', file)));
    const patch = (files: string[], old: string) => ({
      patch: ['*** Begin Patch', ...files.map((file) => `*** Update File: ${file}\n@@\n-${old}\n+${old.toUpperCase()}`), '*** End Patch'].join('\n'),
    });
    const { host } = fixture;
    const first = patch(['a.txt', 'b.txt'], 'one');
    const second = patch(['b.txt', 'a.txt'], 'two');
    const result = await interleave('apply_patch', first, () => host.runTool('apply_patch', second, a));
    expect(result.status).toBe('success');
    expect(await contents('a.txt')).toBe('ONE\nTWO\n');
    expect(await contents('b.txt')).toBe('ONE\nTWO\n');
    await Promise.all(['a.txt', 'b.txt'].map((file) => set('one\ntwo\n', file)));
    await Promise.all([host.runTool('apply_patch', first, a), host.runTool('apply_patch', second, b)]);
    expect(await contents('a.txt')).toBe('ONE\nTWO\n');
    expect(await contents('b.txt')).toBe('ONE\nTWO\n');
    const conflict = await interleave('apply_patch', { patch: first.patch.replaceAll('-one\n+ONE', '-ONE\n+new') },
      () => set('ONE\nONE\nTWO\n', 'b.txt'));
    expect(conflict.status).toBe('error');
    expect(conflict.content).toContain('FILE_EDIT_CONFLICT');
    expect(await contents('a.txt')).toBe('ONE\nTWO\n');
    expect(await contents('b.txt')).toBe('ONE\nONE\nTWO\n');
  });

  it('reports the actual conflicting target and writer of an approved multi-file patch', async () => {
    await Promise.all(['a.txt', 'b.txt'].map((file) => set('old\n', file)));
    const patch = [
      '*** Begin Patch', '*** Update File: a.txt', '@@', '-old', '+new',
      '*** Update File: b.txt', '@@', '-old', '+new', '*** End Patch',
    ].join('\n');
    const result = await interleave('apply_patch', { patch }, () =>
      fixture.host.runTool('edit', { ...edit('old', 'other'), file_path: 'b.txt' }, a), true);
    expect(result.status).toBe('error');
    expect(JSON.parse(result.content.split('\n').at(-1)!)).toMatchObject({
      path: 'b.txt', source: 'another_thread', reason: 'preview_changed', applied: false,
    });
    expect(await contents('a.txt')).toBe('old\n');
    expect(await contents('b.txt')).toBe('other\n');
  });

  it('keeps a rolling-back undo isolated, lets unrelated files proceed and skips an aborted waiter', async () => {
    const { host } = fixture;
    await set('before\n');
    const record = change(await host.runTool('edit', edit('before', 'after'), a));
    const installed = gate();
    const release = gate();
    const undo = applyWorkspaceFileChanges(root, [record], 'undo', async () => {
      installed.open();
      await release.ready;
      throw new Error('persist failed');
    });
    await installed.ready;
    const controller = new AbortController();
    const patch = { patch: [
      '*** Begin Patch', '*** Add File: earlier.txt', '+cancelled',
      '*** Update File: shared.txt', '@@', '-after', '+cancelled', '*** End Patch',
    ].join('\n') };
    const aborted = { ...b, signal: controller.signal };
    const cancelled = host.runTool('apply_patch', patch, aborted);
    const preview = host.previewToolCall('append_file', { file_path: target, content: 'cancelled' }, aborted);
    const pending = host.runTool('append_file', { file_path: target, content: 'later\n' }, b);
    try {
      await host.runTool('write_file', { file_path: 'independent.txt', content: 'done' }, a);
      controller.abort();
      await Promise.all([cancelled, preview].map((request) => expect(request).rejects.toMatchObject({ name: 'AbortError' })));
      // earlier.txt sorts before shared.txt. A cancelled patch must give it up
      // immediately, without releasing the still-persisting undo of shared.txt.
      await host.runTool('write_file', { file_path: 'earlier.txt', content: 'free' }, a);
      expect(await contents('earlier.txt')).toBe('free');
      expect(await contents()).toBe('before\n');
    } finally {
      release.open();
    }
    await expect(undo).rejects.toThrow('persist failed');
    await pending;
    expect(await contents()).toBe('after\nlater\n');
    expect((await readdir(root)).sort()).toEqual(['earlier.txt', 'independent.txt', target]);
  });

  it('checks the editor revision after the read, and only one simultaneous editor save succeeds', async () => {
    const { host, projectId, fixtureRoot } = fixture;
    const store = new FileWorkspaceProjectStore(path.join(fixtureRoot, 'data'), systemClock);
    await set('old\n');
    const initial = await store.readFile(projectId, target);
    const delayed = {
      readFile: store.readFile.bind(store),
      writeFile: async (...args: Parameters<typeof store.writeFile>) => {
        await host.runTool('edit', edit('old', 'tool'), b);
        return store.writeFile(...args);
      },
    };
    await expect(saveRuntimeWorkspaceFile(delayed, projectId, target, { content: 'editor', expectedRevision: initial.revision! }))
      .rejects.toMatchObject({ code: 'conflict', details: { reason: 'workspace_file_changed' } });
    expect(await contents()).toBe('tool\n');
    const { revision } = await store.readFile(projectId, target);
    const saves = await Promise.allSettled(['left', 'right'].map((content) =>
      saveRuntimeWorkspaceFile(store, projectId, target, { content, expectedRevision: revision! })));
    expect(saves.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await contents()).toBe(saves[0].status === 'fulfilled' ? 'left' : 'right');
  });

  it('does not give a pending editor draft the revision from a later tool write', async () => {
    const { host, projectId, fixtureRoot } = fixture;
    const store = new FileWorkspaceProjectStore(path.join(fixtureRoot, 'data'), systemClock);
    await set('before');
    const initial = await store.readFile(projectId, target);
    const delayed = {
      readFile: store.readFile.bind(store),
      writeFile: async (...args: Parameters<typeof store.writeFile>) => {
        const saved = await store.writeFile(...args);
        await host.runTool('edit', edit('saved', 'other'), b);
        return saved;
      },
    };
    const saved = await saveRuntimeWorkspaceFile(delayed, projectId, target, { content: 'saved', expectedRevision: initial.revision! });
    expect(saved.content).toBe('saved');
    await expect(saveRuntimeWorkspaceFile(store, projectId, target, { content: 'draft', expectedRevision: saved.revision! }))
      .rejects.toMatchObject({ code: 'conflict' });
    expect(await contents()).toBe('other');
  });

  it('warns the model about shell changes and rejects overwriting from a stale observation', async () => {
    const { host } = fixture;
    await set('old\n');
    await host.runTool('read_file', { file_path: target }, a);
    const result = await host.runTool('exec_command', {
      cmd: `${nodeCommand()} -e "require('fs').writeFileSync('shared.txt', 'shell change')"`, yield_time_ms: 0,
    }, { ...a, sandbox: { mode: 'bypass' }, permissionProfile: 'danger-full-access' });
    expect(result.content).toContain('Previously read files changed on disk');
    await expect(host.runTool('write_file', { file_path: target, content: 'old edit' }, a))
      .rejects.toMatchObject({ data: { source: 'external_or_unknown', applied: false } });
    expect(await contents()).toBe('shell change');
  });
});
