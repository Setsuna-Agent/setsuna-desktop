import type { RuntimePluginSummary, RuntimeToolDefinition } from '@setsuna-desktop/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ThreadInventories, TurnDiscovery } from '../../../src/loop/tools/deferred-tools.js';
import type { ToolOrchestrator } from '../../../src/loop/tools/tool-orchestrator.js';
import {
  READ_TOOL_RESULT_PAGE_BYTES,
  READ_TOOL_RESULT_TOOL_NAME,
  RuntimeToolRouter,
} from '../../../src/loop/tools/tool-router.js';
import type { ToolResultStore } from '../../../src/ports/tool-result-store.js';
import type { RuntimeToolExecutionContext, ToolHost } from '../../../src/ports/tool-host.js';
import { RuntimeApiToolHost } from '../../../src/adapters/tool/runtime-api-tool-host.js';
import { installedAppBuilder, installedPluginBuilder } from '../../support/app-builder.js';

const RUNTIME_PROVIDED_NAMES = [READ_TOOL_RESULT_TOOL_NAME];

describe('RuntimeToolRouter', () => {
  it.each(['app-builder', 'plugin-builder'])('loads shared native tools for the selected %s and records its identity', async (id) => {
    const plugins = { listPlugins: async () => ({ plugins: [installedAppBuilder(), installedPluginBuilder()] }) };
    const toolHost = new RuntimeApiToolHost({ request: async () => ({ ok: true, status: 200, data: {} }) }, plugins);
    const runToolCall = vi.fn(async () => ({ content: 'done', processed: true, status: 'success' as const }));
    const router = await RuntimeToolRouter.create({
      toolHost, pluginStore: plugins, context: runtimeToolContext(), selectedPluginIds: [id],
      approvalPolicy: 'on-request', orchestrator: { runToolCall } as unknown as ToolOrchestrator,
    });
    expect(router.tools.map((tool) => tool.name)).toContain('read_runtime_api');
    expect(router.catalogToolDefinitions[0].source?.plugins?.map((plugin) => plugin.id)).toEqual([id]);
    await router.runToolCall({ id: 'read', name: 'read_runtime_api', arguments: '{}' }, { path: '/v1/projects' });
    const invocation = runToolCall.mock.calls[0] as unknown as Parameters<ToolOrchestrator['runToolCall']>;
    expect(invocation[4]?.plugin?.id).toBe(id);
  });

  it('loads explicitly selected plugin tools without search while preserving permission and lifecycle filters', async () => {
    const plugin = { id: 'app-builder', name: 'App Builder' };
    const names = ['read_runtime_api', 'configure_plugin', 'verify_plugin'];
    const toolHost: ToolHost = {
      listTools: async () => names.map((name) => ({ name, description: name, inputSchema: { type: 'object' } })),
      toolRuntimeProfile: async () => ({ plugin }),
      runTool: async () => ({ content: 'unused' }),
    };
    const options = { toolHost, context: runtimeToolContext(), approvalPolicy: 'on-request' as const, orchestrator: null };
    const ordinary = await RuntimeToolRouter.create(options);
    expect(ordinary.tools.map(({ name }) => name)).not.toEqual(expect.arrayContaining(names));
    const selected = await RuntimeToolRouter.create({ ...options, selectedPluginIds: [plugin.id] });
    expect(selected.tools.map(({ name }) => name)).toEqual(expect.arrayContaining(names));
    expect(selected.catalogToolDefinitions.every((tool) => tool.source?.plugins?.[0].id === plugin.id)).toBe(true);
    const readOnly = await RuntimeToolRouter.create({
      ...options, selectedPluginIds: [plugin.id], allowTool: (tool) => tool.name === 'read_runtime_api',
    });
    expect(readOnly.tools.map(({ name }) => name)).toContain('read_runtime_api');
    expect(readOnly.canRouteTool('configure_plugin')).toBe(false);
    expect(readOnly.canRouteTool('verify_plugin')).toBe(false);
    const removed = await RuntimeToolRouter.create({
      ...options, selectedPluginIds: [plugin.id], toolHost: { ...toolHost, listTools: async () => [] },
    });
    expect(removed.canRouteTool('read_runtime_api')).toBe(false);
  });

  it('resolves CLI ownership per invocation and drops it when plugins are disabled or removed', async () => {
    const plugin: RuntimePluginSummary = {
      id: 'github', name: 'GitHub', installedAt: '', skills: [], hooks: [], hookCount: 0, resources: [], mcpServers: [],
      connectors: [{ id: 'cli', name: 'GitHub CLI', kind: 'cli', command: 'gh', required: false,
        installUrl: 'https://cli.github.com', setupCommands: [] }],
    };
    const runToolCall = vi.fn(async () => ({ content: 'done', processed: true, status: 'success' as const }));
    const options = {
      approvalPolicy: 'on-request' as const, context: runtimeToolContext(), toolHost: catalogToolHost(),
      orchestrator: { runToolCall } as unknown as ToolOrchestrator,
      pluginStore: { listPlugins: vi.fn(async () => ({ plugins: [plugin] })) },
    };
    const call = { id: 'call_cli', name: 'run_shell_command', arguments: '{"command":"gh pr list"}' };
    const resolveOwner = async (router: RuntimeToolRouter) => {
      await router.runToolCall(call, { command: 'gh pr list' });
      const invocation = runToolCall.mock.calls.at(-1) as unknown as Parameters<ToolOrchestrator['runToolCall']>;
      expect(invocation[3]).toBe('on-request');
      return invocation[4]?.resolvePlugin;
    };
    const resolve = await resolveOwner(await RuntimeToolRouter.create(options));
    expect(resolve?.(call, { command: 'gh pr list' })).toEqual({ id: 'github', name: 'GitHub' });
    expect(resolve?.(call, { command: 'git status' })).toBeUndefined();
    const disabled = await resolveOwner(await RuntimeToolRouter.create({
      ...options, context: { ...options.context, features: { plugins: false } },
    }));
    expect(disabled?.(call, { command: 'gh pr list' })).toBeUndefined();
    options.pluginStore.listPlugins.mockResolvedValue({ plugins: [] });
    const removed = await resolveOwner(await RuntimeToolRouter.create(options));
    expect(removed?.(call, { command: 'gh pr list' })).toBeUndefined();
  });

  it('discovers integrations by installed provenance and refreshes that metadata with the allowed catalog', async () => {
    const plugin: RuntimePluginSummary = {
      id: 'github', name: 'GitHub', description: 'Repository pull requests', installedAt: '',
      skills: [], hooks: [], hookCount: 0, resources: [],
      mcpServers: [{ key: 'service-42', label: 'Repository service', transport: 'streamableHttp', owned: true }],
    };
    const lookup: RuntimeToolDefinition = {
      name: 'mcp__service_42__lookup', description: 'Find items',
      inputSchema: { type: 'object', properties: { branchRef: { type: 'string' } } },
      source: { kind: 'mcp', id: 'service-42', name: 'Repository service' },
    };
    const catalog: RuntimeToolDefinition[] = [{ name: 'configure_skill', description: 'Skills', inputSchema: { type: 'object' } }];
    const options = {
      approvalPolicy: 'on-request' as const, context: runtimeToolContext(), orchestrator: null,
      pluginStore: { listPlugins: vi.fn(async () => ({ plugins: [plugin] })) },
      toolHost: { listTools: async () => catalog, runTool: async () => ({ content: 'unused' }) },
    };
    const discovery = new TurnDiscovery();
    const initial = await RuntimeToolRouter.create({ ...options, discovery });
    catalog.push(lookup);
    const started = await RuntimeToolRouter.create({ ...options, discovery });
    expect(started.tools).toEqual(initial.tools);
    expect(JSON.parse(started.searchTools({ query: 'GitHub' })).tools).toMatchObject([{ name: lookup.name }]);
    const active = await RuntimeToolRouter.create({ ...options, discovery });
    expect(active.tools).toContainEqual(expect.objectContaining({ name: lookup.name }));
    catalog.reverse();
    const router = await RuntimeToolRouter.create(options);
    const search = router.tools.find((tool) => tool.name === 'search_tools');
    expect(search?.description).toContain('Repository pull requests');
    expect(active.tools.slice(0, initial.tools.length)).toEqual(initial.tools);
    expect(active.tools.at(-1)?.name).toBe(lookup.name);
    expect(router.tools.find((tool) => tool.name === lookup.name)).toBeUndefined();
    const found = JSON.parse(router.searchTools({ query: 'GitHub' }));
    expect(found.tools).toMatchObject([{ name: lookup.name, source: { plugins: [{ id: 'github', name: 'GitHub' }] } }]);
    expect(router.searchTools({ query: 'branchRef' })).toContain(lookup.name);
    expect(router.tools.find((tool) => tool.name === lookup.name)?.inputSchema).toEqual(lookup.inputSchema);

    options.pluginStore.listPlugins.mockResolvedValue({ plugins: [] });
    const uninstalled = await RuntimeToolRouter.create(options);
    expect(JSON.parse(uninstalled.searchTools({ query: 'GitHub' })).tools).toEqual([]);
    const filtered = await RuntimeToolRouter.create({ ...options, allowTool: () => false });
    expect(filtered.tools.some((tool) => tool.source)).toBe(false);
    expect(filtered.searchTools({ query: 'lookup' })).not.toContain(lookup.name);
  });

  it('keeps read-only discovery and local commands separate from remote mutations', async () => {
    const tools = [
      'search_text', 'exec_command', 'edit', 'write_file', 'mcp__forge__create_branch',
      'mcp__forge__update_issue_status', 'mcp__forge__issue_write', 'mcp__forge__list_issues',
      'mcp__forge__search_code', 'mcp__forge__create_or_update_file', 'mcp__forge__issue_read', 'mcp__forge__search_issues',
    ].map(name => ({ name, description: '', inputSchema: { type: 'object' } }));
    const router = await RuntimeToolRouter.create({
      approvalPolicy: 'on-request', context: runtimeToolContext(), orchestrator: null,
      toolHost: { listTools: async () => tools, runTool: async () => ({ content: '' }) },
    });
    const find = (query: string) => JSON.parse(router.searchTools({ query, load: false, limit: 5 }))
      .tools.map((tool: RuntimeToolDefinition) => tool.name);
    expect(find('git -C repo status --branch')).toEqual(['exec_command']);
    expect(find('不使用 Forge，只看本地 git status')[0]).toBe('exec_command');
    expect(find('不要执行 git status，只搜工作区代码')[0]).toBe('search_text');
    expect(find('搜索当前项目代码')[0]).toBe('search_text');
    expect(find('在本地代码中查找 create_or_update_file 的引用')[0]).toBe('search_text');
    expect(find('禁止编辑本地文件')).not.toContain('edit');
    expect(find('搜索Forge代码')[0]).toBe('mcp__forge__search_code');
    expect(find('不用工作区副本，去 Forge 找代码')[0]).toBe('mcp__forge__search_code');
    expect(find('Skip Forge and search the local code')[0]).toBe('search_text');
    expect(find('筛选 Forge 上标题含重试的未关闭工单，只看 issue')[0]).toBe('mcp__forge__search_issues');
    expect(find('在 Forge 查一下工单 #35 的标题和状态')[0]).toBe('mcp__forge__issue_read');
    expect(find('搜索 Forge 上包含 #35 的工单')[0]).toBe('mcp__forge__search_issues');
    expect(find('Forge 工单清单，不需要按关键词过滤')[0]).toBe('mcp__forge__list_issues');
    const readOnly = find('List Forge issues, don’t write anything');
    expect(readOnly[0]).toBe('mcp__forge__list_issues');
    expect(readOnly.filter((name: string) => /create|update|write|edit/u.test(name))).toEqual([]);
    expect(find('分别编辑工作区文件，不要上传到 Forge')[0]).toBe('edit');
    expect(find('编辑Forge文件')[0]).toBe('mcp__forge__create_or_update_file');
  });

  it('loads the requested resource even if its ID appears in an unrelated tool example', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    const tools = [
      { name: 'mcp__notes__fetch', description: 'Fetch a page by ID.' },
      { name: 'mcp__notes__get_users', description: `Get users by ID, for example ${id}.` },
    ].map(tool => ({ ...tool, inputSchema: { type: 'object' } }));
    const router = await RuntimeToolRouter.create({
      approvalPolicy: 'on-request', context: runtimeToolContext(), orchestrator: null,
      toolHost: { listTools: async () => tools, runTool: async () => ({ content: '' }) },
    });
    const load = (query: string) => JSON.parse(router.searchTools({ query, load: true })).loaded;
    expect(load(`Read the content of Notes page with ID ${id}`)).toEqual(['mcp__notes__fetch']);
    expect(load(`查询 Notes 用户 ID ${id} 的资料`)).toEqual(['mcp__notes__get_users']);
  });

  it('keeps preview and activation distinct across turns and never substitutes a revoked service', async () => {
    const inventories = new ThreadInventories();
    const catalog: RuntimeToolDefinition[] = ['read_file', 'search_text', 'run_code', 'append_file', 'configure_skill', 'mcp__forge__create_issue', 'mcp__forge__search_issues',
      'mcp__forge__list_issues'].map(name => ({ name, description: '', inputSchema: { type: 'object' } }));
    const step = async () => RuntimeToolRouter.create({
      approvalPolicy: 'on-request', context: runtimeToolContext(), orchestrator: null, discovery: inventories.begin('thread'),
      toolHost: { listTools: async () => catalog, runTool: async () => ({ content: '' }) },
    });
    const source = { kind: 'mcp' as const, id: 'forge', name: 'Forge' };
    for (const tool of catalog) if (tool.name.startsWith('mcp__forge__')) tool.source = source;
    const initial = await step();
    const stable = initial.tools;
    for (const query of ['查找源码', '搜索代码', 'search code']) {
      expect(JSON.parse(initial.searchTools({ query })).tools[0].name).toBe('search_text');
    }
    expect(initial.searchTools({ query: '读取文件' })).not.toContain('append_file');
    catalog.push({ name: 'mcp__archive__search_issues', description: '', inputSchema: { type: 'object' } });
    for (const tool of catalog) {
      if (tool.source) tool.source = { ...source, plugins: [{ id: 'acct', name: 'LatePlugin' }] };
    }
    const later = await step();
    expect(later.searchTools({ query: 'LatePlugin', load: false })).toContain('mcp__forge__');
    expect(later.tools).toEqual(stable);
    const preview = JSON.parse(later.searchTools({ query: '查找 forge 工单，不要修改', load: false }));
    expect(preview.tools[0].name).toBe('mcp__forge__search_issues');
    expect(preview.tools.map((tool: RuntimeToolDefinition) => tool.name)).not.toContain('mcp__forge__create_issue');
    expect(later.tools).toEqual(stable);
    const target = 'mcp__archive__search_issues';
    expect(JSON.parse(later.searchTools({ query: target })).loaded).toEqual([target]);
    expect(later.tools.slice(0, -1)).toEqual(stable);
    const previewContent = later.searchTools({ query: target, load: false });
    expect(JSON.parse(previewContent)).toMatchObject({ loaded: [], tools: [{ name: target, available: true }] });
    const replay = inventories.begin('thread');
    replay.restore([{ role: 'tool', id: 'preview', status: 'complete', toolName: 'search_tools',
      content: previewContent, createdAt: 'now' }]);
    expect(replay.loaded.size).toBe(0);
    catalog.pop();
    const revoked = await step();
    expect(JSON.parse(revoked.searchTools({ query: target, load: true })).tools).toEqual([]);
    expect(revoked.tools).toEqual(stable);
  });

  it.each([
    ['mcp__docs__search', 'mcp__docs__delete'],
    ['configure_plugin', 'remove_plugin_bundle'],
    ['extension__docs__search', 'extension__docs__delete'],
  ])('loads %s on demand across router rebuilds while preserving permissions and approval', async (searchTool, deleteTool) => {
    const discovery = new TurnDiscovery();
    const runToolCall = vi.fn(async () => ({ content: 'done', processed: true, status: 'success' as const }));
    const tools: RuntimeToolDefinition[] = [
      { name: 'read_file', description: 'Read files', inputSchema: { type: 'object' } },
      { name: searchTool, description: 'Search documents', inputSchema: { type: 'object', description: 'Large schema '.repeat(2000) } },
      { name: deleteTool, description: 'Delete documents', inputSchema: { type: 'object' } },
    ];
    const options = {
      approvalPolicy: 'on-request' as const, context: runtimeToolContext(), discovery,
      orchestrator: { runToolCall } as unknown as ToolOrchestrator,
      toolHost: { listTools: async () => tools, runTool: async () => ({ content: 'unused' }) },
      allowTool: (tool: RuntimeToolDefinition) => tool.name !== deleteTool,
    };
    const unrestricted = await RuntimeToolRouter.create({ ...options, allowTool: undefined, discovery: new TurnDiscovery() });
    expect(JSON.parse(unrestricted.searchTools({ query: searchTool })).tools.map((tool: RuntimeToolDefinition) => tool.name)).toEqual([searchTool]);
    expect(unrestricted.tools.map(tool => tool.name)).not.toContain(deleteTool);
    const router = await RuntimeToolRouter.create(options);
    expect(router.tools.map((tool) => tool.name)).toEqual(['read_file', 'search_tools', READ_TOOL_RESULT_TOOL_NAME]);
    expect(JSON.stringify(router.tools).length).toBeLessThan(JSON.stringify(tools).length / 5);
    const query = searchTool === 'configure_plugin' ? 'configure plugin' : 'documents search';
    expect(router.searchTools({ query })).toContain(searchTool);
    expect(router.searchTools({ query: 'delete' })).not.toContain(deleteTool);
    const rebuilt = await RuntimeToolRouter.create(options);
    expect(rebuilt.tools).toContainEqual(tools[1]);
    await rebuilt.runToolCall({ id: 'call_search', name: tools[1]!.name, arguments: '{}' }, {});
    expect(runToolCall).toHaveBeenCalledWith(expect.objectContaining({ name: tools[1]!.name }), {}, expect.anything(), 'on-request', expect.anything());
    const revoked = await RuntimeToolRouter.create({ ...options, allowTool: (tool) => tool.name === 'read_file' });
    expect(revoked.tools.map((tool) => tool.name)).toEqual(['read_file', READ_TOOL_RESULT_TOOL_NAME]);
    expect(revoked.canRouteTool(tools[1]!.name)).toBe(false);
  });
  it('advertises direct host tools plus the runtime-provided tools', async () => {
    const router = await RuntimeToolRouter.create({
      approvalPolicy: 'on-request',
      context: runtimeToolContext(),
      orchestrator: null,
      toolHost: directToolHost(),
    });

    expect(router.tools.map((tool) => tool.name)).toEqual(['direct_tool', 'news_lookup', ...RUNTIME_PROVIDED_NAMES]);
    await expect(router.toolRuntimeMetadata()).resolves.toEqual([
      expect.objectContaining({ name: 'direct_tool', source: 'host' }),
      expect.objectContaining({ name: 'news_lookup', source: 'host' }),
      expect.objectContaining({ name: READ_TOOL_RESULT_TOOL_NAME, source: 'host' }),
    ]);
  });

  it('continues to exclude explicitly hidden tools from routing', async () => {
    const runToolCall = vi.fn();
    const router = await RuntimeToolRouter.create({
      approvalPolicy: 'on-request',
      context: runtimeToolContext(),
      orchestrator: { runToolCall } as unknown as ToolOrchestrator,
      toolHost: hiddenToolHost(),
    });

    expect(router.tools.map((tool) => tool.name)).toEqual(['direct_tool', ...RUNTIME_PROVIDED_NAMES]);
    expect(router.canRouteTool('internal_tool')).toBe(false);
    await expect(router.runToolCall({ id: 'call_hidden', name: 'internal_tool', arguments: '{}' }, {}))
      .rejects.toThrow('is not registered in the allowed tool catalog');
    expect(runToolCall).not.toHaveBeenCalled();
  });

  it('advertises every visible host tool in catalog order', async () => {
    const router = await RuntimeToolRouter.create({
      approvalPolicy: 'on-request',
      context: runtimeToolContext(),
      orchestrator: null,
      toolHost: catalogToolHost(),
    });

    expect(router.tools.map((tool) => tool.name)).toEqual([
      'read_file',
      'recall_memory',
      'browser_snapshot',
      'run_shell_command',
      'find_files',
      ...RUNTIME_PROVIDED_NAMES,
    ]);
    await expect(router.toolRuntimeMetadata()).resolves.toEqual([
      expect.objectContaining({ name: 'read_file' }),
      expect.objectContaining({ name: 'recall_memory' }),
      expect.objectContaining({ name: 'browser_snapshot' }),
      expect.objectContaining({ name: 'run_shell_command' }),
      expect.objectContaining({ name: 'find_files' }),
      expect.objectContaining({ name: READ_TOOL_RESULT_TOOL_NAME }),
    ]);
  });

  it('routes an advertised host tool through the normal execution chain', async () => {
    const runToolCall = vi.fn(async () => ({ content: 'done', processed: true, status: 'success' as const }));
    const router = await RuntimeToolRouter.create({
      approvalPolicy: 'on-request',
      context: runtimeToolContext(),
      orchestrator: { runToolCall } as unknown as ToolOrchestrator,
      toolHost: catalogToolHost(),
    });

    expect(router.tools.map((tool) => tool.name)).toContain('run_shell_command');
    await router.runToolCall({ id: 'call_1', name: 'run_shell_command', arguments: '{}' }, {});

    expect(runToolCall).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'run_shell_command' }),
      {},
      expect.objectContaining({ turnId: 'turn_1' }),
      'on-request',
      expect.objectContaining({ waitsForRuntimeCancellation: true }),
    );
  });

  it('exposes only allowed tools in a read-only catalog', async () => {
    const router = await RuntimeToolRouter.create({
      approvalPolicy: 'on-request',
      context: runtimeToolContext(),
      orchestrator: null,
      toolHost: catalogToolHost(),
      allowTool: (tool) => tool.name === 'read_file' || tool.name === 'find_files',
    });

    expect(router.tools.map((tool) => tool.name)).toEqual(['read_file', 'find_files', READ_TOOL_RESULT_TOOL_NAME]);
    expect(router.canRouteTool('run_shell_command')).toBe(false);
    expect(router.canRouteTool('find_files')).toBe(true);
  });

  it('reads tool results through the result store with thread authorization', async () => {
    const read = vi.fn(async () => ({
      content: 'page-content',
      nextOffset: 12 as number | null,
      totalBytes: 40,
    }));
    const router = await RuntimeToolRouter.create({
      approvalPolicy: 'on-request',
      context: runtimeToolContext(),
      orchestrator: null,
      toolHost: directToolHost(),
      toolResultStore: { read } as unknown as ToolResultStore,
    });

    const output = await router.runReadToolResult({ result_id: 'tool_result_1', offset: 0 }, 'thread_1');
    expect(output).toContain('result_id: tool_result_1');
    expect(output).toContain('next_offset: 12');
    expect(output).toContain('page-content');
    expect(read).toHaveBeenCalledWith('thread_1', 'tool_result_1', 0, READ_TOOL_RESULT_PAGE_BYTES);
  });

  it('reports missing or unauthorized results and unavailable storage', async () => {
    const router = await RuntimeToolRouter.create({
      approvalPolicy: 'on-request',
      context: runtimeToolContext(),
      orchestrator: null,
      toolHost: directToolHost(),
    });
    await expect(router.runReadToolResult({ result_id: 'tool_result_1' }, 'thread_1'))
      .rejects.toThrow('storage is unavailable');

    const routerWithStore = await RuntimeToolRouter.create({
      approvalPolicy: 'on-request',
      context: runtimeToolContext(),
      orchestrator: null,
      toolHost: directToolHost(),
      toolResultStore: { read: async () => null } as unknown as ToolResultStore,
    });
    await expect(routerWithStore.runReadToolResult({ result_id: 'tool_result_1' }, 'thread_1'))
      .rejects.toThrow('not found or is not authorized');
    await expect(routerWithStore.runReadToolResult({ result_id: 'tool_result_1', offset: -1 }, 'thread_1'))
      .rejects.toThrow('non-negative byte offset');
  });

  it('applies output token limits from profiles and generic name fallbacks', async () => {
    const router = await RuntimeToolRouter.create({
      approvalPolicy: 'on-request',
      context: runtimeToolContext(),
      orchestrator: null,
      toolHost: catalogToolHost(),
    });

    await expect(router.modelOutputTokenLimitFor('read_file')).resolves.toBe(10_000);
    await expect(router.modelOutputTokenLimitFor('run_shell_command')).resolves.toBe(8_000);
    await expect(router.modelOutputTokenLimitFor('browser_snapshot')).resolves.toBe(10_000);
    await expect(router.modelOutputTokenLimitFor(READ_TOOL_RESULT_TOOL_NAME)).resolves.toBe(8_000);
  });

  it('lets an explicit profile output limit override a built-in name fallback', async () => {
    const host = catalogToolHost();
    const baseProfile = host.toolRuntimeProfile;
    host.toolRuntimeProfile = async (name, context) => {
      const profile = await baseProfile?.(name, context);
      return {
        ...(profile ?? {}),
        ...(name === 'run_shell_command' ? { modelOutputTokenLimit: 1_234 } : {}),
      };
    };
    const router = await RuntimeToolRouter.create({
      approvalPolicy: 'on-request',
      context: runtimeToolContext(),
      orchestrator: null,
      toolHost: host,
    });

    await expect(router.modelOutputTokenLimitFor('run_shell_command')).resolves.toBe(1_234);
  });

  it('passes Plugin ownership from the tool profile into the execution lifecycle', async () => {
    const runToolCall = vi.fn(async () => ({ content: 'done', processed: true, status: 'success' as const }));
    const toolHost: ToolHost = {
      listTools: async () => [{ name: 'plugin_tool', description: 'Plugin tool', inputSchema: { type: 'object' } }],
      toolRuntimeProfile: () => ({
        plugin: { id: 'demo-plugin', name: 'Demo Plugin', icon: 'demo' },
      }),
      runTool: async () => ({ content: 'unused' }),
    };
    const router = await RuntimeToolRouter.create({
      approvalPolicy: 'on-request',
      context: runtimeToolContext(),
      orchestrator: { runToolCall } as unknown as ToolOrchestrator,
      toolHost,
    });

    await router.runToolCall({ id: 'call_1', name: 'plugin_tool', arguments: '{}' }, {});

    expect(runToolCall).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'plugin_tool' }),
      {},
      expect.objectContaining({ turnId: 'turn_1' }),
      'on-request',
      expect.objectContaining({
        plugin: { id: 'demo-plugin', name: 'Demo Plugin', icon: 'demo' },
      }),
    );
  });
});

function directToolHost(): ToolHost {
  const tools: RuntimeToolDefinition[] = [
    { name: 'direct_tool', description: 'Already available', inputSchema: { type: 'object' } },
    { name: 'news_lookup', description: '搜索实时新闻和网页内容', inputSchema: { type: 'object' } },
  ];
  return {
    listTools: async () => tools,
    runTool: async () => ({ content: 'unused' }),
  };
}

function hiddenToolHost(): ToolHost {
  return {
    listTools: async () => [
      { name: 'direct_tool', description: 'Visible', inputSchema: { type: 'object' } },
      { name: 'internal_tool', description: 'Internal only', inputSchema: { type: 'object' } },
    ],
    toolRuntimeProfile: (name) => name === 'internal_tool' ? { visibleToModel: false } : null,
    runTool: async () => ({ content: 'unused' }),
  };
}

function catalogToolHost(): ToolHost {
  const tools: RuntimeToolDefinition[] = [
    { name: 'read_file', description: 'Read a UTF-8 text file.', inputSchema: { type: 'object' } },
    { name: 'recall_memory', description: 'Recall durable local memories.', inputSchema: { type: 'object' } },
    { name: 'browser_snapshot', description: 'Read visible page text and interactive elements.', inputSchema: { type: 'object' } },
    { name: 'run_shell_command', description: 'Run a foreground shell command.', inputSchema: { type: 'object' } },
    { name: 'find_files', description: 'Find workspace files.', inputSchema: { type: 'object' } },
  ];
  return {
    listTools: async () => tools,
    runTool: async () => ({ content: 'unused' }),
  };
}

function runtimeToolContext(): RuntimeToolExecutionContext {
  return {
    environment: {
      id: 'temporary_workspace',
      cwd: '/workspace',
      workspaceRoot: '/workspace',
      workspaceRoots: ['/workspace'],
    },
    permissionProfile: 'workspace-write',
    sandboxWorkspaceWrite: {},
    signal: new AbortController().signal,
    threadId: 'thread_1',
    turnId: 'turn_1',
  };
}
