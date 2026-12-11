import { existsSync } from 'node:fs';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Terminal } from '@xterm/xterm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DesktopTerminalEventPayload } from '../../../src/contracts/index.js';
import { terminalProcessOptions } from '../../../src/main/process-options.js';
import { DesktopTerminalStore } from '../../../src/main/sessions.js';

const shellPrompt = 'setsuna-test-shell> ';
let shellDirectory: string | undefined;
beforeAll(async () => {
  if (process.platform !== 'darwin') return;
  shellDirectory = await mkdtemp(path.join(tmpdir(), 'setsuna-terminal-shell-'));
  // Real PTY tests must not run the developer's interactive shell plugins.
  await writeFile(path.join(shellDirectory, '.zshrc'), `PROMPT='${shellPrompt}'\n`);
  vi.stubEnv('SHELL', '/bin/zsh');
  vi.stubEnv('ZDOTDIR', shellDirectory);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  if (shellDirectory) await rm(shellDirectory, { recursive: true, force: true });
});

describe('desktop terminal store', () => {
  it('excludes worktree removal and terminal opens in a nested workspace until their owner releases them', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'setsuna-terminal-worktree-'));
    const nested = await mkdtemp(path.join(root, 'nested-'));
    const directory = await realpath(root);
    const store = new DesktopTerminalStore(() => {});
    try {
      const session = await store.open({ workspaceRoot: nested });
      await store.attach(session.sessionId, 80, 24);
      expect(() => store.reserveWorktreeRemoval(directory)).toThrow('Close the desktop terminals');
      store.close(session.sessionId);
      const release = store.reserveWorktreeRemoval(directory);
      try { await expect(store.open({ workspaceRoot: nested })).rejects.toThrow('being removed'); }
      finally { release(); }
      await expect(store.open({ workspaceRoot: nested })).resolves.toMatchObject({ workspaceRoot: await realpath(nested) });
    } finally { store.closeAll(); await rm(root, { recursive: true, force: true }); }
  });

  it.skipIf(process.platform === 'win32')('keeps the action terminal usable after interrupting a running service', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'setsuna-action-interrupt-'));
    const events: DesktopTerminalEventPayload[] = [];
    const store = new DesktopTerminalStore((event) => events.push(event));
    try {
      // Report readiness from the foreground job. A launcher-side printf can
      // race Ctrl+C before sleep owns the terminal and miss the interrupt.
      const session = await store.open({
        workspaceRoot,
        command: { name: 'Server', command: `/bin/sh -c 'printf "service-ready\\n"; exec sleep 30'` },
      });
      await store.attach(session.sessionId, 80, 24);
      await waitFor(() => events.some((event) => event.event === 'output' && String(event.data.text).includes('service-ready')));
      const interruptedAt = events.length;
      store.write(session.sessionId, '\x03');
      await waitForShellPrompt(events, interruptedAt);
      store.write(session.sessionId, 'pwd > after-interrupt.txt\r');
      await waitFor(() => {
        expect(events.filter((event) => event.event === 'exit')).toEqual([]);
        return existsSync(path.join(workspaceRoot, 'after-interrupt.txt'));
      });
      expect((await readFile(path.join(workspaceRoot, 'after-interrupt.txt'), 'utf8')).trim()).toBe(await realpath(workspaceRoot));
      expect(events.some((event) => event.event === 'exit')).toBe(false);
    } finally { store.closeAll(); await rm(workspaceRoot, { recursive: true, force: true }); }
  });

  it('runs a multiline action once in its workspace and leaves an interactive shell after reattachment and restart', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'setsuna-action-'));
    const events: DesktopTerminalEventPayload[] = [];
    const store = new DesktopTerminalStore((event) => events.push(event));
    const command = process.platform === 'win32'
      ? 'echo first>>runs.txt\necho second>>runs.txt\necho action-complete'
      : 'printf "%s\\n" "first" >> runs.txt\nprintf "%s\\n" "it\'s a \\"quoted\\" value" >> runs.txt\nprintf "action-complete\\n" # trailing comment';
    try {
      await expect(store.open({ command: { name: 'Start', command } })).rejects.toThrow('workspace directory');
      const session = await store.open({ workspaceRoot, command: { name: 'Start', command } });
      await expect(readFile(path.join(workspaceRoot, 'runs.txt'))).rejects.toThrow();
      await store.attach(session.sessionId, 80, 24);
      await waitFor(() => events.some((event) => event.event === 'output' && String(event.data.text).includes('action-complete')));
      const contents = await readFile(path.join(workspaceRoot, 'runs.txt'), 'utf8');
      expect(contents.replaceAll('\r\n', '\n')).toBe(process.platform === 'win32' ? 'first\nsecond\n' : 'first\nit\'s a "quoted" value\n');
      await store.attach(session.sessionId, 100, 30);
      await waitForShellPrompt(events);
      store.write(session.sessionId, terminalExitCommand());
      await waitFor(() => events.some((event) => event.event === 'exit'));
      const restartedAt = events.length;
      await store.restart(session.sessionId);
      await waitForShellPrompt(events, restartedAt);
      store.write(session.sessionId, terminalSmokeCommand());
      await waitFor(() => events.some((event) => event.event === 'output' && String(event.data.text).includes('setsuna-terminal-smoke')));
      expect(await readFile(path.join(workspaceRoot, 'runs.txt'), 'utf8')).toBe(contents);
    } finally { store.closeAll(); await rm(workspaceRoot, { recursive: true, force: true }); }
  });

  it.skipIf(process.platform !== 'win32')('shows the initial Windows prompt without keyboard input', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'setsuna-terminal-prompt-test-'));
    let terminal: Terminal | undefined;
    const store = new DesktopTerminalStore((event) => {
      if (event.event === 'output') terminal?.write(String(event.data.text ?? ''));
    });
    try {
      const session = await store.open({ workspaceRoot, cols: 100, rows: 24 });
      terminal = new Terminal({
        allowProposedApi: true,
        cols: 80,
        rows: 6,
        windowsPty: session.windowsPty,
      });
      // ConPTY may query the terminal during startup. Forward protocol replies
      // just as the renderer does, but never synthesize an Enter or a command.
      terminal.onData((input) => store.write(session.sessionId, input));
      for (const event of store.read(session.sessionId)) {
        if (event.event === 'output') terminal.write(String(event.data.text ?? ''));
      }
      await store.attach(session.sessionId, terminal.cols, terminal.rows);
      await waitFor(() => {
        const buffer = terminal!.buffer.active;
        const output = Array.from({ length: buffer.length }, (_, row) => (
          buffer.getLine(row)?.translateToString(true) ?? ''
        )).join('');
        return output.toLowerCase().includes(`${session.workspaceRoot}>`.toLowerCase());
      });
    } finally {
      terminal?.dispose();
      store.closeAll();
    }
  });

  it('opens a shell session and reads command output', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'setsuna-terminal-test-'));
    const events: DesktopTerminalEventPayload[] = [];
    const store = new DesktopTerminalStore((event) => events.push(event));
    const session = await store.open({ workspaceRoot, cols: 80, rows: 24 });

    expect(session.workspaceRoot).toBe(await realpath(workspaceRoot));
    expect(store.read(session.sessionId)).toEqual([]);
    await store.attach(session.sessionId, 80, 24);
    await waitForShellPrompt(events);

    store.write(session.sessionId, terminalSmokeCommand());
    await waitFor(() => events.some((event) => (
      event.event === 'output' && String(event.data.text ?? '').includes('setsuna-terminal-smoke')
    )));

    const queuedEvents = store.read(session.sessionId);
    expect(queuedEvents.some((event) => (
      event.event === 'output' && String(event.data.text ?? '').includes('setsuna-terminal-smoke')
    ))).toBe(true);
    expect(queuedEvents.every((event) => Number.isInteger(event.seq) && event.seq > 0)).toBe(true);
    expect(queuedEvents.map((event) => event.seq)).toEqual(
      [...queuedEvents].sort((left, right) => left.seq - right.seq).map((event) => event.seq),
    );
    // An unmounted renderer may never apply its read response. A replacement
    // panel must still be able to read the same prompt and output.
    expect(store.read(session.sessionId)).toEqual(queuedEvents);
    expect(store.close(session.sessionId)).toBe(true);
  });

  it('retains an exited session and can restart it in place', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'setsuna-terminal-restart-test-'));
    const events: DesktopTerminalEventPayload[] = [];
    const store = new DesktopTerminalStore((event) => events.push(event));
    const session = await store.open({ workspaceRoot, cols: 80, rows: 24 });

    await store.attach(session.sessionId, 80, 24);
    await waitForShellPrompt(events);
    store.write(session.sessionId, terminalExitCommand());
    await waitFor(() => events.some((event) => event.event === 'exit'));

    expect(store.read(session.sessionId).some((event) => event.event === 'exit')).toBe(true);
    expect(() => store.write(session.sessionId, terminalSmokeCommand())).toThrow('重新启动');
    const restartedAt = events.length;
    await expect(store.restart(session.sessionId, 90, 30)).resolves.toBe(true);
    await waitForShellPrompt(events, restartedAt);
    store.write(session.sessionId, terminalSmokeCommand());
    await waitFor(() => events.some((event) => (
      event.event === 'output' && String(event.data.text ?? '').includes('setsuna-terminal-smoke')
    )));

    expect(store.close(session.sessionId)).toBe(true);
  });

  it('coalesces concurrent attachments and restarts while environment resolution is pending', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'setsuna-terminal-concurrent-restart-test-'));
    const events: DesktopTerminalEventPayload[] = [];
    let environmentResolutionCount = 0;
    let releaseRestartEnvironment: (() => void) | undefined;
    const restartEnvironment = new Promise<void>((resolve) => {
      releaseRestartEnvironment = resolve;
    });
    const store = new DesktopTerminalStore(
      (event) => events.push(event),
      async () => {
        environmentResolutionCount += 1;
        if (environmentResolutionCount > 1) await restartEnvironment;
        return {};
      },
    );
    const session = await store.open({ workspaceRoot, cols: 80, rows: 24 });
    expect(environmentResolutionCount).toBe(0);
    await expect(Promise.all([
      store.attach(session.sessionId, 80, 24),
      store.attach(session.sessionId, 80, 24),
    ])).resolves.toEqual([true, true]);
    expect(environmentResolutionCount).toBe(1);
    await waitForShellPrompt(events);
    store.write(session.sessionId, terminalExitCommand());
    await waitFor(() => events.some((event) => event.event === 'exit'));

    const firstRestart = store.restart(session.sessionId, 90, 30);
    const secondRestart = store.restart(session.sessionId, 100, 40);
    await waitFor(() => environmentResolutionCount === 2);
    releaseRestartEnvironment?.();

    await expect(Promise.all([firstRestart, secondRestart])).resolves.toEqual([true, true]);
    expect(environmentResolutionCount).toBe(2);
    expect(events.filter((event) => event.event === 'ready')).toHaveLength(2);
    expect(store.close(session.sessionId)).toBe(true);
  });

  it('does not spawn a PTY when attachment is aborted during environment resolution', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'setsuna-terminal-abort-test-'));
    const events: DesktopTerminalEventPayload[] = [];
    let markEnvironmentStarted!: () => void;
    let releaseEnvironment!: () => void;
    const environmentStarted = new Promise<void>((resolve) => {
      markEnvironmentStarted = resolve;
    });
    const environmentPending = new Promise<void>((resolve) => {
      releaseEnvironment = resolve;
    });
    const store = new DesktopTerminalStore(
      (event) => events.push(event),
      async () => {
        markEnvironmentStarted();
        await environmentPending;
        return {};
      },
    );
    const session = await store.open({ workspaceRoot });
    const controller = new AbortController();
    const opening = store.attach(session.sessionId, 80, 24, controller.signal);
    await environmentStarted;

    controller.abort(new Error('Terminal Feature is draining.'));
    releaseEnvironment();

    await expect(opening).rejects.toThrow('Terminal Feature is draining.');
    expect(events).toEqual([]);
    store.closeAll();
  });

  it('applies the host environment when starting a session', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'setsuna-terminal-proxy-test-'));
    const events: DesktopTerminalEventPayload[] = [];
    const store = new DesktopTerminalStore(
      (event) => events.push(event),
      async () => ({ HTTP_PROXY: 'http://relay:secret@127.0.0.1:3128' }),
    );
    const session = await store.open({ workspaceRoot });

    await store.attach(session.sessionId, 80, 24);
    await waitForShellPrompt(events);
    store.write(session.sessionId, terminalProxyCommand());
    await waitFor(() => events.some((event) => (
      event.event === 'output'
      && String(event.data.text ?? '').includes('relay:secret@127.0.0.1:3128')
    )));

    expect(store.close(session.sessionId)).toBe(true);
  });

  it('treats renderer operations that arrive after close as stale', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'setsuna-terminal-close-race-test-'));
    const store = new DesktopTerminalStore(() => undefined);
    const session = await store.open({ workspaceRoot });

    expect(store.close(session.sessionId)).toBe(true);
    expect(store.read(session.sessionId)).toEqual([]);
    expect(store.resize(session.sessionId, 90, 30)).toBe(false);
    expect(store.write(session.sessionId, 'echo stale')).toBe(false);
    await expect(store.attach(session.sessionId, 90, 30)).resolves.toBe(false);
    await expect(store.restart(session.sessionId)).resolves.toBe(false);
  });

  it('uses Windows string output without the slow bundled ConPTY implementation', () => {
    const options = terminalProcessOptions({
      cols: 80,
      cwd: 'C:\\workspace',
      env: {},
      rows: 24,
    }, 'win32');

    expect(options).toMatchObject({ useConpty: true });
    expect('useConptyDll' in options).toBe(false);
    expect('encoding' in options).toBe(false);
  });
});

async function waitForShellPrompt(events: DesktopTerminalEventPayload[], from = 0): Promise<void> {
  if (process.platform !== 'darwin') return;
  // PTY creation (or Ctrl+C delivery) precedes the new interactive shell. Input
  // sent before its prompt may be consumed by the exiting process or startup.
  await waitFor(() => events.slice(from).filter(event => event.event === 'output')
    .map(event => String(event.data.text ?? '')).join('').includes(shellPrompt));
}

function terminalSmokeCommand(): string {
  if (process.platform === 'win32') return 'echo setsuna-terminal-smoke\r\n';
  return "printf 'setsuna-terminal-smoke\\n'\n";
}

function terminalExitCommand(): string {
  return process.platform === 'win32' ? 'exit\r\n' : 'exit\n';
}

function terminalProxyCommand(): string {
  return process.platform === 'win32' ? 'echo %HTTP_PROXY%\r\n' : "printf '%s\\n' \"$HTTP_PROXY\"\n";
}

async function waitFor(assertion: () => boolean): Promise<void> {
  const deadline = Date.now() + 4_000;
  while (Date.now() < deadline) {
    if (assertion()) return;
    await new Promise((resolve) => {
      setTimeout(resolve, 25);
    });
  }
  throw new Error('Timed out waiting for terminal output.');
}
