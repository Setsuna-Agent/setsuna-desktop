import type { RuntimeFactory, RuntimeServerOptions } from '../types.js';
import { RuntimeUseCaseError } from '../../runtime/use-cases/errors.js';
import type { AppServerCommandExecManager } from './command-exec.js';
import type { AppServerConnectionRegistry } from './connections.js';
import { appServerDispatchApprovalAnswer } from './collaboration-approval.js';
import { dispatchAppServerRpcRequest } from './dispatcher.js';
import { AppServerRpcError, appServerRpcError } from './errors.js';
import type { AppServerFsManager } from './fs-protocol.js';
import { recordInput } from './input.js';
import { appServerApprovalAnswerFromResponse } from './protocol.js';
import type { AppServerRpcRequest, AppServerRpcResponse } from './rpc-types.js';

export async function handleAppServerRpcRequest(
  runtime: RuntimeFactory,
  request: unknown,
  options: RuntimeServerOptions,
  commandExecManager: AppServerCommandExecManager,
  fsManager: AppServerFsManager,
  connectionId?: string,
  connectionRegistry?: AppServerConnectionRegistry,
): Promise<AppServerRpcResponse | null> {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    return appServerRpcError(null, -32600, 'Invalid Request');
  }
  const rawId = (request as { id?: unknown }).id;
  if (rawId !== undefined && rawId !== null && typeof rawId !== 'string' && typeof rawId !== 'number') {
    return appServerRpcError(null, -32600, 'Invalid Request');
  }
  const message = request as AppServerRpcRequest;
  const id = rawId ?? null;
  if (typeof message.method !== 'string') {
    if (message.id !== undefined && ('result' in message || 'error' in message)) {
      return await handleAppServerRpcResponseEnvelope(runtime, message);
    }
    return appServerRpcError(id, -32600, 'Invalid Request');
  }
  if (message.id === undefined) {
    if (message.method === 'initialized') return null;
    return null;
  }

  try {
    const result = await dispatchAppServerRpcRequest(
      runtime,
      message.method,
      message.params,
      options,
      commandExecManager,
      fsManager,
      connectionId,
      connectionRegistry,
    );
    return { id, result };
  } catch (error) {
    if (error instanceof AppServerRpcError) return appServerRpcError(id, error.code, error.message, error.data);
    if (error instanceof RuntimeUseCaseError) {
      return appServerRpcError(id, appServerUseCaseErrorCode(error), error.message, error.details);
    }
    return appServerRpcError(id, -32603, error instanceof Error ? error.message : String(error));
  }
}

function appServerUseCaseErrorCode(error: RuntimeUseCaseError): number {
  if (error.code === 'thread_not_found') return -32004;
  if (error.code === 'invalid_input' || error.code === 'mcp_server_not_found') return -32602;
  return -32600;
}

async function handleAppServerRpcResponseEnvelope(
  runtime: RuntimeFactory,
  request: AppServerRpcRequest,
): Promise<AppServerRpcResponse | null> {
  const approvalId = typeof request.id === 'string' ? request.id : String(request.id ?? '');
  if (!approvalId) return appServerRpcError(null, -32600, 'Invalid Request');
  if (runtime.agentLoop.answerAppServerDynamicToolResponse(request.id, request)) return null;
  try {
    const result = recordInput(request.result);
    const answer = !request.error && Object.hasOwn(result, 'answers')
      ? appServerDispatchApprovalAnswer((await runtime.approvalGate.listApprovals()).approvals.find((entry) => entry.id === approvalId), result.answers)
      : appServerApprovalAnswerFromResponse(request);
    await runtime.approvalGate.answerApproval(approvalId, answer);
    return null;
  } catch (error) {
    if (error instanceof AppServerRpcError) return appServerRpcError(request.id ?? null, error.code, error.message, error.data);
    return appServerRpcError(request.id ?? null, -32603, error instanceof Error ? error.message : String(error));
  }
}
