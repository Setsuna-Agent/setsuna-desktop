import { spawn } from 'node:child_process';
import type { WorktreeScriptKind } from '@setsuna-desktop/contracts';
import { hookShellCommand } from '../../hooks/runtime-hook-command.js';
import { prepareHookNodeEnvironment } from '../../hooks/runtime-hook-node-environment.js';
import { killChildProcess } from '../../utils/child-process-tree.js';

const WORKTREE_SCRIPT_TIMEOUT_MS = 10 * 60_000;

export async function runWorktreeScript(
  kind: WorktreeScriptKind, command: string, source: string, destination: string, runtimeDataPath: string, signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  // User-authored hooks inherit the desktop PATH without the runtime's private bridge credentials.
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^SETSUNA_DESKTOP_/iu.test(key)));
  const env = await prepareHookNodeEnvironment(runtimeDataPath, {
    ...inherited, SETSUNA_SOURCE_PATH: source, SETSUNA_WORKTREE_PATH: destination,
  });
  signal?.throwIfAborted();
  const windows = process.platform === 'win32';
  const script = windows ? `$ErrorActionPreference = 'Stop'\n${command}\n` : `set -e\n${command}`;
  const shell = hookShellCommand(script, windows ? { ...env, SHELL: undefined } : env);

  await new Promise<void>((resolve, reject) => {
    const child = spawn(shell.file, shell.args, {
      cwd: destination, env, detached: !windows, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    let failure: unknown;
    const stop = (error: unknown) => {
      failure ??= error;
      killChildProcess(child, 'SIGKILL');
      // A descendant can retain this pipe after its parent shell has exited.
      child.stderr.destroy();
    };
    const abort = () => stop(signal?.reason ?? new Error(`Worktree ${kind} was cancelled.`));
    const timer = setTimeout(() => stop(new Error(`Worktree ${kind} timed out.`)), WORKTREE_SCRIPT_TIMEOUT_MS);
    signal?.addEventListener('abort', abort, { once: true });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-1500); });
    child.once('error', (error) => { failure ??= error; });
    // Let the process release its handles before Git tries to remove a failed checkout.
    child.once('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (failure) reject(failure);
      else if (code === 0) resolve();
      else reject(new Error(`Worktree ${kind} failed${code === null ? '' : ` (exit ${code})`}.${stderr.trim() ? ` ${stderr.trim()}` : ''}`));
    });
  });
}
