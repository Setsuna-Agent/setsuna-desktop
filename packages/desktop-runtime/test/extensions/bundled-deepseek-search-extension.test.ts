import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it, vi } from 'vitest';
import { FilePluginMarketplace } from '../../src/adapters/plugin/file-plugin-marketplace.js';
import { ExtensionManager } from '../../src/extensions/extension-manager.js';
import type { ExtensionNetworkFetch } from '../../src/extensions/extension-network-coordinator.js';
import { createPluginRuntime } from '../adapters/plugin/support/file-plugin-bundle-store-fixture.js';

it('uses only the configured DeepSeek credential and returns safe, citable results through the marketplace worker', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'setsuna-deepseek-'));
  const catalog = path.resolve('plugins');
  const runtime = await createPluginRuntime(root, catalog);
  const networkFetch = vi.fn<ExtensionNetworkFetch>();
  const manager = new ExtensionManager(runtime.plugins, runtime.extensionState, { handle: async () => null }, {
    secrets: runtime.extensionSecrets,
    networkFetch,
    workerEntryPath: path.resolve('packages/desktop-runtime/src/extensions/extension-worker-entry.ts'),
    workerExecArgv: ['--import', pathToFileURL(path.resolve('node_modules/tsx/dist/loader.mjs')).href],
  });
  runtime.plugins.setRuntimeMutationCoordinator(manager);
  const pluginId = 'deepseek-web-search';
  const search = (input: unknown) => manager.runTool('deepseek_search', input, { threadId: 'thread' });
  try {
    const marketplace = new FilePluginMarketplace(catalog, runtime.plugins);
    await marketplace.installPlugin(pluginId);
    const query = 'Node.js site:nodejs.org';
    await expect(search({ query })).rejects.toThrow(/API key/iu);
    await manager.runRendererUiAction({
      pluginId, actionId: 'settings.save', values: {}, secretChanges: { apiKey: 'test-key' },
      context: { contributionId: 'settings', surface: 'renderer.capabilities.plugin.details' },
    });
    await expect(search({ query, count: 51 })).rejects.toThrow(/count/u);
    expect(networkFetch).not.toHaveBeenCalled();

    const url = 'https://nodejs.org/api/';
    const date = '2026-06-01T00:00:00Z';
    networkFetch.mockResolvedValueOnce(Response.json({ results: [
      { url: 'javascript:alert(1)' }, { url: 'https://user:password@nodejs.org/' },
      { title: 'Node.js', url, summary: 'API reference', date, content: 'unrequested body' },
      { url, title: 'Duplicate' },
    ] }));
    const result = await search({ query, count: 4 });
    const [endpoint, init] = networkFetch.mock.calls[0];
    expect(String(endpoint)).toBe('https://api.deepseek.com/v1/tools/search');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test-key');
    expect(JSON.parse(String(init?.body))).toEqual({ query, count: 4 });
    expect(result).toMatchObject({
      containsExternalContext: true,
      data: { provider: 'deepseek', resultCount: 1, sources: [{ title: 'Node.js', url, publishedDate: date }] },
    });
    expect(JSON.parse(result.content)).toEqual({ query, results: [{ title: 'Node.js', url, summary: 'API reference', date }] });
    expect(JSON.stringify(result)).not.toContain('test-key');

    networkFetch.mockResolvedValueOnce(new Response('test-key', { status: 429, headers: { 'Retry-After': '25' } }));
    await expect(search({ query })).rejects.toMatchObject({
      failureKind: 'rate_limited', programError: { httpStatus: 429, retryAfterSeconds: 25 },
    });
    networkFetch.mockResolvedValueOnce(new Response('test-key', { status: 401 }));
    const denied = search({ query });
    await expect(denied).rejects.toThrow(/API key/iu);
    await expect(denied).rejects.not.toThrow('test-key');
  } finally {
    await manager.shutdown();
    await rm(root, { recursive: true, force: true });
  }
});
