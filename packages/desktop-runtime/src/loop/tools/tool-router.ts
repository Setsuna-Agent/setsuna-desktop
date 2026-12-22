import { runtimeText, type RuntimeInterfaceLanguage } from '@setsuna-desktop/contracts';
import { RUN_CODE_TOOL_NAME, runCodeDefinition } from './programmatic-tool.js';
import {
  type ModelRequest,
  type RuntimeConfigState,
  type RuntimeMessage,
  type RuntimePluginSummary,
  type RuntimeModelRequestToolRuntime,
  type RuntimeToolCall,
  type RuntimeToolDefinition,
  type RuntimeToolDiscoveryFailure,
} from '@setsuna-desktop/contracts';
import type {
  RuntimeToolExecutionContext,
  ToolExecutionPreview,
  ToolHost,
  ToolRuntimeProfile,
} from '../../ports/tool-host.js';
import type { ToolResultStore } from '../../ports/tool-result-store.js';
import type { PluginBundleStore } from '../../ports/plugin-bundle-store.js';
import { assertSafeRuntimeId } from '../../security/runtime-id.js';
import { DeferredTools, isDeferred, SEARCH_TOOLS_TOOL_NAME, TurnDiscovery } from './deferred-tools.js';
import { withToolDiscoverySource } from './tool-discovery-source.js';
import { CliPluginAttribution, isCliCommandTool } from './cli-plugin-attribution.js';
import type {
  ToolOrchestrator,
  ToolOrchestratorRunOptions,
  ToolOrchestratorRunResult,
} from './tool-orchestrator.js';
import {
  TOOL_OUTPUT_BUDGET_DEFAULT_TOKENS,
  TOOL_OUTPUT_BUDGET_READ_TOOL_RESULT_TOKENS,
  TOOL_OUTPUT_BUDGET_SHELL_MCP_TOKENS,
} from './tool-output-budget.js';

// 默认只让确定性的本地只读工具进入并行批处理；其它 runtime 可通过 profile 显式覆盖。
export const LOCAL_PARALLEL_READ_ONLY_TOOL_NAMES = new Set([
  'list_directory',
  'find_files',
  'search_text',
  'read_file',
  'workspace_list_directory',
  'workspace_search_text',
  'workspace_read_file',
]);

export const READ_TOOL_RESULT_TOOL_NAME = 'read_tool_result';

/** read_tool_result 单次工具消息的总字节上限（≈8k tokens）。 */
export const READ_TOOL_RESULT_OUTPUT_BYTES = TOOL_OUTPUT_BUDGET_READ_TOOL_RESULT_TOKENS * 4;
/** 为 result_id、offset 和分页元数据预留空间，避免 executor 二次截断正文。 */
const READ_TOOL_RESULT_METADATA_RESERVE_BYTES = 512;
export const READ_TOOL_RESULT_PAGE_BYTES = READ_TOOL_RESULT_OUTPUT_BYTES
  - READ_TOOL_RESULT_METADATA_RESERVE_BYTES;

function readToolResultDefinition(language?: RuntimeInterfaceLanguage): RuntimeToolDefinition {
  const text = runtimeText(language);
  return {
    name: READ_TOOL_RESULT_TOOL_NAME,
    description: text('Read a stored tool result by result_id. Each page returns up to 8k tokens. Pass next_offset as offset to read the next page.', '按 result_id 分页读取已保存的工具原文。每页最多约 8k token，继续读取时将返回的 next_offset 作为 offset。'),
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        result_id: { type: 'string', description: text('The result_id returned by the tool.', '工具返回的 result_id。') },
        offset: { type: 'integer', minimum: 0, description: text('Byte offset to start reading from. Defaults to 0.', "读取的起始字节偏移。默认 0。") },
        limit: { type: 'integer', minimum: 1, maximum: 32000, description: text('Requested content bytes for this page. The runtime reserves space for pagination metadata.', "本页请求的内容字节数；运行时会为分页元数据预留空间。") },
      },
      required: ['result_id'],
    },
  };
}

/** 未在 profile 声明 modelOutputTokenLimit 时的名称回退预算。 */
const DEFAULT_BOUNDED_OUTPUT_TOOL_LIMITS = new Map<string, number>([
  ['run_shell_command', TOOL_OUTPUT_BUDGET_SHELL_MCP_TOKENS],
  ['exec_command', TOOL_OUTPUT_BUDGET_SHELL_MCP_TOKENS],
  ['write_shell_process', TOOL_OUTPUT_BUDGET_SHELL_MCP_TOKENS],
  ['write_stdin', TOOL_OUTPUT_BUDGET_SHELL_MCP_TOKENS],
  ['read_shell_process', TOOL_OUTPUT_BUDGET_SHELL_MCP_TOKENS],
  ['list_shell_processes', TOOL_OUTPUT_BUDGET_SHELL_MCP_TOKENS],
  ['terminate_shell_process', TOOL_OUTPUT_BUDGET_SHELL_MCP_TOKENS],
  ['list_mcp_resources', TOOL_OUTPUT_BUDGET_SHELL_MCP_TOKENS],
  ['list_mcp_resource_templates', TOOL_OUTPUT_BUDGET_SHELL_MCP_TOKENS],
  ['read_mcp_resource', TOOL_OUTPUT_BUDGET_SHELL_MCP_TOKENS],
]);

export type RuntimeToolRouterOptions = {
  toolHost: ToolHost;
  orchestrator: ToolOrchestrator | null;
  context: RuntimeToolExecutionContext;
  approvalPolicy: RuntimeConfigState['approvalPolicy'];
  allowTool?(tool: RuntimeToolDefinition): boolean;
  /** Plugin-owned tools may need installed MCP/extension provenance before scope filtering. */
  filterBySource?: boolean;
  /** Set when a host confined this turn to its own tools; runtime feature tools must not run either. */
  exclusiveScope?: boolean;
  includeCollaboration?: boolean;
  strictApprovalRequiresSerial?: boolean;
  toolResultStore?: ToolResultStore;
  programsEnabled?: boolean;
  /** Turn-owned state survives router rebuilds and context compaction, but not permission filtering. */
  discovery?: TurnDiscovery;
  /** Explicit mentions load owned schemas from the already permission-filtered catalog. */
  selectedPluginIds?: readonly string[];
  pluginStore?: Pick<PluginBundleStore, 'listPlugins'>;
};

/**
 * 维护经过权限与可见性过滤的 host catalog，并追加 runtime 自带工具。
 * Core tools remain visible; integrations and management schemas load on demand from this allowed catalog.
 */
export class RuntimeToolRouter {
  private readonly catalogTools: RuntimeToolDefinition[];
  private readonly catalogToolNames: ReadonlySet<string>;
  private readonly profiles: Map<string, ToolRuntimeProfile>;
  private failures: RuntimeToolDiscoveryFailure[] = [];
  private readonly deferredTools: DeferredTools;
  private readonly promptTools: RuntimeToolDefinition[];
  private readonly cliPlugins: CliPluginAttribution;
  /** Captured once per sampling step. Later searches cannot mutate an in-flight compaction. */
  readonly toolAdditions: ReadonlyMap<string, RuntimeToolDefinition>;

  private constructor(
    private readonly options: RuntimeToolRouterOptions,
    catalogTools: RuntimeToolDefinition[],
    profiles: Map<string, ToolRuntimeProfile>,
    plugins: RuntimePluginSummary[],
  ) {
    this.catalogTools = catalogTools;
    this.catalogToolNames = new Set(catalogTools.map((tool) => tool.name));
    this.profiles = profiles;
    this.deferredTools = new DeferredTools(catalogTools, options.discovery ?? new TurnDiscovery(),
      new Set(options.context.features?.plugins === false ? [] : options.selectedPluginIds));
    this.toolAdditions = new Map(options.programsEnabled
      ? this.deferredTools.visibleIntegrations().map(({ name, description, inputSchema }) =>
          [`deferred_tool_${name}`, { name, description, inputSchema }] as const)
      : []);
    this.promptTools = options.discovery?.promptTools(catalogTools) ?? catalogTools;
    this.cliPlugins = new CliPluginAttribution(plugins);
  }

  static async create(options: RuntimeToolRouterOptions): Promise<RuntimeToolRouter> {
    options = { ...options, context: { ...options.context, selectedPluginIds: options.selectedPluginIds } };
    const allTools = await options.toolHost.listTools(options.context);
    const profiles = new Map<string, ToolRuntimeProfile>();
    const catalogTools: RuntimeToolDefinition[] = [];

    for (const tool of allTools) {
      if (!options.filterBySource && options.allowTool && !options.allowTool(tool)) continue;
      const profile = await runtimeProfileForTool(options.toolHost, options.context, tool.name);
      profiles.set(tool.name, profile);
      if (toolIsHidden(profile)) continue;
      catalogTools.push(tool);
    }

    const plugins = options.context.features?.plugins === false || !catalogTools.some((tool) => tool.source || profiles.get(tool.name)?.plugin || isCliCommandTool(tool.name))
      ? [] : (await options.pluginStore?.listPlugins())?.plugins ?? [];
    const attributed = catalogTools.map((tool) => withToolDiscoverySource(tool, profiles.get(tool.name)?.plugin, plugins));
    return new RuntimeToolRouter(options,
      options.filterBySource && options.allowTool ? attributed.filter(options.allowTool) : attributed, profiles, plugins);
  }

  /** Feature scopes can opt in to collaboration while keeping Goal and dynamic tools withheld. */
  get withholdsCollaborationTools(): boolean {
    return this.withholdsRuntimeFeatureTools && !this.options.includeCollaboration;
  }

  get withholdsRuntimeFeatureTools(): boolean {
    return this.options.exclusiveScope === true;
  }

  /** 本次请求实际下发给模型的完整可见工具目录。 */
  get tools(): RuntimeToolDefinition[] {
    return this.advertisedTools();
  }

  /** 完整允许目录，用于工具安全规则与 permissions prompt 的稳定构建。 */
  get catalogToolDefinitions(): RuntimeToolDefinition[] {
    return this.catalogTools;
  }

  get programToolDefinitions(): RuntimeToolDefinition[] {
    return [...this.catalogTools.filter(tool => !this.shellReplacement(tool.name)), ...this.advertisedTools().filter(tool =>
      !this.catalogToolNames.has(tool.name) && tool.name !== RUN_CODE_TOOL_NAME)];
  }

  private advertisedTools(): RuntimeToolDefinition[] {
    return [
      ...this.catalogTools.filter((tool) => !isDeferred(tool) && !this.shellReplacement(tool.name))
        .map(({ source: _source, ...definition }) => definition),
      ...this.deferredTools.definition(this.promptTools, this.options.discovery?.sourceRows),
      readToolResultDefinition(this.options.context.interfaceLanguage),
      ...(this.options.programsEnabled ? [runCodeDefinition(this.options.context.interfaceLanguage, this.catalogToolNames.has('design_asset'), this.catalogToolNames.has('write_file'))] : []),
      // Hosts without a program runtime still need directly callable schemas.
      ...(this.options.programsEnabled ? [] : this.deferredTools.visibleIntegrations().map(({ source: _source, ...definition }) => definition)),
    ];
  }

  // Preserve legacy routes for existing clients. Read-only turns need the separate
  // poll tool because they cannot use write_stdin.
  private shellReplacement(name: string): string | undefined {
    if (name === 'run_shell_command' && this.catalogToolNames.has('exec_command')) return 'exec_command';
    if ((name === 'read_shell_process' || name === 'write_shell_process') && this.catalogToolNames.has('write_stdin')) return 'write_stdin';
  }

  /**
   * 是否属于当前 turn 可路由的工具目录。advertised 只控制发送给模型的
   * Schema，不是执行权限；真正的权限与审批仍由 catalog 过滤和 orchestrator 负责。
   */
  canRouteTool(name: string): boolean {
    return this.catalogToolNames.has(name) || name === READ_TOOL_RESULT_TOOL_NAME || name === SEARCH_TOOLS_TOOL_NAME || name === RUN_CODE_TOOL_NAME;
  }

  /** host catalog 与 runtime 自带工具始终阻止同名动态工具接管。 */
  reservesDynamicToolName(name: string): boolean {
    return this.catalogToolNames.has(name) || name === READ_TOOL_RESULT_TOOL_NAME || name === SEARCH_TOOLS_TOOL_NAME;
  }

  async toolRuntimeMetadata(): Promise<RuntimeModelRequestToolRuntime[]> {
    return Promise.all(this.advertisedTools().map(async (tool) => {
      const profile = await this.profileFor(tool.name);
      return {
        name: tool.name,
        source: 'host' as const,
        supportsParallel: profile.supportsParallel === true,
        waitsForRuntimeCancellation: profile.waitsForRuntimeCancellation !== false,
      };
    }));
  }

  async systemPrompt(): Promise<string | null> {
    const hostPrompt = await this.options.toolHost.systemPrompt?.(this.options.context, { tools: this.promptTools });
    return [hostPrompt, this.deferredTools.systemPrompt(this.options.context.interfaceLanguage)].filter(Boolean).join('\n\n') || null;
  }

  async externalContext() {
    // The generic resource entry keeps MCP discovery diagnostics reachable without requesting server instructions.
    const tools = [...this.advertisedTools(), ...this.toolAdditions.values()];
    const resources = this.catalogTools.find(tool => tool.name === 'list_mcp_resources');
    if (resources && !tools.some(tool => tool.name === resources.name)) tools.push(resources);
    const contexts = await this.options.toolHost.externalContext?.(this.options.context, { tools }) ?? [];
    // Transient discovery failures belong in targeted results, outside the cached system prefix.
    if (!tools.some(tool => tool.name === SEARCH_TOOLS_TOOL_NAME)) return contexts;
    this.failures = contexts.flatMap(item => item.discoveryFailure ?? []);
    return contexts.filter(item => !item.discoveryFailure);
  }

  async toolChoice(messages: RuntimeMessage[]): Promise<ModelRequest['toolChoice']> {
    if (!this.advertisedTools().length) return undefined;
    let forcedChoice: ModelRequest['toolChoice'] | null = null;
    try {
      forcedChoice = (await this.options.toolHost.toolChoice?.(this.options.context, { tools: this.advertisedTools(), messages })) ?? null;
    } catch {
      forcedChoice = null;
    }
    return forcedChoice ?? 'auto';
  }

  async previewPartialToolCall(name: string, rawArguments: string): Promise<ToolExecutionPreview | null> {
    if (!this.canRouteTool(name)) return null;
    const preview = this.options.toolHost.previewPartialToolCall;
    if (!preview) return null;
    return preview.call(this.options.toolHost, name, rawArguments, this.options.context).catch(() => null);
  }

  async canRunInParallel(toolCall: RuntimeToolCall, parsedArguments: unknown): Promise<boolean> {
    if (!this.canRouteTool(toolCall.name)) return false;
    if (!isPlainRecord(parsedArguments)) return false;
    if (this.options.strictApprovalRequiresSerial) return false;
    if (!this.options.orchestrator) return false;
    const profile = await this.profileFor(toolCall.name);
    if (profile.supportsParallel !== true) return false;
    return this.options.orchestrator.canRunWithoutApproval(
      toolCall,
      parsedArguments,
      this.options.context,
      this.options.approvalPolicy,
    );
  }

  async runToolCall(
    toolCall: RuntimeToolCall,
    parsedArguments: unknown,
    options: ToolOrchestratorRunOptions = {},
    invocation: Pick<RuntimeToolExecutionContext, 'signal' | 'samplingStepId' | 'advertisedToolNames' | 'programBytes' | 'assertCurrentInput' | 'steerSignal'> = this.options.context,
  ): Promise<ToolOrchestratorRunResult> {
    if (!this.catalogToolNames.has(toolCall.name)) {
      throw new Error(`Tool ${toolCall.name} is not registered in the allowed tool catalog.`);
    }
    if (!this.options.orchestrator) throw new Error('Tool runtime is unavailable.');
    const profile = await this.profileFor(toolCall.name);
    return this.options.orchestrator.runToolCall(
      toolCall,
      parsedArguments,
      { ...this.options.context, signal: invocation.signal, samplingStepId: invocation.samplingStepId,
        advertisedToolNames: invocation.advertisedToolNames, programBytes: invocation.programBytes,
        assertCurrentInput: invocation.assertCurrentInput, steerSignal: invocation.steerSignal },
      this.options.approvalPolicy,
      {
        ...options,
        ...(profile.plugin ? { plugin: profile.plugin } : {}),
        ...(!profile.plugin && isCliCommandTool(toolCall.name)
          ? { resolvePlugin: (call: RuntimeToolCall, args: unknown) => this.cliPlugins.resolve(call.name, args) }
          : {}),
        waitsForRuntimeCancellation: profile.waitsForRuntimeCancellation !== false,
      },
    );
  }

  /** Use the same failure channel for native and programmatic reads without disclosing ownership. */
  async runReadToolResult(input: unknown, threadId: string): Promise<string> {
    if (!this.options.toolResultStore) {
      throw new Error('Tool result storage is unavailable in this runtime.');
    }
    const args = normalizeReadToolResultArgs(input);
    if (!args) {
      throw new Error('Invalid read_tool_result arguments: provide a result_id, non-negative byte offset and positive byte limit.');
    }
    const page = await this.options.toolResultStore.read(threadId, args.resultId, args.offset, args.limit);
    if (!page) {
      throw new Error(`Tool result ${args.resultId} is not found or is not authorized for this thread.`);
    }
    return [
      `result_id: ${args.resultId}`,
      `offset: ${args.offset}`,
      `next_offset: ${page.nextOffset ?? 'end'}`,
      `total_bytes: ${page.totalBytes}`,
      '',
      page.content,
    ].join('\n');
  }

  searchTools(input: unknown, advertisedNames?: readonly string[]): string {
    const query = isPlainRecord(input) && typeof input.query === 'string' ? input.query.trim() : '';
    const current = this.shellReplacement(query) ?? query;
    const names = [...(advertisedNames ?? this.advertisedTools().map(tool => tool.name))];
    for (const tool of this.toolAdditions.values()) names.push(tool.name);
    const normalized = current !== query && isPlainRecord(input) ? { ...input, query: current } : input;
    return this.deferredTools.search(normalized, names, this.failures);
  }

  /** 该工具结果进入模型上下文的上限 token 数。 */
  async modelOutputTokenLimitFor(name: string): Promise<number> {
    if (name === READ_TOOL_RESULT_TOOL_NAME) return TOOL_OUTPUT_BUDGET_READ_TOOL_RESULT_TOKENS;
    const profile = await this.profileFor(name);
    const profileLimit = profile.modelOutputTokenLimit;
    if (typeof profileLimit === 'number' && Number.isFinite(profileLimit) && profileLimit > 0) {
      return Math.floor(profileLimit);
    }
    const nameLimit = DEFAULT_BOUNDED_OUTPUT_TOOL_LIMITS.get(name);
    if (nameLimit !== undefined) return nameLimit;
    if (name.startsWith('mcp__')) return TOOL_OUTPUT_BUDGET_SHELL_MCP_TOKENS;
    return TOOL_OUTPUT_BUDGET_DEFAULT_TOKENS;
  }

  private async profileFor(name: string): Promise<ToolRuntimeProfile> {
    const existing = this.profiles.get(name);
    if (existing) return existing;
    const profile = await runtimeProfileForTool(this.options.toolHost, this.options.context, name);
    this.profiles.set(name, profile);
    return profile;
  }
}

async function runtimeProfileForTool(
  toolHost: ToolHost,
  context: RuntimeToolExecutionContext,
  name: string,
): Promise<ToolRuntimeProfile> {
  const base: ToolRuntimeProfile = {
    supportsParallel: LOCAL_PARALLEL_READ_ONLY_TOOL_NAMES.has(name),
    waitsForRuntimeCancellation: true,
    visibleToModel: true,
  };
  let override: ToolRuntimeProfile | null = null;
  try {
    override = (await toolHost.toolRuntimeProfile?.(name, context)) ?? null;
  } catch {
    override = null;
  }
  return { ...base, ...(override ?? {}) };
}

function toolIsHidden(profile: ToolRuntimeProfile): boolean {
  return profile.visibleToModel === false;
}

function normalizeReadToolResultArgs(value: unknown): { resultId: string; offset: number; limit: number } | null {
  if (!isPlainRecord(value)) return null;
  const resultId = typeof value.result_id === 'string' && value.result_id.trim()
    ? value.result_id.trim()
    : typeof value.resultId === 'string' && value.resultId.trim()
      ? value.resultId.trim()
      : '';
  if (!resultId) return null;
  try {
    assertSafeRuntimeId(resultId, 'Tool result id');
  } catch {
    return null;
  }
  const offset = integerArg(value.offset ?? 0);
  if (offset === null) return null;
  const limit = integerArg(value.limit ?? READ_TOOL_RESULT_PAGE_BYTES);
  if (limit === null || limit < 1) return null;
  return {
    resultId,
    offset,
    limit: Math.min(limit, READ_TOOL_RESULT_PAGE_BYTES),
  };
}

function integerArg(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
