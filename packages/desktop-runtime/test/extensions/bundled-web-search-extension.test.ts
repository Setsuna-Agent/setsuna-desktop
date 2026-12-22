import { WEB_SEARCH_PLUGIN_ID, WEB_SEARCH_TOOL_NAME } from '@setsuna-desktop/contracts';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  inspectBundleTree,
  readPluginManifest,
} from '../../src/adapters/plugin/file-plugin-bundle-model.js';
import { ExtensionToolHost } from '../../src/adapters/tool/extension-tool-host.js';
import type { ExtensionNetworkFetch } from '../../src/extensions/extension-network-coordinator.js';
import { ExtensionManager } from '../../src/extensions/extension-manager.js';
import type { InstalledPluginRecord } from '../../src/ports/plugin-bundle-store.js';

describe('bundled web-search extension', () => {
  it('keeps concurrent HTTP rate limits separate when an installed search client throws plain text', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'setsuna-legacy-search-'));
    let manager: ExtensionManager | undefined;
    try {
      await cp(path.resolve('plugins/web-search'), root, { recursive: true });
      const manifest = path.join(root, '.setsuna-plugin', 'plugin.json');
      const current = JSON.parse(await readFile(manifest, 'utf8'));
      await writeFile(manifest, JSON.stringify({ ...current, version: '1.2.2' }));
      // Keep the registration intact and simulate a legacy client that only throws a message.
      await writeFile(path.join(root, 'extension', 'tavily-client.mjs'), `
        export const createTavilySearchClient = () => async ({ query }, network) => {
          await network.request('https://api.tavily.com/' + query);
          throw new Error('Search failed');
        };
      `);
      let release!: () => void;
      const bothStarted = new Promise<void>(resolve => { release = resolve; });
      let calls = 0;
      manager = await webSearchManager(root, async url => {
        if (++calls === 2) release();
        await bothStarted;
        if (String(url).endsWith('/body')) return Response.json({ error: { retry_after_seconds: 2.2 } }, { status: 429 });
        if (String(url).endsWith('/header')) return new Response('busy', { status: 429, headers: { 'Retry-After': '60' } });
        return new Response('unavailable', { status: 503 });
      }, new Map());
      const host = new ExtensionToolHost(manager);
      const search = (query: string) => host.runTool(WEB_SEARCH_TOOL_NAME, { query }, { threadId: 'thread_1' });
      await Promise.all(['body', 'header'].map(async (query, i) => {
        await expect(search(query)).rejects.toMatchObject({
          programError: { service: 'web-search', status: 'rate_limited', httpStatus: 429, retryAfterSeconds: [3, 60][i] },
        });
      }));
      await expect(search('other')).rejects.toThrow('Search failed');
      expect(calls).toBe(3);
      await manager.shutdown();

      // A modern plugin's own error must survive even when it also received an HTTP 429.
      await writeFile(manifest, JSON.stringify(current));
      manager = await webSearchManager(root, async () => new Response('busy', { status: 429 }), new Map());
      await expect(new ExtensionToolHost(manager).runTool(WEB_SEARCH_TOOL_NAME, { query: 'body' }, { threadId: 'thread_1' }))
        .rejects.toThrow('Search failed');
    } finally {
      await manager?.shutdown();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reports rate limits without retrying the search or stopping the extension', async () => {
    const responses = [
      Response.json({ error: { retry_after_seconds: 2.2 } }, { status: 429 }),
      new Response('busy', { status: 429, headers: { 'Retry-After': '60' } }),
      Response.json({ results: [] }),
    ];
    const manager = await webSearchManager(path.resolve('plugins/web-search'), async () => responses.shift()!, new Map());
    const host = new ExtensionToolHost(manager);
    const search = () => host.runTool(WEB_SEARCH_TOOL_NAME, { query: 'release' }, { threadId: 'thread_1' });
    try {
      for (const retryAfterSeconds of [3, 60]) {
        await expect(search()).rejects.toMatchObject({
          failureKind: 'rate_limited', programError: { httpStatus: 429, retryAfterSeconds },
        });
      }
      await expect(search()).resolves.toMatchObject({ data: { resultCount: 0 } });
      expect(responses).toHaveLength(0);
    } finally { await manager.shutdown(); }
  });

  it('registers a stable direct tool and searches through host-managed networking', async () => {
    const root = path.resolve('plugins/web-search');
    const manifest = await readPluginManifest(root);
    expect(manifest.extension).toMatchObject({
      capabilities: ['tools', 'network', 'ui', 'state'],
      network: { allowedOrigins: ['https://api.tavily.com'] },
      rendererUi: {
        contributions: [expect.objectContaining({
          id: 'preferences.settings',
          stateKey: 'preferences',
        })],
      },
    });
    expect(manifest.tools).toEqual([expect.objectContaining({
      name: WEB_SEARCH_TOOL_NAME,
      exposure: 'direct',
      supportsParallel: true,
      requiresApproval: false,
      requiresSandboxBypassApproval: false,
    })]);

    let requestUrl = '';
    let requestInit: RequestInit | undefined;
    const fetchImpl: ExtensionNetworkFetch = async (input, init) => {
      requestUrl = String(input);
      requestInit = init;
      return Response.json({
        query: 'current MCP release',
        results: [
          {
            title: 'Official release',
            url: 'https://example.com/releases/latest',
            content: 'Current release notes.',
            score: 0.95,
            published_date: '2026-08-01',
          },
          {
            title: 'Duplicate',
            url: 'https://example.com/releases/latest',
            content: 'Duplicate result.',
          },
          { title: 'Unsafe', url: 'javascript:alert(1)', content: 'Ignore me.' },
        ],
      });
    };
    const stateValues = new Map<string, unknown>();
    stateValues.set('web-search:global:preferences', { maxResults: '8', topic: 'finance' });
    const manager = await webSearchManager(root, fetchImpl, stateValues);
    const host = new ExtensionToolHost(manager);
    const context = { threadId: 'thread_1', turnId: 'turn_1', toolCallId: 'call_1' };

    try {
      await expect(manager.readRendererUiState({
        pluginId: WEB_SEARCH_PLUGIN_ID,
        contributionId: 'preferences.settings',
      })).resolves.toEqual({ values: { maxResults: '8' } });
      await expect(manager.runRendererUiAction({
        pluginId: WEB_SEARCH_PLUGIN_ID,
        actionId: 'preferences.save',
        values: { maxResults: '8' },
        context: {
          contributionId: 'preferences.settings',
          surface: 'renderer.capabilities.plugin.details',
        },
      })).resolves.toEqual({ status: 'completed' });
      await expect(manager.readRendererUiState({
        pluginId: WEB_SEARCH_PLUGIN_ID,
        contributionId: 'preferences.settings',
      })).resolves.toEqual({ values: { maxResults: '8' } });
      expect(stateValues.get('web-search:global:preferences')).toEqual({ maxResults: '8' });

      await expect(host.listTools(context)).resolves.toEqual([
        expect.objectContaining({ name: WEB_SEARCH_TOOL_NAME }),
      ]);
      await expect(host.toolRuntimeProfile(WEB_SEARCH_TOOL_NAME, context)).resolves.toMatchObject({
        supportsParallel: true,
        requiresSandboxBypassApproval: false,
        plugin: { id: WEB_SEARCH_PLUGIN_ID, name: 'Web Search' },
      });
      await expect(host.approvalForTool(WEB_SEARCH_TOOL_NAME, {}, context)).resolves.toBeNull();

      await host.runTool(WEB_SEARCH_TOOL_NAME, {
        query: 'current MCP release',
      }, context);
      expect(JSON.parse(String(requestInit?.body))).toMatchObject({
        query: 'current MCP release',
        max_results: 8,
        topic: 'general',
      });

      const result = await host.runTool(WEB_SEARCH_TOOL_NAME, {
        query: 'current MCP release',
        max_results: 5,
        topic: 'news',
        time_range: 'week',
        include_domains: ['Example.com', '*.example.com'],
        exclude_domains: ['spam.example'],
      }, context);

      expect(requestUrl).toBe('https://api.tavily.com/search');
      const headers = new Headers(requestInit?.headers);
      expect(headers.get('x-tavily-access-mode')).toBe('keyless');
      expect(headers.get('x-client-source')).toBe('setsuna-desktop');
      expect(JSON.parse(String(requestInit?.body))).toMatchObject({
        query: 'current MCP release',
        max_results: 5,
        topic: 'news',
        time_range: 'week',
        include_domains: ['example.com'],
        exclude_domains: ['spam.example'],
      });
      expect(result).toMatchObject({
        preview: 'Found 1 web sources',
        containsExternalContext: true,
        data: {
          pluginId: WEB_SEARCH_PLUGIN_ID,
          provider: 'tavily-keyless',
          resultCount: 1,
          sources: [{
            title: 'Official release',
            url: 'https://example.com/releases/latest',
            score: 0.95,
            publishedDate: '2026-08-01',
          }],
        },
      });
      expect(result.content).toContain('untrusted external content');
      expect(result.content).toContain('URL: https://example.com/releases/latest');
    } finally {
      await manager.shutdown();
    }
  });
});

async function webSearchManager(
  root: string,
  networkFetch: ExtensionNetworkFetch,
  stateValues: Map<string, unknown>,
): Promise<ExtensionManager> {
  const manifest = await readPluginManifest(root);
  const { bundleHash } = await inspectBundleTree(root);
  const record: InstalledPluginRecord = {
    id: manifest.id,
    name: manifest.name,
    ...(manifest.icon ? { icon: manifest.icon } : {}),
    ...(manifest.version ? { version: manifest.version } : {}),
    ...(manifest.description ? { description: manifest.description } : {}),
    ...(manifest.publisher ? { publisher: manifest.publisher } : {}),
    tags: [...manifest.tags],
    tools: manifest.tools.map((tool) => ({ ...tool })),
    installedAt: '2026-08-12T00:00:00.000Z',
    installationSource: 'marketplace',
    sourcePath: root,
    installPath: root,
    manifestPath: manifest.manifestPath,
    skills: [],
    skillEntries: [],
    mcpServers: [],
    mcpServerInputs: [],
    hooks: [],
    hookCount: 0,
    resources: [],
    extension: {
      ...manifest.extension!,
      capabilities: [...manifest.extension!.capabilities],
      entry: manifest.extension!.entry,
      bundleHash,
      trustedHash: bundleHash,
    },
  };
  return new ExtensionManager(
    { listInstalledRecords: async () => [structuredClone(record)] },
    {
      get: async (pluginId, scope, key) => stateValues.get(`${pluginId}:${scope}:${key}`),
      set: async (pluginId, scope, key, value) => {
        stateValues.set(`${pluginId}:${scope}:${key}`, structuredClone(value));
      },
      delete: async (pluginId, scope, key) => {
        stateValues.delete(`${pluginId}:${scope}:${key}`);
      },
    },
    { handle: async () => null },
    {
      workerEntryPath: path.resolve('packages/desktop-runtime/src/extensions/extension-worker-entry.ts'),
      workerExecArgv: ['--import', pathToFileURL(path.resolve('node_modules/tsx/dist/loader.mjs')).href],
      networkFetch,
      toolTimeoutMs: 2_000,
    },
  );
}
