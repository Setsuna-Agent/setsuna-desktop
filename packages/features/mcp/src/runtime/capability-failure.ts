import type { RuntimeMcpServerInput, RuntimeToolDiscoveryFailure } from '@setsuna-desktop/contracts';
import { errorMessage, recordInput } from './shared.js';

function failureStatus(details: Record<string, unknown>, message: string): RuntimeToolDiscoveryFailure['status'] {
  // A status from the transport or RPC envelope outranks the entire response body, including request IDs.
  const code = [details.status, details.statusCode, details.code]
    .find(value => (typeof value === 'number' || typeof value === 'string') && /^-?\d+$/u.test(String(value)))
    ?? /(?:^|\bHTTP(?:\/[\d.]+)?\s+)([1-5]\d\d)\b/iu.exec(message)?.[1];
  if (code !== undefined) {
    switch (Number(code)) {
      case -32601: return 'unsupported';
      case 429: return 'rate_limited';
      case 403: return 'forbidden';
      case 401: return 'auth_required';
      default: return 'unavailable';
    }
  }
  if (/method not found|^(-32601|MCP error -32601)\b/iu.test(message)) return 'unsupported';
  if (/too many requests/iu.test(message)) return 'rate_limited';
  if (/forbidden/iu.test(message)) return 'forbidden';
  if (/unauthorized|(?:oauth|authenticat|login|sign.in).*required|requires? .*oauth/iu.test(message)) return 'auth_required';
  return 'unavailable';
}

export function capabilityFailure(error: unknown, server: RuntimeMcpServerInput, capability: string): RuntimeToolDiscoveryFailure {
  const details = recordInput(error);
  const status = failureStatus(details, typeof details.message === 'string' ? details.message : errorMessage(error));
  const data = recordInput(details.data);
  const retry = Number(details.retryAfterSeconds ?? details.retry_after_seconds ?? data.retryAfterSeconds ?? data.retry_after_seconds);
  return {
    server: server.key, capability, status,
    ...(status === 'rate_limited' && Number.isSafeInteger(Math.ceil(retry * 1000)) && retry > 0 ? { retryAfterSeconds: Math.ceil(retry) } : {}),
  };
}
