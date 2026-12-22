/** Shared contracts for shell process state and session lifecycle. */

import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import type { RuntimeInterfaceLanguage } from '@setsuna-desktop/contracts';
import type {
  ShellToolchain,
  ShellToolchainCommand,
} from '@setsuna-desktop/feature-workspace-dependencies/contracts';
import type { ShellPolicyState } from './pc-local-tool-shell-policy.js';
import type { ShellOutputBuffer } from './pc-local-tool-shell-output.js';

export type ToolArguments = Record<string, unknown>;

export type ShellProgressHandler = (progress: Record<string, unknown>) => void;

export type ShellProcessStore = {
  sessions: Map<string, ShellSession>;
  expired?: Map<string, Pick<ShellSession, 'threadId' | 'root'>>;
};

export type ShellProcessState = ShellPolicyState & {
  root: string;
  threadId?: string;
  shellProcessStore?: ShellProcessStore;
  shellProcesses?: Map<string, ShellSession>;
  ownedShellProcessIds?: Set<string>;
  ownsShellProcessStore?: boolean;
  shellToolchain?: ShellToolchain;
};

export type ShellCommandExecutionOptions = {
  advertisedToolNames?: readonly string[];
  interfaceLanguage?: RuntimeInterfaceLanguage;
  signal?: AbortSignal;
  onProgress?: ShellProgressHandler;
  threadId?: string;
  turnId?: string;
  toolCallId?: string;
};

export type RegisterShellSessionOptions = {
  persist?: boolean;
  threadId?: string;
  turnId?: string;
  toolCallId?: string;
};

export type StartShellSessionOptions = {
  command: string;
  cwd: string;
  state: ShellProcessState;
  timeout: number | null;
  signal?: AbortSignal;
  onProgress?: ShellProgressHandler;
};

export type ShellSession = {
  id: string;
  command: string;
  cwd: string;
  root: string;
  child: ChildProcessWithoutNullStreams | null;
  startedAt: number;
  finishedAt: number;
  timeout: number | null;
  timedOut: boolean;
  terminatedByUser: boolean;
  aborted: boolean;
  closed: boolean;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  errorCode: string;
  sandboxed: boolean;
  sandboxProvider: string;
  temporaryRoot: string;
  environment: Record<string, string>;
  toolchainCommands: Record<string, ShellToolchainCommand>;
  toolchainReadableRoots: string[];
  threadId: string;
  turnId: string;
  toolCallId: string;
  persist: boolean;
  failure?: ReturnType<typeof import('./pc-local-tool-shell-session-runtime.js').classifyShellSessionFailure>;
  unreadOutput: ShellOutputBuffer;
  stdout: string;
  stderr: string;
  stdoutOmittedChars: number;
  stderrOmittedChars: number;
  pendingStdout: string;
  pendingStderr: string;
  progressTimer: NodeJS.Timeout | null;
  timeoutTimer: NodeJS.Timeout | null;
  killTimer: NodeJS.Timeout | null;
  onProgress: ShellProgressHandler | null;
  done: Promise<ShellSession>;
  resolveDone: (session: ShellSession) => void;
};

export type ShellFailureSession = {
  command?: string;
  timedOut?: boolean;
  aborted?: boolean;
  exitCode?: number | null;
  signal?: NodeJS.Signals | string | null;
  sandboxed?: boolean;
  sandboxProvider?: unknown;
  errorCode?: unknown;
  stdout?: unknown;
  stderr?: unknown;
  cwd?: string;
  environment?: Record<string, string>;
  toolchainCommands?: Record<string, ShellToolchainCommand>;
  toolchainReadableRoots?: string[];
};

export type ShellSpawnSpec = {
  command: string;
  args: string[];
  sandboxed: boolean;
  sandboxProvider: string;
  shell: boolean | string;
};
