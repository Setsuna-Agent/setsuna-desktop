import type { IDisposable, IPty } from 'node-pty';
import { randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import path from 'node:path';
import type {
  DesktopTerminalEvent,
  DesktopTerminalEventPayload,
  DesktopTerminalSession,
  TerminalEnvironmentPatch,
  TerminalCommand,
} from '../contracts/index.js';
import { normalizeTerminalCommand } from '../contracts/index.js';
import { prepareTerminalCommand, type TerminalCommandLaunch } from './command.js';
import { terminalProcessOptions, terminalWindowsPty } from './process-options.js';

const require = createRequire(import.meta.url);
const pty = require('node-pty') as typeof import('node-pty');

type TerminalSession = DesktopTerminalSession & {
  cols: number;
  dataDisposable: IDisposable;
  events: DesktopTerminalEventPayload[];
  exited: boolean;
  exitDisposable: IDisposable;
  ptyProcess: IPty | null;
  startPromise: Promise<boolean> | null;
  rows: number;
  seq: number;
  shellArgs: string[];
  shellCommand: string;
  initialCommand?: string;
  commandLaunch?: TerminalCommandLaunch;
};

export type TerminalOpenInput = Readonly<{
  workspaceRoot?: string | null;
  cols?: number;
  rows?: number;
  command?: TerminalCommand;
}>;

const MAX_EVENT_QUEUE = 2_000;

export class DesktopTerminalStore {
  private readonly sessions = new Map<string, TerminalSession>();
  private readonly removingWorktrees = new Set<string>();

  constructor(
    private readonly publish: (event: DesktopTerminalEventPayload) => void,
    private readonly resolveEnvironment: () => Promise<TerminalEnvironmentPatch> = async () => ({}),
  ) {}

  async open(input: TerminalOpenInput, signal?: AbortSignal): Promise<DesktopTerminalSession> {
    const command = input.command === undefined ? undefined : normalizeTerminalCommand(input.command);
    if (command && !input.workspaceRoot?.trim()) throw new Error('Terminal actions require a workspace directory.');
    const workspaceRoot = await resolveWorkspaceRoot(input.workspaceRoot);
    signal?.throwIfAborted();
    this.assertWorkspaceAvailable(workspaceRoot);
    const shell = defaultShellSpec();
    const sessionId = `terminal-${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const session: TerminalSession = {
      sessionId,
      workspaceRoot,
      shell: shell.displayName,
      windowsPty: terminalWindowsPty(),
      cols: terminalDimension(input.cols, 100),
      dataDisposable: { dispose: () => undefined },
      events: [],
      exited: false,
      exitDisposable: { dispose: () => undefined },
      ptyProcess: null,
      startPromise: null,
      rows: terminalDimension(input.rows, 24),
      seq: 0,
      shellArgs: shell.args,
      shellCommand: shell.command,
      initialCommand: command?.command,
      title: command?.name,
    };
    this.sessions.set(sessionId, session);

    return {
      sessionId,
      workspaceRoot,
      shell: session.shell,
      cols: session.cols,
      rows: session.rows,
      windowsPty: session.windowsPty,
      title: session.title,
    };
  }

  async attach(sessionId: string, cols: number, rows: number, signal?: AbortSignal): Promise<boolean> {
    const session = this.sessions.get(sessionId);
    if (!session || session.exited) return false;
    if (session.ptyProcess) return this.resize(sessionId, cols, rows);
    session.cols = terminalDimension(cols, session.cols);
    session.rows = terminalDimension(rows, session.rows);
    // The renderer has subscribed and fitted its grid before this handshake.
    // ConPTY must generate its first absolute-position repaint at that size.
    return this.startSessionProcess(session, signal);
  }

  write(sessionId: string, input: string): boolean {
    const session = this.sessions.get(sessionId);
    // Renderer input can already be queued when a panel closes. Treat that
    // lifecycle race as stale while preserving the explicit restart signal for
    // a session whose shell exited but whose panel is still open.
    if (!session) return false;
    if (session.exited) {
      throw new Error('终端进程已退出，请重新启动。');
    }
    if (!session.ptyProcess) return false;
    session.ptyProcess.write(input);
    return true;
  }

  read(sessionId: string): DesktopTerminalEventPayload[] {
    const session = this.sessions.get(sessionId);
    if (!session) return [];
    // A panel may unmount before its IPC response arrives. Retain the bounded
    // history so the next subscriber can replay it using its last applied seq.
    return session.events.slice();
  }

  resize(sessionId: string, cols: number, rows: number): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    const nextCols = terminalDimension(cols, 100);
    const nextRows = terminalDimension(rows, 24);
    if (!session.ptyProcess || session.exited) return false;
    if (nextCols === session.cols && nextRows === session.rows) return true;
    session.ptyProcess.resize(nextCols, nextRows);
    session.cols = nextCols;
    session.rows = nextRows;
    return true;
  }

  async restart(sessionId: string, cols?: number, rows?: number, signal?: AbortSignal): Promise<boolean> {
    const session = this.sessions.get(sessionId);
    if (!session || (!session.startPromise && !session.exited)) return false;
    session.cols = terminalDimension(cols, session.cols);
    session.rows = terminalDimension(rows, session.rows);
    return this.startSessionProcess(session, signal);
  }

  close(sessionId: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    this.sessions.delete(sessionId);
    session.dataDisposable.dispose();
    session.exitDisposable.dispose();
    try {
      session.ptyProcess?.kill();
    } catch {
      // A restored renderer panel may outlive its already-terminated native PTY.
    }
    void session.commandLaunch?.dispose().catch(() => undefined);
    this.publish({ sessionId, seq: session.seq + 1, event: 'closed', data: {} });
    return true;
  }

  closeAll(): void {
    for (const sessionId of this.sessions.keys()) this.close(sessionId);
  }

  reserveWorktreeRemoval(directory: string): () => void {
    if (this.removingWorktrees.has(directory) || [...this.sessions.values()].some((session) =>
      (!session.exited || session.startPromise) && isInDirectory(session.workspaceRoot, directory))) {
      throw new Error('Close the desktop terminals using this worktree before removing it.');
    }
    this.removingWorktrees.add(directory);
    return () => { this.removingWorktrees.delete(directory); };
  }

  private assertWorkspaceAvailable(workspaceRoot: string): void {
    if ([...this.removingWorktrees].some((directory) => isInDirectory(workspaceRoot, directory))) {
      throw new Error('This worktree is being removed.');
    }
  }

  private async startSessionProcess(session: TerminalSession, signal?: AbortSignal): Promise<boolean> {
    if (session.startPromise) return session.startPromise;
    this.assertWorkspaceAvailable(session.workspaceRoot);
    const starting = this.spawnSessionProcess(session, signal);
    session.startPromise = starting;
    try {
      return await starting;
    } catch (error) {
      session.exited = true;
      throw error;
    } finally {
      if (session.startPromise === starting) session.startPromise = null;
    }
  }

  private async spawnSessionProcess(session: TerminalSession, signal?: AbortSignal): Promise<boolean> {
    signal?.throwIfAborted();
    const environmentPatch = await this.resolveEnvironment();
    signal?.throwIfAborted();
    if (this.sessions.get(session.sessionId) !== session) return false;
    const commandLaunch = session.initialCommand === undefined ? undefined
      : await prepareTerminalCommand(session.shellCommand, session.initialCommand);
    if (signal?.aborted || this.sessions.get(session.sessionId) !== session) {
      await commandLaunch?.dispose();
      signal?.throwIfAborted();
      return false;
    }
    session.dataDisposable.dispose();
    session.exitDisposable.dispose();
    let ptyProcess: IPty;
    try {
      ptyProcess = pty.spawn(
        session.shellCommand,
        commandLaunch?.args ?? session.shellArgs,
        terminalProcessOptions({
          cols: session.cols,
          cwd: session.workspaceRoot,
          env: { ...terminalEnvironment(environmentPatch), ...commandLaunch?.env },
          rows: session.rows,
        }),
      );
    } catch (error) {
      await commandLaunch?.dispose();
      throw error;
    }
    session.commandLaunch = commandLaunch;
    // Reattaching and restarting the shell must never replay a user action.
    session.initialCommand = undefined;
    session.ptyProcess = ptyProcess;
    session.exited = false;
    session.dataDisposable = ptyProcess.onData((text) => {
      if (session.ptyProcess !== ptyProcess) return;
      this.emit(session.sessionId, 'output', { text });
    });
    session.exitDisposable = ptyProcess.onExit(({ exitCode, signal }) => {
      if (this.sessions.get(session.sessionId) !== session || session.ptyProcess !== ptyProcess) return;
      session.exited = true;
      session.ptyProcess = null;
      void session.commandLaunch?.dispose().catch(() => undefined);
      session.commandLaunch = undefined;
      this.emit(session.sessionId, 'exit', { exitCode, signal });
    });
    this.emit(session.sessionId, 'ready', {
      shell: session.shell,
      workspaceRoot: session.workspaceRoot,
      cols: session.cols,
      rows: session.rows,
    });
    return true;
  }

  private emit(
    sessionId: string,
    event: DesktopTerminalEvent['event'],
    data: Readonly<Record<string, unknown>>,
  ): void {
    const session = this.sessions.get(sessionId);
    const seq = session ? ++session.seq : 0;
    const payload: DesktopTerminalEventPayload = { sessionId, seq, event, data };
    if (session) {
      session.events.push(payload);
      if (session.events.length > MAX_EVENT_QUEUE) {
        session.events.splice(0, session.events.length - MAX_EVENT_QUEUE);
      }
    }
    this.publish(payload);
  }
}

function isInDirectory(target: string, directory: string): boolean {
  const relative = path.relative(directory, target);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

async function resolveWorkspaceRoot(workspaceRoot?: string | null): Promise<string> {
  const candidate = workspaceRoot?.trim() || homedir();
  const resolved = await realpath(path.resolve(candidate));
  const targetStat = await stat(resolved);
  if (!targetStat.isDirectory()) throw new Error('终端工作目录必须是文件夹。');
  return resolved;
}

function defaultShellSpec(): { command: string; args: string[]; displayName: string } {
  if (process.platform === 'win32') {
    const command = process.env.ComSpec || 'cmd.exe';
    return { command, args: ['/Q', '/K'], displayName: path.basename(command) };
  }
  const command = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh');
  return { command, args: ['-i'], displayName: path.basename(command) };
}

function terminalEnvironment(patch: TerminalEnvironmentPatch = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    CLICOLOR: '1',
    CLICOLOR_FORCE: '1',
    FORCE_COLOR: '3',
    GIT_PAGER: 'cat',
    LESS: '-FRX',
    PAGER: 'cat',
    PROMPT_EOL_MARK: '',
    npm_config_color: 'always',
  };
  delete env.NO_COLOR;
  delete env.CI;
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete env[key];
    else env[key] = value;
  }
  return env;
}

function terminalDimension(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(1, Math.round(value)) : fallback;
}
