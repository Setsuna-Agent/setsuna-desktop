import type { RuntimeMcpServerInput, RuntimeToolDiscoveryFailure } from '@setsuna-desktop/contracts';
import { errorMessage } from './shared.js';

export function capabilityFailure(error: unknown, server: RuntimeMcpServerInput, capability: string): RuntimeToolDiscoveryFailure {
  const details = error && typeof error === 'object' ? error as Record<string, unknown> : {};
  const code = Number(details.status ?? details.statusCode ?? details.code);
  const message = errorMessage(error);
  const status = code === -32601 || /-32601|method not found/iu.test(message) ? 'unsupported'
    : code === 429 || /\b429\b|too many requests/iu.test(message) ? 'rate_limited'
    : code === 403 || /\b403\b|forbidden/iu.test(message) ? 'forbidden'
    : code === 401 || /\b401\b|unauthorized|(?:oauth|authenticat|login|sign.in).*required|requires? .*oauth/iu.test(message) ? 'auth_required'
    : 'unavailable';
  const data = details.data && typeof details.data === 'object' ? details.data as Record<string, unknown> : {};
  const retry = Number(details.retryAfterSeconds ?? details.retry_after_seconds ?? data.retry_after_seconds);
  return {
    server: server.key, capability, status,
    ...(status === 'rate_limited' && Number.isFinite(retry) && retry > 0 ? { retryAfterSeconds: Math.ceil(retry) } : {}),
  };
}
