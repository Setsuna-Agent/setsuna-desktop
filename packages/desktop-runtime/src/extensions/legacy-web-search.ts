import { WEB_SEARCH_PLUGIN_ID, WEB_SEARCH_TOOL_NAME } from '@setsuna-desktop/contracts';
import type { InstalledPluginRecord } from '../ports/plugin-bundle-store.js';
import type { ExtensionHandlerContext } from './extension-worker-entry.js';
import { protocolRecord } from './extension-worker-protocol.js';

// Frozen compatibility for shipped direct tools. Remove alongside support for these bundles.
// Starting with 1.2.3 only the plugin owns response parsing, including future protocol changes.
export function isLegacyWebSearch(plugin: InstalledPluginRecord, name: string): boolean {
  return plugin.installationSource === 'marketplace' && plugin.id === WEB_SEARCH_PLUGIN_ID
    && name === WEB_SEARCH_TOOL_NAME && ['1.1.0', '1.2.1', '1.2.2'].includes(plugin.version ?? '');
}

export async function runLegacyWebSearch(context: ExtensionHandlerContext, execute: () => unknown) {
  const network = context.network;
  if (!network) return execute();

  // Only one request can be attributed unambiguously to the thrown error. Never share it between calls.
  const request = network.request;
  let requests = 0;
  let limited: Awaited<ReturnType<typeof request>> | undefined;
  network.request = async (...args) => {
    requests++;
    const response = await request(...args);
    if (response.status === 429) limited = response;
    return response;
  };
  try {
    return await execute();
  } catch (error) {
    if (!limited || requests !== 1 || context.signal.aborted) throw error;
    const body = protocolRecord(await limited.json().catch(() => null));
    const seconds = protocolRecord(body?.error)?.retry_after_seconds;
    const hint = limited.headers['retry-after']?.trim();
    const delay = typeof seconds === 'number' && Number.isFinite(seconds) ? seconds
      : hint && /^\d+$/u.test(hint) ? Number(hint) : (Date.parse(hint ?? '') - Date.now()) / 1000;
    return { failure: {
      status: 'rate_limited', httpStatus: 429,
      ...(Number.isFinite(delay) ? { retryAfterSeconds: Math.max(1, Math.ceil(delay)) } : {}),
    } };
  }
}
