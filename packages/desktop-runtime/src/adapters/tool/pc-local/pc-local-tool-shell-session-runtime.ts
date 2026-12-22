import {
  accessSync,
  existsSync,
  lstatSync,
  constants as fsConstants,
} from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { parseRipgrepCommand, runtimeText, type RuntimeInterfaceLanguage } from '@setsuna-desktop/contracts';
import type { SandboxExecutionPlan } from '../../../ports/sandbox-execution-plan.js';
import type { ShellSandboxProvider } from '../../../ports/shell-sandbox-provider.js';
import { killChildProcess } from '../../../utils/child-process-tree.js';
import {
  COMPLETED_SHELL_RETENTION_MS,
  MAX_SHELL_BUFFER_CHARS,
  MAX_SHELL_PROGRESS_CHARS,
  SAFE_SHELL_ENV_KEYS,
  SENSITIVE_SHELL_ENV_KEY,
  SHELL_GRACEFUL_KILL_MS,
  SHELL_PROGRESS_THROTTLE_MS,
} from './pc-local-tool-constants.js';
import {
  formatPath,
  isPathInsideRoot,
  realPathIfExists,
} from './pc-local-tool-paths.js';
import { shellSandboxProfile } from './pc-local-tool-shell-policy.js';
import type {
  ShellCommandExecutionOptions,
  ShellFailureSession,
  ShellProcessState,
  ShellSession,
  ShellSpawnSpec,
} from './pc-local-tool-shell-process-types.js';
import { truncateMiddle } from './pc-local-tool-utils.js';

export { killChildProcess, windowsProcessTreeKillArgs } from '../../../utils/child-process-tree.js';

export async function createShellSessionTempDirectory(
  sandboxPlan: SandboxExecutionPlan,
  options: {
    platform?: NodeJS.Platform | string;
    provider?: ShellSandboxProvider;
    tempRoot?: string;
  } = {},
): Promise<string> {
  const platform = options.platform ?? process.platform;
  const needsTemporaryDirectory = (
    sandboxPlan.provider === 'macos-seatbelt' && sandboxPlan.permissionProfile === 'workspace-write'
  ) || sandboxPlan.provider === 'windows-native' || platform === 'win32';
  if (!needsTemporaryDirectory) return '';
  const candidates = [...new Set([
    sandboxPlan.provider === 'windows-native' ? options.provider?.controlRoot() ?? '' : '',
    options.tempRoot ?? tmpdir(),
    platform === 'win32' ? '' : '/tmp',
  ])]
    .filter((candidate) => candidate && path.isAbsolute(candidate));
  for (const candidate of candidates) {
    try {
      await mkdir(candidate, { recursive: true });
      return realPathIfExists(await mkdtemp(path.join(candidate, 'setsuna-shell-')));
    } catch {
      // Try the next platform temp root when this one is unavailable.
    }
  }
  return '';
}

export async function removeShellSessionTempDirectory(session: ShellSession): Promise<void> {
  const temporaryRoot = String(session?.temporaryRoot || '');
  session.temporaryRoot = '';
  if (!temporaryRoot) return;
  await rm(temporaryRoot, { recursive: true, force: true }).catch(() => undefined);
}

export function waitForShellSession(
  session: ShellSession,
  waitMs: number,
  signal?: AbortSignal,
): Promise<{ completed: boolean }> {
  const child = session.child;
  if (!child || session.closed) return Promise.resolve({ completed: true });
  signal?.throwIfAborted();
  // A poll owns only its wait. Detach it on yield or cancellation, even for a long-lived process.
  return new Promise(resolve => {
    const finish = () => {
      clearTimeout(timer);
      child.off('close', finish);
      child.off('error', finish);
      signal?.removeEventListener('abort', finish);
      resolve({ completed: session.closed });
    };
    const timer = setTimeout(finish, waitMs);
    timer.unref();
    child.once('close', finish);
    child.once('error', finish);
    signal?.addEventListener('abort', finish, { once: true });
  });
}

export function runningShellResult(session: ShellSession, root: string, options: ShellCommandExecutionOptions) {
  const text = runtimeText(options.interfaceLanguage);
  const output = session.unreadOutput.take();
  const tools = options.advertisedToolNames;
  const poll = !tools || tools.includes('write_stdin')
    ? `write_stdin({session_id:"${session.id}",chars:"",yield_time_ms:1000})`
    : tools.includes('read_shell_process') ? `read_shell_process({process_id:"${session.id}",wait_ms:1000})` : '';
  return {
    ok: true,
    programData: shellProgramData(session, output),
    content: [
      formatShellOutput(session, root, output),
      '',
      poll,
      session.persist
        ? text('This background process has no automatic timeout and remains available across turns. Stop it from the Run Center or with terminate_shell_process when it is no longer needed.', '此后台进程没有自动超时，可跨轮次继续运行。不再需要时，在运行中心或通过 terminate_shell_process 终止。')
        : '',
    ].join('\n'),
    display: text(`command still running: ${session.command}`, `命令仍在运行：${session.command}`),
    process_id: session.id,
    running: true,
    persisted: Boolean(session.persist),
    expires_at_ms: null,
  };
}

export function completedShellResult(session: ShellSession, root: string, language?: RuntimeInterfaceLanguage) {
  const text = runtimeText(language);
  const failure = session.failure === undefined ? classifyShellSessionFailure(session) : session.failure;
  const output = session.unreadOutput.take();
  const noMatches = !failure && !session.stopReason && session.exitCode === 1;
  const status = session.stopReason === 'stopped'
    ? text('command stopped', '命令已停止')
    : session.stopReason === 'timeout'
      ? text(`command timed out after ${session.timeout}ms`, `命令在 ${session.timeout} 毫秒后超时`)
      : noMatches
        ? text('command completed (no matches)', '命令已完成（无匹配结果）')
        : session.exitCode === 0
          ? text('command completed', '命令已完成')
          : text(`command exited ${session.exitCode ?? session.signal}`, `命令已退出，退出码或信号：${session.exitCode ?? session.signal}`);
  return {
    ok: !failure,
    programData: { ...shellProgramData(session, output), noMatches },
    content: (noMatches ? text('No matches found.\n', '未找到匹配结果。\n') : '') + formatShellOutput(session, root, output),
    display: `${status}: ${session.command}`,
    process_id: session.id,
    running: false,
    exit_code: session.exitCode,
    signal: session.signal,
    termination_reason: terminationReason(session),
    persisted: Boolean(session.persist),
    expires_at_ms: session.finishedAt + COMPLETED_SHELL_RETENTION_MS,
    ...(failure ? failure : {}),
  };
}

export function classifyShellSessionFailure(session: ShellFailureSession) {
  if (session.stopReason === 'stopped') return null;
  if (session.stopReason) return { failure_kind: session.stopReason, failure_stage: 'execution' };
  if (session.exitCode === 0) return null;
  const sidecarFailure = windowsSandboxSidecarFailure(session);
  if (sidecarFailure) {
    return {
      failure_kind: 'sandbox_unavailable',
      failure_stage: 'preflight',
      exit_code: session.exitCode,
      signal: session.signal,
      sandbox_error_code: sidecarFailure.code,
      sandbox_error_message: sidecarFailure.message,
    };
  }
  if (session.sandboxed && isSandboxDeniedShellFailure(session)) {
    const suggestedReadableRoots = sandboxDeniedReadableRoots(session);
    return {
      failure_kind: 'sandbox_denied',
      failure_stage: 'execution',
      exit_code: session.exitCode,
      signal: session.signal,
      ...(suggestedReadableRoots.length ? { suggested_readable_roots: suggestedReadableRoots } : {}),
    };
  }
  // rg uses exit 1 for an empty search. Only accept a literal, standalone rg
  // invocation without diagnostics; a compound shell command owns its exit code.
  if (
    session.exitCode === 1 && !session.signal && !session.errorCode && !session.stderr
    && parseRipgrepCommand(session.command ?? '', process.platform === 'win32' ? 'cmd' : 'posix')
  ) return null;
  return {
    failure_kind: 'process_exit',
    failure_stage: 'execution',
    exit_code: session.exitCode,
    signal: session.signal,
  };
}

function isSandboxDeniedShellFailure(session: ShellFailureSession): boolean {
  // Node child_process failures often expose only a symbolic spawn code instead
  // of the localized OS error text emitted by ordinary shell commands.
  const errorCode = String(session.errorCode || '').toUpperCase();
  if (errorCode === 'EPERM' || errorCode === 'EACCES') return true;

  const output = `${session.stdout || ''}\n${session.stderr || ''}`;
  const nodeSpawnPermissionError = /\bspawn(?:\s+[^\r\n]*)?\s+(?:EPERM|EACCES)\b/i.test(output)
    || (
      /\bcode\s*:\s*['"]?(?:EPERM|EACCES)\b/i.test(output)
      && /\bsyscall\s*:\s*['"]?spawn\b/i.test(output)
    );
  return /\boperation not permitted\b|\bpermission denied\b|\bread-only file system\b|deny\(\d+\)|\bsandboxd\b|\bseatbelt\b/i.test(output)
    || nodeSpawnPermissionError
    || shellCommandHiddenBySandbox(output, session);
}

function windowsSandboxSidecarFailure(
  session: ShellFailureSession,
): { code: string; message: string } | null {
  if (!session.sandboxed || session.sandboxProvider !== 'windows-native') return null;
  const lines = `${String(session.stdout ?? '')}\n${String(session.stderr ?? '')}`
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .reverse();
  for (const line of lines) {
    try {
      const value = JSON.parse(line) as {
        ok?: unknown;
        error?: { code?: unknown; message?: unknown };
      };
      const code = typeof value.error?.code === 'string' ? value.error.code.trim() : '';
      const message = typeof value.error?.message === 'string' ? value.error.message.trim() : '';
      if (value.ok === false && code && message) return { code, message };
    } catch {
      // A command can print arbitrary non-JSON output before the sidecar diagnostic.
    }
  }
  return null;
}

export function shellCommandHiddenBySandbox(
  output: unknown,
  session: ShellFailureSession,
): boolean {
  if (session.exitCode !== 126 && session.exitCode !== 127) return false;
  return shellHiddenCommandNames(output).some((commandName) => hostExecutableExists(commandName, session));
}

function shellHiddenCommandNames(output: unknown): string[] {
  const commandNames = new Set<string>();
  const text = String(output || '');
  for (const match of text.matchAll(/^(?:[^:\n]+:\s*)?(?:line\s+\d+:\s*)?([^\s:]+): (?:command )?not found\s*$/gimu)) {
    if (match[1]) commandNames.add(match[1]);
  }
  for (const match of text.matchAll(/^(?:[^:\n]+:\s*)?command not found:\s*([^\s]+)\s*$/gimu)) {
    if (match[1]) commandNames.add(match[1]);
  }
  return [...commandNames];
}

function sandboxDeniedReadableRoots(session: ShellFailureSession): string[] {
  const output = `${session.stdout || ''}\n${session.stderr || ''}`;
  const roots: string[] = [];
  for (const commandName of shellHiddenCommandNames(output)) {
    if (!hostExecutableExists(commandName, session)) continue;
    const normalizedName = path.basename(String(commandName || '').replace(/^['"]|['"]$/g, '')).replace(/\.(?:cmd|exe)$/iu, '');
    const descriptor = session.toolchainCommands?.[normalizedName]
      ?? session.toolchainCommands?.[path.basename(String(commandName || ''))];
    if (!descriptor) continue;
    roots.push(path.dirname(descriptor.executablePath), descriptor.installationRoot);
  }
  roots.push(...permissionDeniedToolchainRoots(output, session));
  return [...new Set(roots.map((root) => path.resolve(root)).filter((root) => root !== path.parse(root).root))];
}

function permissionDeniedToolchainRoots(
  output: string,
  session: ShellFailureSession,
): string[] {
  if (
    session.sandboxProvider !== 'windows-native'
    || !/\b(?:EPERM|EACCES)\b/iu.test(output)
  ) {
    return [];
  }
  const knownRoots = (session.toolchainReadableRoots ?? [])
    .map((root) => path.resolve(root))
    .filter((root) => root !== path.parse(root).root);
  if (!knownRoots.length) return [];

  const roots: string[] = [];
  for (const deniedPath of windowsPermissionDeniedPaths(output)) {
    if (!path.win32.isAbsolute(deniedPath) || !existsSync(deniedPath)) continue;
    let deniedRoot: string;
    try {
      deniedRoot = lstatSync(deniedPath).isDirectory()
        ? path.resolve(deniedPath)
        : path.dirname(path.resolve(deniedPath));
    } catch {
      continue;
    }
    if (deniedRoot === path.parse(deniedRoot).root) continue;
    if (!knownRoots.some((knownRoot) => isNarrowToolchainRelativeRoot(deniedRoot, knownRoot))) continue;
    roots.push(deniedRoot);
  }
  return roots;
}

function windowsPermissionDeniedPaths(output: string): string[] {
  const values = new Set<string>();
  for (const pattern of [
    /\bpath\s*:\s*'([^'\r\n]*)'/giu,
    /\bpath\s*:\s*"([^"\r\n]*)"/giu,
    /\b(?:EPERM|EACCES)\b[^\r\n]*?,\s*(?:access|lstat|open|realpath|stat)\s+['"]([^'"\r\n]+)['"]/giu,
  ]) {
    for (const match of output.matchAll(pattern)) {
      const value = String(match[1] ?? '').trim();
      if (value) values.add(path.win32.normalize(value));
    }
  }
  return [...values];
}

function isNarrowToolchainRelativeRoot(candidate: string, knownRoot: string): boolean {
  if (isPathInsideRoot(candidate, knownRoot)) return true;
  if (!isPathInsideRoot(knownRoot, candidate)) return false;
  const relative = path.relative(candidate, knownRoot);
  return relative.split(path.sep).filter(Boolean).length <= 1;
}

function hostExecutableExists(
  commandName: unknown,
  session: ShellFailureSession,
): boolean {
  const command = String(commandName || '').replace(/^['"]|['"]$/g, '');
  if (!command || command.includes('\0')) return false;
  const candidates = command.includes('/')
    ? [path.isAbsolute(command) ? command : path.resolve(session.cwd || process.cwd(), command)]
    : String(session.environment?.PATH || '').split(path.delimiter).filter(Boolean).map((directory) => path.join(directory, command));
  return candidates.some((candidate) => {
    try {
      accessSync(candidate, process.platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

export function isShellSessionVisibleToState(
  state: ShellProcessState,
  session: Pick<ShellSession, 'threadId' | 'root'> | null | undefined,
): boolean {
  if (!session || (state.threadId && session.threadId !== state.threadId)) return false;
  if (!session.root) return true;
  return path.resolve(session.root) === path.resolve(state.root);
}

export function shellProcessSnapshot(session: ShellSession, root: string) {
  return {
    process_id: session.id,
    command: session.command,
    directory: formatPath(session.cwd, root),
    running: !session.closed,
    persisted: Boolean(session.persist),
    started_at_ms: session.startedAt,
    finished_at_ms: session.finishedAt || null,
    thread_id: session.threadId || null,
    turn_id: session.turnId || null,
    tool_call_id: session.toolCallId || null,
    expires_at_ms: session.closed ? session.finishedAt + COMPLETED_SHELL_RETENTION_MS : null,
    exit_code: session.exitCode ?? null,
    signal: session.signal ?? null,
    sandbox_provider: session.sandboxProvider,
    timed_out: session.stopReason === 'timeout',
    termination_reason: terminationReason(session),
    stdout_chars: String(session.stdout || '').length + (session.stdoutOmittedChars || 0),
    stderr_chars: String(session.stderr || '').length + (session.stderrOmittedChars || 0),
  };
}

type ShellOutput = ReturnType<ShellSession['unreadOutput']['take']>;

function shellProgramData(session: ShellSession, output: ShellOutput) {
  return {
    status: session.closed ? 'completed' : 'running',
    sessionId: session.id, exitCode: session.exitCode, signal: session.signal, terminationReason: terminationReason(session),
    ...output, truncated: output.omittedBytes > 0,
  };
}

function terminationReason(session: ShellSession) {
  return session.closed ? session.stopReason ?? (session.signal ? 'signal' : 'exit') : null;
}

function formatShellOutput(session: ShellSession, root: string, output: ShellOutput): string {
  if (session.closed && session.exitCode === 0 && !session.signal && !session.stopReason
    && !session.persist && !output.omittedBytes && !output.stderr && formatPath(session.cwd, root) === '.') {
    // Process metadata stays on the structured event. Avoid repeating empty streams and defaults.
    return `Status: completed\nSandbox: ${session.sandboxProvider}\nExit Code: 0${output.stdout ? '\nStdout:\n' + output.stdout : ''}`;
  }
  return [
    ...(output.omittedBytes ? [
      `Warning: shell output collection exceeded its local limit; ${output.omittedBytes} earlier UTF-8 bytes were discarded and cannot be recovered with read_tool_result.`,
    ] : []),
    `Process Id: ${session.id}`,
    `Directory: ${formatPath(session.cwd, root)}`,
    `Status: ${session.closed ? 'completed' : 'running'}`,
    `Sandbox: ${session.sandboxProvider}`,
    `Persisted: ${session.persist ? 'yes' : 'no'}`,
    `Elapsed Ms: ${Math.max(0, (session.finishedAt || Date.now()) - session.startedAt)}`,
    `Exit Code: ${session.exitCode ?? '(none)'}`,
    `Signal: ${session.signal ?? '(none)'}`,
    ...(session.stopReason ? [`Termination Reason: ${session.stopReason}`] : []),
    `Stdout:\n${output.stdout || '(no new output)'}`,
    `Stderr:\n${output.stderr || '(no new output)'}`,
  ].join('\n');
}

export function appendShellOutput(
  session: ShellSession,
  stream: 'stdout' | 'stderr',
  chunk: unknown,
  root: string,
): void {
  const text = String(chunk || '');
  session.unreadOutput.append(stream, text);
  const current = stream === 'stdout' ? session.stdout : session.stderr;
  const next = `${current}${text}`;
  if (next.length > MAX_SHELL_BUFFER_CHARS) {
    const omitted = next.length - MAX_SHELL_BUFFER_CHARS;
    if (stream === 'stdout') {
      session.stdout = next.slice(omitted);
      session.stdoutOmittedChars += omitted;
    } else {
      session.stderr = next.slice(omitted);
      session.stderrOmittedChars += omitted;
    }
  } else if (stream === 'stdout') {
    session.stdout = next;
  } else {
    session.stderr = next;
  }
  if (typeof session.onProgress === 'function') {
    if (stream === 'stdout') {
      session.pendingStdout = boundedProgressText(`${session.pendingStdout}${text}`);
    } else {
      session.pendingStderr = boundedProgressText(`${session.pendingStderr}${text}`);
    }
  }
  scheduleShellProgress(session, root);
}

function scheduleShellProgress(session: ShellSession, root: string): void {
  if (typeof session.onProgress !== 'function' || session.progressTimer) return;
  session.progressTimer = setTimeout(() => {
    session.progressTimer = null;
    flushShellProgress(session, root);
  }, SHELL_PROGRESS_THROTTLE_MS);
  session.progressTimer.unref?.();
}

export function flushShellProgress(session: ShellSession, root: string): void {
  if (session.progressTimer) clearTimeout(session.progressTimer);
  session.progressTimer = null;
  const stdoutDelta = session.pendingStdout;
  const stderrDelta = session.pendingStderr;
  session.pendingStdout = '';
  session.pendingStderr = '';
  if (typeof session.onProgress !== 'function') return;
  if (!stdoutDelta && !stderrDelta && !session.closed) return;
  try {
    session.onProgress({
      process_id: session.id,
      command: session.command,
      directory: formatPath(session.cwd, root),
      status: session.closed ? 'completed' : 'running',
      exit_code: session.exitCode,
      signal: session.signal,
      elapsed_ms: Math.max(0, (session.finishedAt || Date.now()) - session.startedAt),
      stdout_delta: truncateMiddle(stdoutDelta, MAX_SHELL_PROGRESS_CHARS),
      stderr_delta: truncateMiddle(stderrDelta, MAX_SHELL_PROGRESS_CHARS),
      stdout_chars: session.stdout.length + session.stdoutOmittedChars,
      stderr_chars: session.stderr.length + session.stderrOmittedChars,
      stdout_omitted_chars: session.stdoutOmittedChars,
      stderr_omitted_chars: session.stderrOmittedChars,
    });
  } catch {
    // 进度报告仅作尽力尝试，命令结果始终具有权威性。
  }
}

export function terminateShellSession(
  session: ShellSession,
  childSignal: NodeJS.Signals = 'SIGTERM',
): void {
  const child = session.child;
  if (!child || session.closed) return;
  if (process.platform === 'win32') {
    // Every Windows shell session is owned by a native launcher. Closing its
    // non-inherited Job handle also kills descendants whose parent already exited.
    try { child.kill(childSignal); } catch { /* The launcher may have already exited. */ }
    return;
  }
  killChildProcess(child, childSignal);
  if (childSignal === 'SIGTERM' && !session.killTimer) {
    session.killTimer = setTimeout(
      () => killChildProcess(child, 'SIGKILL'),
      SHELL_GRACEFUL_KILL_MS,
    );
    session.killTimer.unref?.();
  }
}

function boundedProgressText(value: string): string {
  if (value.length <= MAX_SHELL_PROGRESS_CHARS) return value;
  return value.slice(value.length - MAX_SHELL_PROGRESS_CHARS);
}

export function shellSpawnSpec(
  command: string,
  sandboxPlan: SandboxExecutionPlan,
  windowsRequestPath = '',
): ShellSpawnSpec {
  if (sandboxPlan.provider === 'windows-native') {
    if (!sandboxPlan.providerExecutable || !windowsRequestPath) {
      throw new Error('Windows native sandbox spawn requires a sidecar and request file.');
    }
    return {
      command: sandboxPlan.providerExecutable,
      args: ['run', '--request', windowsRequestPath],
      sandboxed: true,
      sandboxProvider: sandboxPlan.provider,
      shell: false,
    };
  }
  const guardedCommand = shellCommandWithPipefail(command);
  const sandboxProfile = shellSandboxProfile(sandboxPlan);
  if (!sandboxProfile) {
    return {
      command: guardedCommand,
      args: [],
      sandboxed: false,
      sandboxProvider: 'bypass',
      shell: true,
    };
  }
  return {
    command: '/usr/bin/sandbox-exec',
    // runtime 已经提供筛选后的环境。登录 Shell 会调用 macOS path_helper，
    // 并把受管理工具垫片移到 /usr/bin 之后。
    args: ['-p', sandboxProfile, '/bin/sh', '-c', guardedCommand],
    sandboxed: true,
    sandboxProvider: sandboxPlan.provider,
    shell: false,
  };
}

function shellCommandWithPipefail(command: string): string {
  if (process.platform === 'win32') return command;
  // POSIX 未标准化 pipefail。请在子 Shell 中探测，使不支持此选项的 Shell 仍可执行
  // 原命令，而支持它的 Shell 能正确暴露被末尾 `tail` 或 `tee` 阶段掩盖的失败。
  return `(set -o pipefail) 2>/dev/null && set -o pipefail\n${command}`;
}

export function shellEnvironment(
  overrides: Record<string, string> = {},
): Record<string, string> {
  const safeEnv: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    const safeKey = safeShellEnvKey(key);
    if (!safeKey || SENSITIVE_SHELL_ENV_KEY.test(key) || typeof value !== 'string') continue;
    safeEnv[safeKey] = value;
  }
  const defaults = {
    ...safeEnv,
    PATH: desktopShellPath(safeEnv.PATH),
    NO_COLOR: '1',
    FORCE_COLOR: '0',
    TERM: 'dumb',
    PAGER: 'cat',
    GIT_PAGER: 'cat',
    LESS: '-FRX',
    npm_config_color: 'false',
    CI: process.env.CI || '1',
  };
  const safeOverrides: Record<string, string> = {};
  for (const [key, value] of Object.entries(overrides)) {
    if (key && typeof value === 'string') safeOverrides[key] = value;
  }
  return {
    ...defaults,
    ...safeOverrides,
    PATH: desktopShellPath(safeOverrides.PATH || safeEnv.PATH),
  };
}

function safeShellEnvKey(key: string): string {
  if (SAFE_SHELL_ENV_KEYS.has(key)) return key;
  if (process.platform !== 'win32') return '';
  const normalized = String(key || '').toLowerCase();
  for (const safeKey of SAFE_SHELL_ENV_KEYS) {
    if (safeKey.toLowerCase() === normalized) return safeKey;
  }
  return '';
}

function desktopShellPath(basePath: unknown = ''): string {
  const home = process.env.HOME || process.env.USERPROFILE || homedir();
  return [
    ...String(basePath || '').split(path.delimiter),
    '/usr/local/bin',
    '/opt/homebrew/bin',
    path.join(home, '.local', 'share', 'pnpm'),
    path.join(home, '.local', 'bin'),
    path.join(home, '.setsuna-code', 'node', 'current', 'bin'),
    path.join(home, '.setsuna-code', 'npm-global', 'bin'),
    path.join(home, 'Library', 'pnpm'),
  ].filter((item, index, items) => item && items.indexOf(item) === index).join(path.delimiter);
}
