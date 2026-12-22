/** Shell session lifecycle, process I/O, and sandboxed command execution. */

import {
  spawn,
  type ChildProcessWithoutNullStreams,
} from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { ShellOutputBuffer } from './pc-local-tool-shell-output.js';
import {
  errorMessage,
  isNodeError,
} from '../../../shared/node-errors.js';
import {
  COMPLETED_SHELL_RETENTION_MS,
  DEFAULT_SHELL_TIMEOUT_MS,
  DEFAULT_SHELL_YIELD_MS,
  MAX_SHELL_TIMEOUT_MS,
  MAX_SHELL_YIELD_MS,
  SHELL_GRACEFUL_KILL_MS,
} from './pc-local-tool-constants.js';
import {
  formatPath,
  isPathInsideRoot,
  normalizePermissionProfile,
  realPathIfExists,
  realWorkspaceRoot,
  resolvePolicyPath,
  sandboxReadableRootsForState,
} from './pc-local-tool-paths.js';
import {
  _usesShellApplyPatch,
  createShellSandboxExecutionPlan,
  shellNetworkBlockReason,
  shellPermissionBlockReason,
  shellPolicyBlockReason,
  shellSandboxUnavailableReason,
  shellWorkspaceWriteRoots,
} from './pc-local-tool-shell-policy.js';
import type {
  RegisterShellSessionOptions,
  ShellCommandExecutionOptions,
  ShellProcessState,
  ShellProcessStore,
  ShellSession,
  StartShellSessionOptions,
  ToolArguments,
} from './pc-local-tool-shell-process-types.js';
import {
  boundedInteger,
  errorResult,
  okResult,
  shortSingleLine,
  sleep,
} from './pc-local-tool-utils.js';
import {
  appendShellOutput,
  classifyShellSessionFailure,
  completedShellResult,
  createShellSessionTempDirectory,
  flushShellProgress,
  isShellSessionVisibleToState,
  removeShellSessionTempDirectory,
  runningShellResult,
  shellEnvironment,
  shellProcessSnapshot,
  shellSpawnSpec,
  terminateShellSession,
  waitForShellSession,
} from './pc-local-tool-shell-session-runtime.js';

export {
  classifyShellSessionFailure,
  isShellSessionVisibleToState,
  killChildProcess,
  shellCommandHiddenBySandbox,
  shellEnvironment,
  terminateShellSession,
  windowsProcessTreeKillArgs,
} from './pc-local-tool-shell-session-runtime.js';

export type {
  ShellCommandExecutionOptions,
  ShellProcessState,
  ShellProcessStore,
  ShellSession,
} from './pc-local-tool-shell-process-types.js';

export function createShellProcessStore(): ShellProcessStore {
  return {
    sessions: new Map<string, ShellSession>(),
  };
}

export async function closeShellProcessStore(
  store: ShellProcessStore = createShellProcessStore(),
): Promise<void> {
  const sessions = [...store.sessions.values()];
  sessions.forEach((session) => terminateShellSession(session, 'SIGTERM'));
  await Promise.allSettled(sessions.map((session) =>
    Promise.race([session.done, sleep(SHELL_GRACEFUL_KILL_MS + 1000)])
  ));
  store.sessions.clear();
  store.expired?.clear();
}

/** Terminate a persisted process only when it belongs to the requested conversation. */
export async function terminateBackgroundShellProcess(
  store: ShellProcessStore = createShellProcessStore(),
  threadId = '',
  processId = '',
): Promise<boolean> {
  pruneShellProcessStore(store);
  const normalizedThreadId = String(threadId || '').trim();
  const normalizedProcessId = String(processId || '').trim();
  const session = store.sessions.get(normalizedProcessId);
  if (!session || !session.persist || session.threadId !== normalizedThreadId) return false;
  if (session.closed) return false;
  await stopShellProcess(session);
  return true;
}

export function shellSessionsForStateClose(state: ShellProcessState): ShellSession[] {
  const sessions = shellSessionsMap(state);
  if (state?.ownsShellProcessStore || !(state?.ownedShellProcessIds instanceof Set)) {
    return [...sessions.values()];
  }
  return [...state.ownedShellProcessIds]
    .map((id) => sessions.get(id))
    .filter((session): session is ShellSession => Boolean(session));
}

function registerShellSession(
  state: ShellProcessState,
  session: ShellSession,
  options: RegisterShellSessionOptions = {},
): void {
  pruneShellProcessStore(state.shellProcessStore);
  const persist = Boolean(options.persist);
  session.root = state.root;
  session.threadId = String(options.threadId || '');
  session.turnId = String(options.turnId || '');
  session.toolCallId = String(options.toolCallId || '');
  session.persist = persist;
  shellSessionsMap(state).set(session.id, session);
  if (!persist) state.ownedShellProcessIds?.add?.(session.id);
}

function lookupShellSession(
  state: ShellProcessState,
  processId: string,
): ShellSession | null {
  pruneShellProcessStore(state.shellProcessStore);
  const session = shellSessionsMap(state).get(processId);
  return session && isShellSessionVisibleToState(state, session) ? session : null;
}

/**
 * Non-empty stdin can turn a previously approved interactive process into a
 * different action. Unsandboxed sessions therefore require a fresh approval;
 * empty polling remains read-only and does not prompt.
 */
export function shellStdinApprovalReason(
  args: ToolArguments,
  state: ShellProcessState,
): string | null {
  const processId = String(args?.process_id || '').trim();
  const input = String(args?.input ?? '');
  if (!processId || !input) return null;
  const session = lookupShellSession(state, processId);
  if (!session || session.closed || session.sandboxed) return null;
  const originalCommand = shortSingleLine(session.command);
  return [
    'Non-empty stdin will be written to an unsandboxed shell process and must be reviewed as a new exact action.',
    ...(originalCommand ? [`Original command: ${originalCommand}`] : []),
  ].join(' ');
}

export function removeShellSession(state: ShellProcessState, processId: string): void {
  shellSessionsMap(state).delete(processId);
  state.ownedShellProcessIds?.delete?.(processId);
}

// A list refresh (including from a different thread) must never consume terminal output.
// Only completed sessions count toward retention. Keep a bounded, owner-scoped expiry hint.
const MAX_FINISHED_SESSIONS = 128;
const MAX_RETAINED_OUTPUT = 32 * 1024 * 1024;

export function pruneShellProcessStore(store?: ShellProcessStore): void {
  if (!store) return;
  const now = Date.now();
  const finished = [...store.sessions.values()].filter(s => s.closed).sort((a, b) => b.finishedAt - a.finishedAt);
  let bytes = 0;
  for (const [index, session] of finished.entries()) {
    bytes += session.unreadOutput.byteLength;
    if (index < MAX_FINISHED_SESSIONS && bytes <= MAX_RETAINED_OUTPUT
      && now - session.finishedAt < COMPLETED_SHELL_RETENTION_MS) continue;
    store.sessions.delete(session.id);
    const expired = store.expired ??= new Map();
    expired.set(session.id, { threadId: session.threadId, root: session.root });
    if (expired.size > MAX_FINISHED_SESSIONS) expired.delete(expired.keys().next().value!);
  }
}

function missingShellProcess(state: ShellProcessState, id: string) {
  const expired = state.shellProcessStore?.expired?.get(id);
  if (expired && isShellSessionVisibleToState(state, expired)) {
    return errorResult(`Shell result expired: ${id}. Verify prior effects before retrying.`, {
      failure_kind: 'process_expired', failure_stage: 'validation',
    });
  }
  return errorResult(`Shell process not found: ${id}`, {
    failure_kind: 'process_not_found', failure_stage: 'validation',
  });
}

export function shellSessionsMap(state: ShellProcessState): Map<string, ShellSession> {
  return state.shellProcessStore?.sessions
    || state.shellProcesses
    || new Map<string, ShellSession>();
}

export async function runShellCommand(
  args: ToolArguments,
  state: ShellProcessState,
  options: ShellCommandExecutionOptions = {},
) {
  pruneShellProcessStore(state.shellProcessStore);
  const command = String(args?.command || '').trim();
  if (!command) {
    return errorResult('Command cannot be empty.', {
      failure_kind: 'invalid_arguments',
      failure_stage: 'validation',
    });
  }
  if (_usesShellApplyPatch(command)) {
    return errorResult('Shell apply_patch commands must be routed through the runtime apply_patch tool. Use apply_patch with a raw patch body instead of executing it in the shell.', {
      failure_kind: 'policy_blocked',
      failure_stage: 'preflight',
    });
  }
  const policyBlock = shellPolicyBlockReason(command, state);
  if (policyBlock) {
    return errorResult(policyBlock, {
      failure_kind: 'policy_blocked',
      failure_stage: 'preflight',
    });
  }
  const permissionBlock = shellPermissionBlockReason(command, state);
  if (permissionBlock) {
    return errorResult(permissionBlock, {
      failure_kind: 'permission_denied',
      failure_stage: 'preflight',
    });
  }
  const networkBlock = shellNetworkBlockReason(command, state);
  if (networkBlock) {
    return errorResult(networkBlock.message, {
      failure_kind: 'network_denied',
      failure_stage: 'preflight',
      ...(networkBlock.context ? { network_approval_context: networkBlock.context } : {}),
      ...(networkBlock.contexts?.length ? { network_approval_contexts: networkBlock.contexts } : {}),
      ...(networkBlock.policyDecision ? { network_policy_decision: networkBlock.policyDecision } : {}),
    });
  }
  const sandboxBlock = shellSandboxUnavailableReason(state);
  if (sandboxBlock) {
    return errorResult(`Sandbox: unavailable\n${sandboxBlock}`, {
      // 编排器会将其视为操作系统级拒绝，并可能提供显式的无沙箱重试。
      // 绝不能静默回退到策略启发式判断。
      failure_kind: 'sandbox_unavailable',
      failure_stage: 'preflight',
      sandbox_provider: 'unavailable',
    });
  }

  const cwd = args?.directory ? resolveShellDirectoryPath(args.directory, state) : state.root;
  const cwdInfo = await stat(cwd);
  if (!cwdInfo.isDirectory()) {
    return errorResult(`Shell directory is not a directory: ${formatPath(cwd, state.root)}`, {
      failure_kind: 'not_a_directory',
      failure_stage: 'validation',
    });
  }

  const yieldTimeMs = boundedInteger(args?.yield_time_ms, DEFAULT_SHELL_YIELD_MS, 0, MAX_SHELL_YIELD_MS);
  const persist = Boolean(args?.persist || args?.keep_alive);
  const timeout = persist ? null : shellCommandTimeoutMs(args);
  if (options.signal?.aborted) {
    return errorResult('Command was cancelled before it started.', {
      failure_kind: 'cancelled',
      failure_stage: 'execution',
    });
  }
  const session = await startShellSession({
    command,
    cwd,
    state,
    timeout,
    signal: options.signal,
    onProgress: options.onProgress,
  });
  registerShellSession(state, session, {
    persist,
    threadId: options.threadId,
    turnId: options.turnId,
    toolCallId: options.toolCallId,
  });

  const wait = yieldTimeMs === 0
    ? await session.done.then(() => ({ completed: true }))
    : await waitForShellSession(session, yieldTimeMs);

  options.signal?.throwIfAborted();
  if (!wait.completed) {
    flushShellProgress(session, state.root);
    session.onProgress = null;
    return runningShellResult(session, state.root, options);
  }

  // Synchronous stops and signals can also be polled to confirm the outcome.
  if (!persist && !session.stopReason && !session.signal) removeShellSession(state, session.id);
  return completedShellResult(session, state.root, options.interfaceLanguage);
}

function resolveShellDirectoryPath(value: unknown, state: ShellProcessState): string {
  const raw = String(value || '').trim();
  if (!raw) return state.root;
  const workspaceRoot = realWorkspaceRoot(state.root);
  const resolved = resolvePolicyPath(raw, workspaceRoot);
  if (normalizePermissionProfile(state?.permissionProfile) === 'danger-full-access') return resolved;
  const target = realPathIfExists(resolved);
  const allowedRoots = [...shellWorkspaceWriteRoots(state), ...sandboxReadableRootsForState(state)].map(realPathIfExists);
  if (allowedRoots.some((root) => isPathInsideRoot(target, root))) return target;
  throw new Error('Shell directory escapes the workspace and configured writable roots.');
}

function shellCommandTimeoutMs(args: ToolArguments): number {
  const explicitTimeout = args?.timeout ?? args?.timeout_ms;
  if (explicitTimeout !== undefined && explicitTimeout !== null && explicitTimeout !== '') {
    return boundedInteger(explicitTimeout, DEFAULT_SHELL_TIMEOUT_MS, 1, MAX_SHELL_TIMEOUT_MS);
  }
  return DEFAULT_SHELL_TIMEOUT_MS;
}

export async function readShellProcess(
  args: ToolArguments,
  state: ShellProcessState,
  options: ShellCommandExecutionOptions = {},
) {
  const processId = String(args?.process_id || '').trim();
  if (!processId) {
    return errorResult('Process id is required.', {
      failure_kind: 'invalid_arguments',
      failure_stage: 'validation',
    });
  }
  const session = lookupShellSession(state, processId);
  if (!session) return missingShellProcess(state, processId);

  const waitMs = boundedInteger(args?.wait_ms, 0, 0, MAX_SHELL_YIELD_MS);
  if (waitMs > 0 && !session.closed) await waitForShellSession(session, waitMs, options.signal);
  return pollResult(session, state.root, options);
}

export function listShellProcesses(args: ToolArguments, state: ShellProcessState) {
  pruneShellProcessStore(state.shellProcessStore);
  const includeCompleted = args?.include_completed !== false;
  const sessions = [...(shellSessionsMap(state).values?.() || [])]
    .filter((session) => isShellSessionVisibleToState(state, session))
    .filter((session) => includeCompleted || !session.closed)
    .map((session) => shellProcessSnapshot(session, state.root))
    .sort((left, right) => {
      if (left.running !== right.running) return left.running ? -1 : 1;
      return right.started_at_ms - left.started_at_ms;
    });
  if (!sessions.length) {
    return okResult(
      'No shell processes are currently known for this workspace.',
      '没有可恢复的命令进程',
      { processes: [], programData: { processes: [] } },
    );
  }

  const lines = sessions.map((session) => [
    `- ${session.process_id}`,
    session.running ? 'running' : 'completed',
    session.persisted ? 'persisted' : 'temporary',
    session.directory,
    session.command,
  ].filter(Boolean).join(' | '));
  return okResult(
    ['Known shell processes:', ...lines].join('\n'),
    `找到 ${sessions.length} 个命令进程`,
    {
      processes: sessions,
      programData: { processes: sessions.map(process => ({
        sessionId: process.process_id, status: process.running ? 'running' : 'completed',
        command: process.command, directory: process.directory, persisted: process.persisted,
        exitCode: process.exit_code, signal: process.signal, terminationReason: process.termination_reason,
      })) },
    },
  );
}

export async function writeShellProcess(
  args: ToolArguments,
  state: ShellProcessState,
  options: ShellCommandExecutionOptions = {},
) {
  const processId = String(args?.process_id || '').trim();
  const input = String(args?.input ?? '');
  if (!processId) {
    return errorResult('Process id is required.', {
      failure_kind: 'invalid_arguments',
      failure_stage: 'validation',
    });
  }
  const session = lookupShellSession(state, processId);
  if (!session) return missingShellProcess(state, processId);
  if (session.closed || !session.child?.stdin?.writable) {
    return errorResult(`Shell process is not accepting stdin: ${processId}`, {
      failure_kind: 'stdin_closed',
      failure_stage: 'execution',
    });
  }
  session.child.stdin.write(input);
  // An explicit wait asks to observe the response in this same call. A plain
  // write must leave new output available to the caller's next poll.
  if (args.wait_ms !== undefined) return readShellProcess(args, state, options);
  return okResult(
    `Wrote ${input.length} character${input.length === 1 ? '' : 's'} to shell process ${processId}.`,
    `wrote stdin to ${processId}`,
  );
}

export async function terminateShellProcess(
  args: ToolArguments,
  state: ShellProcessState,
  options: ShellCommandExecutionOptions = {},
) {
  const processId = String(args?.process_id || '').trim();
  if (!processId) {
    return errorResult('Process id is required.', {
      failure_kind: 'invalid_arguments',
      failure_stage: 'validation',
    });
  }
  const session = lookupShellSession(state, processId);
  if (!session) return missingShellProcess(state, processId);

  await stopShellProcess(session);
  return pollResult(session, state.root, options);
}

function pollResult(session: ShellSession, root: string, options: ShellCommandExecutionOptions) {
  // A cancelled waiter cannot deliver output. Leave the unread tail for the next poll.
  options.signal?.throwIfAborted();
  return session.closed
    ? completedShellResult(session, root, options.interfaceLanguage)
    : runningShellResult(session, root, options);
}

async function stopShellProcess(session: ShellSession) {
  requestStop(session, 'stopped');
  await waitForShellSession(session, SHELL_GRACEFUL_KILL_MS + 500);
}

// The first request owns the reason even if another deadline expires during graceful shutdown.
function requestStop(session: ShellSession, reason: NonNullable<ShellSession['stopReason']>) {
  if (session.closed || session.stopReason) return;
  session.stopReason = reason;
  terminateShellSession(session, 'SIGTERM');
}

async function startShellSession({
  command,
  cwd,
  state,
  timeout,
  signal,
  onProgress,
}: StartShellSessionOptions): Promise<ShellSession> {
  const root = state.root;
  let resolveDone = (_session: ShellSession): void => undefined;
  const done = new Promise<ShellSession>((resolve) => {
    resolveDone = resolve;
  });
  const session: ShellSession = {
    id: randomUUID(),
    command,
    cwd,
    root,
    child: null,
    startedAt: Date.now(),
    finishedAt: 0,
    timeout,
    closed: false,
    exitCode: null,
    signal: null,
    errorCode: '',
    sandboxed: false,
    sandboxProvider: 'bypass',
    temporaryRoot: '',
    environment: {},
    toolchainCommands: {},
    toolchainReadableRoots: [],
    threadId: '',
    turnId: '',
    toolCallId: '',
    persist: false,
    unreadOutput: new ShellOutputBuffer(),
    stdout: '',
    stderr: '',
    stdoutOmittedChars: 0,
    stderrOmittedChars: 0,
    pendingStdout: '',
    pendingStderr: '',
    progressTimer: null,
    timeoutTimer: null,
    killTimer: null,
    onProgress: onProgress ?? null,
    done,
    resolveDone,
  };

  const detached = process.platform !== 'win32';
  // 沙箱规则和子进程必须基于同一份最终 PATH。desktopShellPath 会补充常见
  // 包管理器目录；若这里只在 spawn 时补充，Seatbelt 会把这些命令隐藏掉。
  let environment = shellEnvironment(state?.shellEnvironment);
  let sandboxPlan = createShellSandboxExecutionPlan(state, { cwd, environment });
  const temporaryRoot = await createShellSessionTempDirectory(sandboxPlan, {
    provider: state.shellSandboxProvider,
  });
  session.temporaryRoot = temporaryRoot;
  let child: ChildProcessWithoutNullStreams;
  try {
    if (temporaryRoot) {
      // Keep the sidecar request outside the directory granted to sandboxed
      // commands. The request contains policy and short-lived proxy credentials.
      let commandTemporaryRoot = temporaryRoot;
      if (sandboxPlan.provider === 'windows-native') {
        const workingDirectory = path.join(temporaryRoot, 'work');
        await mkdir(workingDirectory);
        commandTemporaryRoot = realPathIfExists(workingDirectory);
      }
      environment = {
        ...environment,
        TMPDIR: commandTemporaryRoot,
        TEMP: commandTemporaryRoot,
        TMP: commandTemporaryRoot,
      };
      sandboxPlan = createShellSandboxExecutionPlan(state, {
        cwd,
        environment,
        temporaryRoot: commandTemporaryRoot,
      });
    }
    const windowsRequestPath = sandboxPlan.provider === 'windows-native'
      ? await writeNativeSandboxRequest(state, command, sandboxPlan, session.id, temporaryRoot)
      : '';
    const needsManagedLauncher = process.platform === 'win32' && sandboxPlan.provider === 'bypass';
    const managedCommand = needsManagedLauncher
      ? state.shellSandboxProvider?.managedCommand?.(command)
      : null;
    if (needsManagedLauncher && !managedCommand) {
      throw new Error('Windows managed shell launcher is unavailable.');
    }
    const spawnSpec = managedCommand
      ? { ...managedCommand, shell: false, sandboxed: false, sandboxProvider: 'bypass' }
      : shellSpawnSpec(command, sandboxPlan, windowsRequestPath);
    session.sandboxed = Boolean(spawnSpec.sandboxed);
    session.sandboxProvider = spawnSpec.sandboxProvider;
    session.environment = environment;
    session.toolchainCommands = state?.shellToolchain?.commands ?? {};
    session.toolchainReadableRoots = [...(state?.shellToolchain?.readableRoots ?? [])];
    child = spawn(spawnSpec.command, spawnSpec.args, {
      cwd,
      shell: spawnSpec.shell,
      detached,
      env: environment,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch (error) {
    await removeShellSessionTempDirectory(session);
    throw error;
  }
  session.child = child;

  const finish = (
    exitCode: number | null,
    childSignal: NodeJS.Signals | null,
  ): void => {
    if (session.closed) return;
    session.closed = true;
    session.exitCode = exitCode;
    session.signal = childSignal;
    session.finishedAt = Date.now();
    if (session.timeoutTimer) clearTimeout(session.timeoutTimer);
    if (session.killTimer) clearTimeout(session.killTimer);
    signal?.removeEventListener('abort', abort);
    flushShellProgress(session, root);
    // Classify while the diagnostic tail and sandbox paths are still available.
    session.failure = classifyShellSessionFailure(session);
    session.child = session.onProgress = null;
    session.timeoutTimer = session.killTimer = null;
    session.environment = {};
    session.toolchainCommands = {};
    session.toolchainReadableRoots = [];
    session.stdoutOmittedChars += session.stdout.length;
    session.stderrOmittedChars += session.stderr.length;
    session.stdout = session.stderr = '';
    state.ownedShellProcessIds?.delete(session.id);
    pruneShellProcessStore(state.shellProcessStore);
    void removeShellSessionTempDirectory(session)
      .finally(() => session.resolveDone(session));
  };
  const abort = () => requestStop(session, 'cancelled');

  if (timeout !== null) {
    session.timeoutTimer = setTimeout(() => requestStop(session, 'timeout'), timeout);
    session.timeoutTimer.unref?.();
  }

  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => appendShellOutput(session, 'stdout', chunk, root));
  child.stderr.on('data', (chunk) => appendShellOutput(session, 'stderr', chunk, root));
  child.on('error', (error) => {
    session.errorCode = isNodeError(error) ? String(error.code || '') : '';
    appendShellOutput(session, 'stderr', `${errorMessage(error)}\n`, root);
    finish(null, null);
  });
  child.on('close', finish);
  return session;
}

function writeNativeSandboxRequest(
  state: ShellProcessState,
  command: string,
  plan: Parameters<NonNullable<ShellProcessState['shellSandboxProvider']>['writeRequest']>[0]['plan'],
  executionId: string,
  controlRoot: string,
): Promise<string> {
  const provider = state.shellSandboxProvider;
  if (!provider) throw new Error('Native shell sandbox provider is unavailable.');
  return provider.writeRequest({ command, controlRoot, executionId, plan });
}
