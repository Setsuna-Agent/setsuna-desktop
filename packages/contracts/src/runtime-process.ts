import {
  diagnosticCallSites, diagnosticErrorCode, diagnosticErrorName, type DiagnosticFields,
} from './desktop/diagnostics.js';
import { modelFinishReason } from './model-request.js';

export const RUNTIME_PROCESS_SHUTDOWN_MESSAGE = '{"type":"shutdown"}\n';

const runtimeEvents = [
  'runtime-turn-started', 'runtime-turn-completed', 'runtime-turn-cancelled', 'runtime-turn-failed', 'runtime-turn-exception', 'runtime-warning',
  'runtime-tool-failed', 'runtime-hook-failed', 'runtime-model-completed', 'runtime-model-failed', 'runtime-handler-failed',
  'runtime-startup-exception', 'runtime-shutdown-exception', 'runtime-uncaught-exception',
  'runtime-memory-startup-failed', 'runtime-plugin-install-failed',
] as const;

export type RuntimeDiagnosticReporter = (event: typeof runtimeEvents[number], fields: DiagnosticFields) => void;

export function diagnosticThreadId(id: unknown): string | null {
  return typeof id === 'string' && /^thread_[a-f0-9]{20}$/u.test(id) ? id : null;
}

const reasons = new Set([
  'turn_failed', 'context_compaction_failed', 'extension_turn_settled', 'extension_turn_settled_failed',
  'extension.notice', 'tool_cleanup_failed', 'policy_blocked', 'permission_denied', 'sandbox_unavailable',
  'network_denied', 'sandbox_denied', 'file_edit_conflict', 'preview_changed', 'process_exit', 'rate_limited',
  'timeout', 'unauthorized', 'context_length', 'connection', 'quota',
]);
const tools = new Set([
  'exec_command', 'write_stdin', 'apply_patch', 'shell', 'read_file', 'list_dir', 'grep_files', 'view_image',
  'run_shell_command', 'write_shell_process', 'read_shell_process', 'git_inspect', 'search_text', 'list_directory',
  'write_file', 'append_file', 'delete_file', 'edit', 'edit_file',
  'web_search', 'spawn_agent', 'wait_agent', 'userShell', 'mcp', 'other',
]);
const phases = new Set(['http.failed', 'http.headers', 'http.stream_failed', 'model.failed']);

/** Runtime stdout also carries ordinary console output. Never accept an arbitrary JSON object as log details. */
export function parseRuntimeDiagnostic(input: unknown) {
  if (!input || typeof input !== 'object') return null;
  const { event, fields } = input as { event?: typeof runtimeEvents[number]; fields?: Record<string, unknown> };
  if (!event || !runtimeEvents.includes(event) || !fields || typeof fields !== 'object') return null;
  const safe: Record<string, string | number | boolean | null> = {};
  if ('threadId' in fields) safe.threadId = diagnosticThreadId(fields.threadId);
  if (typeof fields.turnId === 'string' && /^turn_[a-f0-9]{20}$/u.test(fields.turnId)) safe.turnId = fields.turnId;
  if (typeof fields.requestId === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(fields.requestId)) {
    safe.requestId = fields.requestId;
  }
  for (const key of ['seq', 'activeTurns', 'status', 'elapsedMs', 'attempt', 'stepSeq', 'responseBytes',
    'toolCount', 'providerToolCount', 'toolCallCount', 'toolsStarted', 'toolsCompleted']) {
    const value = fields[key];
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) safe[key] = value;
  }
  if ('finishReason' in fields) safe.finishReason = modelFinishReason(fields.finishReason);
  if (typeof fields.providerToolCall === 'boolean') safe.providerToolCall = fields.providerToolCall;
  if (typeof fields.interruptedByRuntime === 'boolean') safe.interruptedByRuntime = fields.interruptedByRuntime;
  if (typeof fields.code === 'string' && reasons.has(fields.code)) safe.code = fields.code;
  if (typeof fields.reason === 'string' && reasons.has(fields.reason)) safe.reason = fields.reason;
  if (typeof fields.tool === 'string') safe.tool = tools.has(fields.tool) ? fields.tool : 'other';
  if (typeof fields.phase === 'string' && phases.has(fields.phase)) safe.phase = fields.phase;
  if ('errorName' in fields) safe.errorName = diagnosticErrorName(fields.errorName);
  if ('errorCode' in fields) safe.errorCode = diagnosticErrorCode(fields.errorCode);
  if ('errorStack' in fields) safe.errorStack = diagnosticCallSites(fields.errorStack);
  return { type: 'diagnostic', event, fields: safe } as const;
}
