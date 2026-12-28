import {
  diagnosticErrorCode, diagnosticErrorFields, diagnosticThreadId, WORKSPACE_ENTRY_EXISTS_ERROR_CODE,
  type DiagnosticReporter,
} from '@setsuna-desktop/contracts';
import { isFeatureOperationCancelled, KERNEL_FEATURE_OPERATION_ERRORS } from '@setsuna-desktop/feature-core/operation';
import { reportDiagnostic } from '../diagnostics/report.js';

// A path may embed filenames, credentials, user-defined IDs or query text. Keep only known route segments.
const routeSegments = new Set([
  'health', 'v1', 'config', 'threads', 'turns', 'messages', 'queued-turn-inputs', 'steer', 'send-now', 'regenerate',
  'fork', 'context', 'compact', 'events', 'approvals', 'attachments', 'image', 'file-changes', 'projects', 'entries',
  'files', 'workspace', 'data-migration', 'prepare', 'swe', 'app-server', 'features', 'settings', 'catalog', 'models',
  'model-provider', 'memory', 'mcp', 'skills', 'plugin-management', 'automation', 'design', 'image-generation',
  'usage', 'interactive-answer', 'goal', 'conversation-debug', 'collaboration', 'assistants', 'runtime-activity',
]);

type FailedRequest = {
  method: string;
  path: string;
  started: number;
  status?: number;
  senderId?: number;
  error: unknown;
};

export function reportRequestFailure(report: DiagnosticReporter | undefined, request: FailedRequest): void {
  const { error, status, senderId, started, method } = request;
  if (!report || status === 499 || isFeatureOperationCancelled(error)) return;
  const segments = request.path.split('?', 1)[0].split('/', 10);
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
  const fields = diagnosticErrorFields(error);
  reportDiagnostic(report, 'runtime-request-failed', {
    method: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? method : null,
    route: '/' + segments.slice(1).map((part) => routeSegments.has(part) ? part : ':id').join('/'),
    threadId: segments.find((part) => diagnosticThreadId(part)) ?? null,
    senderId: senderId ?? null, status: status ?? null, elapsedMs: Math.round(performance.now() - started),
    ...fields,
    errorCode: typeof code === 'string' && (Object.hasOwn(KERNEL_FEATURE_OPERATION_ERRORS, code) || code === WORKSPACE_ENTRY_EXISTS_ERROR_CODE)
      ? code : diagnosticErrorCode(code) ?? fields.errorCode,
  });
}
