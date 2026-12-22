import type {
  RuntimeBackgroundShellProcess,
  RuntimeBackgroundShellProcessTermination,
  RuntimeSandboxWorkspaceWrite,
  RuntimeToolDefinition,
} from '@setsuna-desktop/contracts';
import { projectFileDiff } from '@setsuna-desktop/contracts';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { createWorkspaceToolFile } from '../workspace-tool-context.js';
import { artifactPreviewDefinition, previewArtifact } from '../../artifact-preview/artifact-preview.js';
import type { BackgroundShellProcessManager } from '../../../ports/background-shell-process-manager.js';
import type { PolicyAmendmentStore } from '../../../ports/policy-amendment-store.js';
import {
  ToolExecutionError,
  type ToolExecutionContext,
  type ToolExecutionPreview,
  type ToolExecutionResult,
  type ToolHost,
  type ToolRuntimeProfile,
  type ToolTurnCleanupOutcome,
} from '../../../ports/tool-host.js';
import type {
  ShellToolchain,
  WorkspaceDependenciesControl,
} from '@setsuna-desktop/feature-workspace-dependencies/contracts';
import type { WorkspaceProjectStore } from '../../../ports/workspace-project-store.js';
import type { WorkspaceSearchEngine } from '../../../ports/workspace-search-engine.js';
import type { ShellSandboxProvider } from '../../../ports/shell-sandbox-provider.js';
import { recordInput } from '../../../shared/unknown.js';
import { JavaScriptWorkspaceSearchEngine } from '../../search/javascript-workspace-search-engine.js';
import { WorkspaceRuntimeEnvironmentResolver } from '../../workspace/workspace-runtime-environment-resolver.js';
import { TOOL_OUTPUT_BUDGET_SHELL_MCP_TOKENS } from '../../../loop/tools/tool-output-budget.js';
import { pcLocalToolPrompt } from './pc-local-tool-prompt.js';
import { localToolDefinitions } from './pc-local-tool-definitions.js';
import { compatToolDefinitions } from './pc-local-tool-compat-definitions.js';
import { shellPermissionBlockReason } from './pc-local-tool-shell-policy.js';
import { shellResultMetadata } from './pc-local-tool-shell-output.js';
import { gitInspectDefinition, inspectGit } from './pc-local-tool-git-inspect.js';
import { realPathIfExists, resolveReadablePath } from './pc-local-tool-paths.js';
import { canonicalFilesystemRoots, pathWithinRoot } from '../../../security/workspace-path-policy.js';
import * as pcTools from './pc-local-tools.js';

type PcToolState = Omit<ReturnType<typeof pcTools.createLocalToolState>, 'sandboxWorkspaceWrite'> & {
  sandboxWorkspaceWrite: RuntimeSandboxWorkspaceWrite;
  shellEnvironment?: Record<string, string>;
  shellToolchain?: ShellToolchain;
};

type ProjectToolState = {
  toolState: PcToolState;
  baseShellPolicyRules: unknown[];
  turnFileStates: Map<string, Pick<PcToolState, 'reads'> & { lastUsedAt: number }>;
  lastUsedAt: number;
};

type PcLocalToolHostOptions = {
  globalPolicyPaths?: readonly string[];
  mcpConfigPath?: string;
  shellSandboxCapability?: () => ReturnType<typeof pcTools.shellSandboxCapability>;
  resolveShellEnvironment?: () => Promise<Record<string, string | null>>;
};

const EXCLUDED_PC_TOOLS = new Set(['configure_mcp_server']);
const SEARCH_FALLBACK_TOOLS = new Set(['find_files', 'search_text']);
const REQUEST_PERMISSIONS_TOOL_NAME = 'request_permissions';
/** 命令输出使用更严格的模型输出上限。 */
const BOUNDED_OUTPUT_PC_TOOL_NAMES = new Set([
  'git_inspect',
  'exec_command',
  'run_shell_command',
  'write_stdin',
  'write_shell_process',
  'read_shell_process',
  'list_shell_processes',
  'terminate_shell_process',
]);
const MAX_PROJECT_TOOL_STATES = 32;
const PROJECT_TOOL_STATE_TTL_MS = 30 * 60 * 1_000;
const MAX_TURN_FILE_STATES_PER_PROJECT = 64;
const TURN_FILE_STATE_TTL_MS = 30 * 60 * 1_000;
const FILE_MUTATION_TOOL_NAMES = new Set(['apply_patch', 'write_file', 'append_file', 'delete_file', 'edit', 'edit_file']);
const FILE_PATH_ARGUMENT_TOOLS = new Set(['read_file', 'write_file', 'append_file', 'delete_file', 'edit', 'edit_file']);
const TOOL_ALIASES: Record<string, { name: string; args: (input: Record<string, unknown>) => Record<string, unknown> }> = {
  // workspace_* 名称兼容上层调用习惯，真正执行仍落到 PC local tools 的原始工具名。
  workspace_list_directory: { name: 'list_directory', args: (input) => ({ path: input.path ?? '.' }) },
  workspace_read_file: { name: 'read_file', args: (input) => ({ ...input, file_path: input.file_path ?? input.path }) },
  workspace_search_text: { name: 'search_text', args: (input) => input },
  workspace_write_file: { name: 'write_file', args: (input) => ({ ...input, file_path: input.file_path ?? input.path }) },
  exec_command: {
    name: 'run_shell_command',
    args: (input) => ({
      ...input,
      command: input.command ?? input.cmd,
      directory: input.directory ?? input.cwd,
      timeout: input.timeout ?? input.timeout_ms,
      risk_level: input.risk_level ?? input.riskLevel ?? (input.sandbox_permissions === 'require_escalated' || input.sandbox_permissions === 'with_additional_permissions' ? 'high' : 'low'),
      risk_reason: input.risk_reason ?? input.riskReason ?? input.justification,
    }),
  },
  write_stdin: {
    name: 'write_shell_process',
    args: (input) => ({
      ...input,
      process_id: input.process_id ?? input.processId ?? input.session_id,
      input: input.input ?? input.chars ?? '',
      wait_ms: input.wait_ms ?? input.yield_time_ms,
    }),
  },
};

/**
 * 将 PC local tool 实现适配到桌面 runtime 的 ToolHost 协议。
 */
export class PcLocalToolHost implements ToolHost, BackgroundShellProcessManager {
  // 每个工作区根目录维护独立状态，避免 shell 进程和已读文件串到其他项目或临时目录。
  private readonly projectStates = new Map<string, ProjectToolState>();
  // shell process store 跨项目状态复用，但执行目录和权限仍由每个 toolState 控制。
  private readonly shellProcessStore = pcTools.createShellProcessStore();
  private readonly environmentResolver: WorkspaceRuntimeEnvironmentResolver;
  private workspaceDependencies?: WorkspaceDependenciesControl;
  private shellSandboxProvider?: ShellSandboxProvider;

  constructor(
    private readonly projects: WorkspaceProjectStore,
    private readonly policyAmendmentStore?: PolicyAmendmentStore,
    workspaceDependencies?: WorkspaceDependenciesControl,
    private readonly workspaceSearchEngine: WorkspaceSearchEngine = new JavaScriptWorkspaceSearchEngine(),
    private readonly options: PcLocalToolHostOptions = {},
  ) {
    this.environmentResolver = new WorkspaceRuntimeEnvironmentResolver(projects);
    this.workspaceDependencies = workspaceDependencies;
  }

  bindWorkspaceDependencies(control: WorkspaceDependenciesControl): () => void {
    const previous = this.workspaceDependencies;
    this.workspaceDependencies = control;
    return () => {
      if (this.workspaceDependencies === control) this.workspaceDependencies = previous;
    };
  }

  bindShellSandboxProvider(provider: ShellSandboxProvider): () => void {
    const previous = this.shellSandboxProvider;
    this.shellSandboxProvider = provider;
    return () => {
      if (this.shellSandboxProvider === provider) this.shellSandboxProvider = previous;
    };
  }

  /**
   * 暴露 PC local tools 中允许模型调用的工具定义。
   *
   * @param context 用于选择任务权限和宿主能力允许的工具入口。
   */
  async listTools(context: ToolExecutionContext): Promise<RuntimeToolDefinition[]> {
    const gitFallback = context.readOnly && !this.shellSandboxCapability().supported;
    const localTools = localToolDefinitions(context.interfaceLanguage)
      .map(toRuntimeToolDefinition)
      .filter((tool): tool is RuntimeToolDefinition => Boolean(tool && !EXCLUDED_PC_TOOLS.has(tool.name)
        // Shell owns model-driven search; direct search remains available when
        // a read-only task cannot be isolated by an OS sandbox.
        && (gitFallback || !SEARCH_FALLBACK_TOOLS.has(tool.name))
        && !(gitFallback && tool.name === 'run_shell_command')));
    const names = new Set(localTools.map((tool) => tool.name));
    return [
      ...localTools,
      artifactPreviewDefinition(context.interfaceLanguage),
      ...(gitFallback ? [gitInspectDefinition(context.interfaceLanguage)] : []),
      ...compatToolDefinitions(context.interfaceLanguage).filter((tool) => !names.has(tool.name) && toolEnabledForContext(tool.name, context)
        && !(gitFallback && tool.name === 'exec_command')),
    ];
  }

  async environmentForToolContext(context: ToolExecutionContext) {
    if (context.environment) return context.environment;
    return this.environmentResolver.resolve({
      projectId: context.projectId,
      threadId: context.threadId,
    });
  }

  /**
   * 返回 PC local tools 的系统提示规则。
   */
  async systemPrompt(context: ToolExecutionContext, request?: { tools: RuntimeToolDefinition[] }): Promise<string | null> {
    const workspaceDependencies = await this.workspaceDependencies?.getPromptContext();
    return pcLocalToolPrompt(request?.tools, { workspaceDependencies, readOnly: context.readOnly, interfaceLanguage: context.interfaceLanguage });
  }

  toolRuntimeProfile(name: string, context: ToolExecutionContext): ToolRuntimeProfile | null {
    const profile: ToolRuntimeProfile = {};
    if (BOUNDED_OUTPUT_PC_TOOL_NAMES.has(name)) {
      profile.modelOutputTokenLimit = TOOL_OUTPUT_BUDGET_SHELL_MCP_TOKENS;
    }
    if (!context.readOnly && this.normalizeToolName(name) === 'run_shell_command' && context.permissionProfile !== 'danger-full-access') {
      const capability = this.shellSandboxCapability();
      if (!capability.supported) profile.requiresSandboxBypassApproval = true;
    }
    return Object.keys(profile).length ? profile : null;
  }

  private shellSandboxCapability() {
    const bound = this.shellSandboxProvider?.capability();
    return this.options.shellSandboxCapability?.()
      ?? (bound && (bound.supported || process.platform === 'win32') ? bound : pcTools.shellSandboxCapability());
  }

  /**
   * 判断本地工具调用是否需要用户确认。
   *
   * @param name 模型请求的工具名。
   * @param input 工具调用参数。
   * @param context 当前工具执行上下文。
   */
  async approvalForTool(name: string, input: unknown, context: ToolExecutionContext) {
    if (context.readOnly) return null;
    const normalized = this.normalizeToolCall(name, input);
    if (EXCLUDED_PC_TOOLS.has(normalized.name)) return null;
    context = { ...context, environment: context.environment ?? await this.environmentForToolContext(context) };
    const projectState = await this.projectStateFor(context);
    const toolState = this.toolStateForContext(projectState, context);
    if (FILE_MUTATION_TOOL_NAMES.has(normalized.name)) return null;
    if (normalized.name === 'run_shell_command') {
      const risk = pcTools.shellCommandRisk(
        stringArg(normalized.args.command),
        stringArg(normalized.args.risk_level ?? normalized.args.riskLevel),
        stringArg(normalized.args.risk_reason ?? normalized.args.riskReason),
        toolState as never,
      );
      const sandboxBypassReason = shellPermissionBlockReason(normalized.args.command, toolState);
      if (!risk?.needsConfirmation && !sandboxBypassReason) return null;
      return {
        reason: risk.reason || `High-risk shell command: ${shortSingleLine(normalized.args.command)}`,
        ...(sandboxBypassReason ? { sandboxBypassReason } : {}),
        argumentsPreview: previewArguments(normalized.args),
        rejectWhenApprovalDisabled: risk.rejectWhenApprovalDisabled,
      };
    }
    if (normalized.name === 'write_shell_process') {
      const reason = pcTools.shellStdinApprovalReason(normalized.args, toolState as never);
      if (reason) {
        return {
          reason,
          argumentsPreview: previewArguments(normalized.args),
        };
      }
    }
    if (pcTools.toolNeedsConfirmation(normalized.name)) {
      const preview = await this.previewToolCall(normalized.name, normalized.args, context);
      return {
        reason: `本地操作需要确认：${normalized.name}`,
        argumentsPreview: preview?.argumentsPreview ?? previewArguments(normalized.args),
      };
    }
    return null;
  }

  /**
   * 生成本地工具调用的参数和结果预览。
   *
   * @param name 模型请求的工具名。
   * @param input 工具调用参数。
   * @param context 当前工具执行上下文。
   */
  async previewToolCall(name: string, input: unknown, context: ToolExecutionContext): Promise<ToolExecutionPreview | null> {
    const normalized = this.normalizeToolCall(name, input);
    if (EXCLUDED_PC_TOOLS.has(normalized.name)) return null;
    context = { ...context, environment: context.environment ?? await this.environmentForToolContext(context) };
    const projectState = await this.projectStateFor(context);
    const toolState = this.toolStateForContext(projectState, context);
    assertLocalFileMutationPolicy(normalized.name, normalized.args, toolState);
    if (context.programBytes) {
      const integrityToken = binaryFileToken(normalized.name, normalized.args, context.programBytes());
      return { argumentsPreview: previewArguments(normalized.args), integrityToken };
    }
    const preview = FILE_MUTATION_TOOL_NAMES.has(normalized.name)
      ? await pcTools.previewFileMutation(normalized.name, normalized.args, toolState)
      : null;
    return {
      argumentsPreview: previewArguments(normalized.args),
      ...(preview?.diff ? { resultPreview: previewPayload(preview) } : {}),
      ...(preview ? { integrityToken: preview.integrityToken, fileBase: preview.fileBase, fileAccessBase: preview.fileAccessBase } : {}),
    };
  }

  /**
   * 根据未完整输出的参数生成渐进式文件变更预览。
   *
   * @param name 模型请求的工具名。
   * @param rawArguments 模型流式输出的原始 arguments 字符串。
   * @param context 当前工具执行上下文。
   */
  async previewPartialToolCall(name: string, rawArguments: string, context: ToolExecutionContext): Promise<ToolExecutionPreview | null> {
    const normalizedName = this.normalizeToolName(name);
    if (EXCLUDED_PC_TOOLS.has(normalizedName)) return null;
    context = { ...context, environment: context.environment ?? await this.environmentForToolContext(context) };
    const projectState = await this.projectStateFor(context);
    const toolState = this.toolStateForContext(projectState, context);
    const partialArgs = normalizePartialToolArgs(normalizedName, parsePartialArguments(normalizedName, rawArguments));
    if (!partialArgs) return null;
    assertLocalFileMutationPolicy(normalizedName, partialArgs, toolState);
    const preview = partialArgs.preview ?? await pcTools.previewFileMutation(normalizedName, partialArgs, toolState, true);
    return {
      argumentsPreview: previewArguments(partialArgs),
      ...(preview ? { resultPreview: previewPayload(preview) } : {}),
    };
  }

  /**
   * 执行本地工具并把 PC 工具结果适配成 ToolHost 返回值。
   *
   * @param name 模型请求的工具名。
   * @param input 工具调用参数。
   * @param context 当前工具执行上下文。
   */
  async runTool(name: string, input: unknown, context: ToolExecutionContext): Promise<ToolExecutionResult> {
    const normalized = this.normalizeToolCall(name, input);
    if (EXCLUDED_PC_TOOLS.has(normalized.name)) throw new Error(`Unknown tool: ${name}`);
    context = { ...context, environment: context.environment ?? await this.environmentForToolContext(context) };
    const projectState = await this.projectStateFor(context);
    const toolState = this.toolStateForContext(projectState, context);
    if (normalized.name === 'artifact_preview') {
      return previewArtifact(normalized.args, toolState, context.modelCapabilities?.supportsImages === true, context.signal);
    }
    if (normalized.name === 'git_inspect') {
      if (!context.readOnly || this.shellSandboxCapability().supported) throw new Error(`Unknown tool: ${name}`);
      const target = resolveReadablePath(normalized.args.path ?? '.', toolState);
      const roots = canonicalFilesystemRoots(context.environment?.workspaceRoots ?? [toolState.root], toolState.root);
      const root = roots.sort((left, right) => right.length - left.length).find((candidate) => pathWithinRoot(target, candidate)) ?? toolState.root;
      return inspectGit({ ...normalized.args, path: target }, root, context.signal);
    }
    if (!context.readOnly && normalized.name === 'run_shell_command' && context.sandbox?.mode === 'bypass') {
      // The orchestrator grants this exact shell attempt; never alter the shared project or turn profile.
      toolState.permissionProfile = 'danger-full-access';
    }
    assertLocalFileMutationPolicy(normalized.name, normalized.args, toolState);
    if (context.programBytes) {
      const bytes = context.programBytes();
      if (context.expectedPreviewIntegrityToken !== binaryFileToken(normalized.name, normalized.args, bytes)) {
        throw new Error('Binary file changed after preview.');
      }
      const file = await createWorkspaceToolFile(this.projects, context, normalized.args.file_path, bytes);
      return { content: JSON.stringify({ path: file.path, size: bytes.byteLength }) };
    }
    if (normalized.name === 'write_file' && normalized.args.byte_length !== undefined) throw new Error('Missing binary file payload.');
    const shellToolchain = normalized.name === 'run_shell_command' && this.workspaceDependencies
      ? await this.workspaceDependencies.prepareShellToolchain({
          command: stringArg(normalized.args.command),
          environment: context.environment ?? {
            id: toolState.environmentId || context.projectId || context.threadId,
            cwd: toolState.root,
            workspaceRoot: toolState.root,
            workspaceRoots: [toolState.root],
            shell: process.platform === 'win32' ? process.env.ComSpec || 'cmd.exe' : '/bin/sh',
          },
        })
      : null;
    if (shellToolchain) {
      toolState.shellEnvironment = shellToolchain.environment;
      toolState.shellToolchain = shellToolchain;
      toolState.sandboxWorkspaceWrite = {
        ...toolState.sandboxWorkspaceWrite,
        readableRoots: [
          ...new Set([
            ...(toolState.sandboxWorkspaceWrite?.readableRoots ?? []),
            ...shellToolchain.readableRoots,
          ]),
        ],
        writableRoots: [
          ...new Set([
            ...(toolState.sandboxWorkspaceWrite?.writableRoots ?? []),
            ...shellToolchain.writableCacheRoots,
          ]),
        ],
      };
    }
    if (context.sandbox?.networkAccess === 'enabled') {
      toolState.sandboxWorkspaceWrite = {
        ...toolState.sandboxWorkspaceWrite,
        networkAccess: true,
      };
    }
    if (normalized.name === 'run_shell_command' && this.options.resolveShellEnvironment) {
      const sandboxNetworkAccess = toolState.osSandbox
        && toolState.permissionProfile !== 'danger-full-access'
        && toolState.sandboxWorkspaceWrite.networkAccess === true;
      const sandboxCapability = this.shellSandboxProvider?.capability();
      const usesNativeSandboxNetwork = sandboxNetworkAccess
        && sandboxCapability?.supported === true
        && sandboxCapability.provider === 'windows-native';
      const environmentPatch = usesNativeSandboxNetwork && this.shellSandboxProvider
        ? await this.shellSandboxProvider.networkEnvironment()
        : await this.options.resolveShellEnvironment();
      toolState.shellEnvironment = applyShellEnvironmentPatch(
        toolState.shellEnvironment,
        environmentPatch,
      );
    }
    if (context.readOnly) {
      // Task-level read-only access is stricter than user permissions. Inherited
      // grants and toolchain cache roots must not turn a review shell writable.
      toolState.permissionProfile = 'read-only';
      toolState.osSandbox = true;
      toolState.sandboxWorkspaceWrite = { ...toolState.sandboxWorkspaceWrite, writableRoots: [], networkAccess: false };
    }
    toolState.expectedMutationIntegrityToken = context.expectedPreviewIntegrityToken;
    toolState.automaticFileBase = context.automaticFileBase;
    toolState.fileAccessBase = context.fileAccessBase;
    const result = await pcTools.executeLocalTool(normalized.name, normalized.args, toolState, {
      interfaceLanguage: context.interfaceLanguage,
      advertisedToolNames: context.advertisedToolNames,
      signal: context.signal,
      threadId: context.threadId,
      turnId: context.turnId,
      toolCallId: context.toolCallId,
      onProgress: context.onToolOutputDelta
        ? (progress: Record<string, unknown>) => {
            const processId = stringArg(progress.process_id);
            const stdoutDelta = stringArg(progress.stdout_delta);
            const stderrDelta = stringArg(progress.stderr_delta);
            if (stdoutDelta) context.onToolOutputDelta?.({ delta: stdoutDelta, stream: 'stdout', processId });
            if (stderrDelta) context.onToolOutputDelta?.({ delta: stderrDelta, stream: 'stderr', processId });
          }
        : undefined,
    }) as Record<string, unknown>;
    const { programData, ...metadata } = result;
    const data = BOUNDED_OUTPUT_PC_TOOL_NAMES.has(normalized.name) ? shellResultMetadata(metadata) : metadata;
    if (!result?.ok) {
      if (stringArg(result.failure_kind) === 'cancelled') {
        const reason = context.signal?.reason;
        if (reason instanceof Error && reason.name === 'AbortError') throw reason;
        const cancellation = new Error(reason instanceof Error ? reason.message
          : typeof reason === 'string' ? reason : 'Tool execution cancelled.');
        cancellation.name = 'AbortError';
        throw cancellation;
      }
      // 面向界面的显示字符串有意保持简短。模型需要格式化后的命令输出，
      // 才能根据真实标准错误作出响应，而不是仅凭退出码猜测。
      throw new ToolExecutionError(stringArg(result?.content || result?.display || `Local tool failed: ${normalized.name}`), {
        data,
        programData,
        failureKind: stringArg(result.failure_kind),
        failureStage: stringArg(result.failure_stage),
      });
    }

    return {
      content: stringArg(result.content || result.display),
      preview: result.diff ? previewPayload(result) : undefined,
      programData,
      data,
    };
  }

  /**
   * 清理当前 turn 产生的临时本地资源。
   *
   * 持久 shell 进程由模型显式 `persist` 后跨 turn 恢复；未持久化的进程只属于当前
   * turn，完成、失败或取消时都不应继续在后台运行。
   */
  async cleanupTurn(context: ToolExecutionContext, _outcome: ToolTurnCleanupOutcome): Promise<void> {
    if (!context.turnId) return;
    const states = await this.projectStatesForCleanup(context);
    await Promise.all(states.map(async (projectState) => {
      try {
        await pcTools.cleanupLocalToolTurn(projectState.toolState, {
          threadId: context.threadId,
          turnId: context.turnId,
          toolCallId: context.toolCallId,
        });
      } finally {
        projectState.turnFileStates.delete(`${context.threadId}\0${context.turnId}`);
      }
    }));
  }

  hasRunningShellInDirectory(directory: string): boolean {
    // Shells from other conversations can also use this checkout as their working directory.
    return [...this.shellProcessStore.sessions.values()].some(({ closed, cwd }) =>
      !closed && pathWithinRoot(realPathIfExists(cwd), directory));
  }

  async listBackgroundShellProcesses(threadId: string): Promise<RuntimeBackgroundShellProcess[]> {
    return pcTools.listBackgroundShellProcesses(this.shellProcessStore, threadId)
      .map(runtimeBackgroundShellProcess);
  }

  async listAllBackgroundShellProcesses(): Promise<RuntimeBackgroundShellProcess[]> {
    return pcTools.listAllBackgroundShellProcesses(this.shellProcessStore)
      .map(runtimeBackgroundShellProcess);
  }

  async terminateBackgroundShellProcess(
    threadId: string,
    processId: string,
  ): Promise<RuntimeBackgroundShellProcessTermination> {
    return {
      terminated: await pcTools.terminateBackgroundShellProcess(this.shellProcessStore, threadId, processId),
    };
  }

  async shutdown(): Promise<void> {
    await Promise.allSettled([...this.projectStates.values()].map((state) => pcTools.closeLocalToolState(state.toolState)));
    this.projectStates.clear();
    await pcTools.closeShellProcessStore(this.shellProcessStore);
  }

  /**
   * 获取或创建项目根目录对应的 PC local tool 状态。
   *
   * @param context 当前工具执行上下文，包含项目 ID 和权限配置。
   */
  private async projectStateFor(context: ToolExecutionContext): Promise<ProjectToolState> {
    const environment = context.environment ?? await this.environmentForToolContext(context);
    const root = path.resolve(environment.workspaceRoot);
    const existing = this.projectStates.get(root);
    if (existing) {
      existing.lastUsedAt = Date.now();
      await this.refreshPolicyAmendments(existing);
      await this.evictProjectStates(root);
      return existing;
    }
    const toolState = pcTools.createLocalToolState(root, {
      environmentId: environment.id,
      mcpConfigPath: this.options.mcpConfigPath,
      shellProcessStore: this.shellProcessStore,
      userPolicyConfigPaths: this.options.globalPolicyPaths ?? [],
      workspaceSearchEngine: this.workspaceSearchEngine,
    }) as PcToolState;
    const created = {
      toolState,
      baseShellPolicyRules: [...(Array.isArray(toolState.shellPolicyRules) ? toolState.shellPolicyRules : [])],
      turnFileStates: new Map(),
      lastUsedAt: Date.now(),
    };
    this.projectStates.set(root, created);
    await this.refreshPolicyAmendments(created);
    await this.evictProjectStates(root);
    return created;
  }

  /**
   * 权限与沙箱字段以请求为作用域。映射和进程存储仍然共享，但异步工具调用运行期间，
   * 并发线程无法再相互覆盖实际生效的权限。
   */
  private toolStateForContext(projectState: ProjectToolState, context: ToolExecutionContext): PcToolState {
    const turnKey = `${context.threadId}\0${context.turnId || 'no-turn'}`;
    let turnFileState = projectState.turnFileStates.get(turnKey);
    if (!turnFileState) {
      turnFileState = { reads: new Map(), lastUsedAt: Date.now() };
      projectState.turnFileStates.set(turnKey, turnFileState);
    }
    turnFileState.lastUsedAt = Date.now();
    this.evictTurnFileStates(projectState, turnKey);
    projectState.lastUsedAt = Date.now();
    return {
      ...projectState.toolState,
      reads: turnFileState.reads,
      signal: context.signal,
      threadId: context.threadId,
      samplingStepId: context.samplingStepId,
      environmentId: context.environment?.id ?? projectState.toolState.environmentId,
      permissionProfile: context.readOnly ? 'read-only' : context.permissionProfile ?? 'workspace-write',
      sandboxWorkspaceWrite: {
        ...cloneSandboxWorkspaceWrite(context.sandboxWorkspaceWrite),
        readableRoots: [...new Set([...(context.environment?.workspaceRoots ?? []), ...(context.sandboxWorkspaceWrite?.readableRoots ?? [])])],
        writableRoots: context.readOnly ? [] : [...new Set([
          ...(context.permissionProfile === 'read-only' ? [] : context.environment?.workspaceRoots ?? []),
          ...(context.sandboxWorkspaceWrite?.writableRoots ?? []),
        ])],
      },
      directToolReadableRoots: [...(context.directToolReadableRoots ?? [])],
      osSandbox: context.readOnly || context.sandbox?.mode !== 'bypass',
      shellPolicyRules: [...(projectState.toolState.shellPolicyRules ?? [])],
      networkPolicyAmendments: [...(projectState.toolState.networkPolicyAmendments ?? [])],
      shellSandboxProvider: this.shellSandboxProvider,
    };
  }

  private async projectStatesForCleanup(context: ToolExecutionContext): Promise<ProjectToolState[]> {
    const environment = context.environment ?? await this.environmentForToolContext(context).catch(() => null);
    if (!environment) return [];
    const existing = this.projectStates.get(path.resolve(environment.workspaceRoot));
    return existing ? [existing] : [];
  }

  private async evictProjectStates(activeRoot: string): Promise<void> {
    const now = Date.now();
    const candidates = [...this.projectStates.entries()]
      .filter(([root]) => root !== activeRoot)
      .sort((left, right) => left[1].lastUsedAt - right[1].lastUsedAt);
    for (const [root, state] of candidates) {
      const expired = now - state.lastUsedAt >= PROJECT_TOOL_STATE_TTL_MS;
      if (!expired && this.projectStates.size <= MAX_PROJECT_TOOL_STATES) break;
      await pcTools.closeLocalToolState(state.toolState);
      this.projectStates.delete(root);
    }
  }

  private evictTurnFileStates(projectState: ProjectToolState, activeTurnKey: string): void {
    const now = Date.now();
    const candidates = [...projectState.turnFileStates.entries()]
      .filter(([turnKey]) => turnKey !== activeTurnKey)
      .sort((left, right) => left[1].lastUsedAt - right[1].lastUsedAt);
    for (const [turnKey, state] of candidates) {
      const expired = now - state.lastUsedAt >= TURN_FILE_STATE_TTL_MS;
      if (!expired && projectState.turnFileStates.size <= MAX_TURN_FILE_STATES_PER_PROJECT) break;
      projectState.turnFileStates.delete(turnKey);
    }
  }

  private async refreshPolicyAmendments(projectState: ProjectToolState): Promise<void> {
    const amendments = await this.policyAmendmentStore?.listPolicyAmendments().catch(() => null);
    if (!amendments) return;
    const toolState = projectState.toolState as unknown as {
      shellPolicyRules: unknown[];
      networkPolicyAmendments: unknown[];
    };
    toolState.shellPolicyRules = [
      ...projectState.baseShellPolicyRules,
      ...amendments.execPolicyAmendments.map((amendment) => ({
        action: 'allow',
        command: '',
        pattern: '',
        prefixWords: amendment,
        label: amendment.join(' '),
        sourcePath: 'runtime-policy-amendments',
        reason: `命令匹配持久 exec policy amendment：${amendment.join(' ')}`,
      })),
    ];
    toolState.networkPolicyAmendments = amendments.networkPolicyAmendments;
  }

  /**
   * 归一化工具别名和参数名。
   *
   * @param name 模型请求的工具名。
   * @param input 原始工具参数。
   */
  private normalizeToolCall(name: string, input: unknown): { name: string; args: Record<string, unknown> } {
    const args = recordInput(input);
    if (name === 'write_stdin' && !stringArg(args.input ?? args.chars)) {
      return {
        name: 'read_shell_process',
        args: {
          ...args,
          process_id: args.process_id ?? args.processId ?? args.session_id,
          wait_ms: args.wait_ms ?? args.yield_time_ms,
        },
      };
    }
    const alias = TOOL_ALIASES[name];
    if (!alias) return { name, args: normalizeDirectToolArgs(name, args) };
    const normalized = alias.args(args);
    return { name: alias.name, args: normalizeDirectToolArgs(alias.name, normalized) };
  }

  /**
   * 归一化工具名但不处理参数，用于 partial preview。
   *
   * @param name 模型请求的工具名。
   */
  private normalizeToolName(name: string): string {
    return TOOL_ALIASES[name]?.name ?? name;
  }

}

export function applyShellEnvironmentPatch(
  current: Record<string, string> | undefined,
  patch: Record<string, string | null>,
  platform: NodeJS.Platform | string = process.platform,
): Record<string, string> {
  const next = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (platform === 'win32') {
      for (const existingKey of Object.keys(next)) {
        if (existingKey.toLowerCase() === key.toLowerCase()) delete next[existingKey];
      }
    }
    // The shell process layer merges these overrides on top of process.env.
    // An empty override is therefore required to mask an inherited proxy;
    // deleting the key here would allow the parent value to reappear later.
    if (value === null) next[key] = '';
    else next[key] = value;
  }
  return next;
}

function toRuntimeToolDefinition(tool: unknown): RuntimeToolDefinition | null {
  const fn = recordInput(recordInput(tool).function);
  const name = typeof fn.name === 'string' ? fn.name : '';
  if (!name) return null;
  return {
    name,
    description: typeof fn.description === 'string' ? fn.description : '',
    inputSchema: recordInput(fn.parameters),
  };
}

function binaryFileToken(name: string, args: Record<string, unknown>, bytes: Uint8Array): string {
  if (name !== 'write_file' || typeof args.file_path !== 'string' || args.byte_length !== bytes.byteLength || args.content !== undefined) {
    throw new Error('Invalid binary file destination.');
  }
  return createHash('sha256').update(args.file_path).update('\0').update(bytes).digest('hex');
}

function assertLocalFileMutationPolicy(name: string, args: Record<string, unknown>, state: PcToolState): void {
  const blocked = pcTools.localFileMutationPolicyError(name, args, state) as Record<string, unknown> | null;
  if (!blocked) return;
  throw new ToolExecutionError(stringArg(blocked.content || blocked.display || `Local tool blocked: ${name}`), {
    data: blocked,
    failureKind: stringArg(blocked.failure_kind),
    failureStage: stringArg(blocked.failure_stage),
  });
}

function normalizeDirectToolArgs(name: string, args: Record<string, unknown>): Record<string, unknown> {
  if (!FILE_PATH_ARGUMENT_TOOLS.has(name) || args.file_path !== undefined || args.path === undefined) return args;
  return {
    ...args,
    file_path: args.path,
  };
}

function normalizePartialToolArgs(name: string, args: Record<string, unknown> | null): Record<string, unknown> | null {
  return args ? normalizeDirectToolArgs(name, args) : null;
}

function parsePartialArguments(name: string, rawArguments: string): Record<string, unknown> | null {
  const parsed =
    name === 'write_file' ? pcTools.parsePartialWriteFileArguments(rawArguments)
      : name === 'apply_patch' ? pcTools.parsePartialApplyPatchArguments(rawArguments)
        : name === 'append_file' ? pcTools.parsePartialAppendFileArguments(rawArguments)
          : name === 'delete_file' ? pcTools.parsePartialDeleteFileArguments(rawArguments)
            : (name === 'edit' || name === 'edit_file') ? pcTools.parsePartialEditFileArguments(rawArguments)
              : null;
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
}

function previewPayload(value: unknown): string {
  const record = recordInput(value);
  const diff = record.diff ?? (isDiffLike(record) ? record : null);
  return JSON.stringify(diff ? { diff: projectFileDiff(diff) } : record);
}

function isDiffLike(value: Record<string, unknown>): boolean {
  return typeof value.path === 'string' && (typeof value.additions === 'number' || typeof value.deletions === 'number' || Array.isArray(value.diffs));
}

function previewArguments(value: unknown): string {
  return JSON.stringify(redactLongArgumentValues(value)).slice(0, 1200);
}

function redactLongArgumentValues(value: unknown): unknown {
  if (typeof value === 'string') return value.length > 500 ? `${value.slice(0, 500)}...[truncated ${value.length - 500} chars]` : value;
  if (Array.isArray(value)) return value.map(redactLongArgumentValues);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactLongArgumentValues(item)]));
}

function toolEnabledForContext(name: string, context: ToolExecutionContext): boolean {
  if (name === REQUEST_PERMISSIONS_TOOL_NAME) return context.features?.request_permissions_tool !== false;
  return true;
}

function shortSingleLine(value: unknown): string {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, 160);
}

function runtimeBackgroundShellProcess(rawProcess: unknown): RuntimeBackgroundShellProcess {
  const process = recordInput(rawProcess);
  return {
    id: stringArg(process.process_id),
    threadId: stringArg(process.thread_id),
    turnId: nullableString(process.turn_id),
    toolCallId: nullableString(process.tool_call_id),
    command: stringArg(process.command),
    directory: stringArg(process.directory),
    startedAt: timestampString(process.started_at_ms),
    expiresAt: nullableTimestampString(process.expires_at_ms),
  };
}

function stringArg(value: unknown): string {
  return typeof value === 'string' ? value : value == null ? '' : String(value);
}

function nullableString(value: unknown): string | null {
  const normalized = stringArg(value);
  return normalized || null;
}

function timestampString(value: unknown): string {
  const timestamp = Number(value);
  return new Date(Number.isFinite(timestamp) ? timestamp : 0).toISOString();
}

function nullableTimestampString(value: unknown): string | null {
  return value == null ? null : timestampString(value);
}

function cloneSandboxWorkspaceWrite(value: ToolExecutionContext['sandboxWorkspaceWrite']): NonNullable<ToolExecutionContext['sandboxWorkspaceWrite']> {
  return {
    ...(value ?? {}),
    ...(value?.readableRoots ? { readableRoots: [...value.readableRoots] } : {}),
    ...(value?.writableRoots ? { writableRoots: [...value.writableRoots] } : {}),
    ...(value?.deniedRoots ? { deniedRoots: [...value.deniedRoots] } : {}),
    ...(value?.deniedGlobPatterns ? { deniedGlobPatterns: [...value.deniedGlobPatterns] } : {}),
  };
}
