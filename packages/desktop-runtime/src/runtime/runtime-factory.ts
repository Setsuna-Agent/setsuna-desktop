import { NotificationToolHost } from '../adapters/tool/notification-tool-host.js';
import { QuickJsToolProgramRuntime } from '../adapters/tool-program/quickjs-tool-program-runtime.js';
import { PullRequestToolHost } from '../adapters/tool/pull-request-tool-host.js';
import path from 'node:path';
import { APP_BUILDER_PLUGIN_ID, PLUGIN_BUILDER_PLUGIN_ID, type ModelDiagnosticReporter } from '@setsuna-desktop/contracts';
import { createFeatureEvent } from '@setsuna-desktop/feature-core/events';
import { usageRecordedEvent } from '@setsuna-desktop/feature-usage/contracts';
import { UsageTrackingModelClient } from '../adapters/model/usage-tracking-model-client.js';
import { InMemoryApprovalGate } from '../adapters/approval/in-memory-approval-gate.js';
import { ConversationDebugRuntimeSink } from '../adapters/feature/conversation-debug-runtime-sink.js';
import { BindableUsageRecorder } from '../adapters/feature/bindable-usage-recorder.js';
import { BindableModelClient } from '../adapters/feature/bindable-model-client.js';
import { BindableReviewControl } from '../adapters/feature/bindable-review-control.js';
import { DesktopReviewRuntimeHost } from '../adapters/feature/review-runtime-host.js';
import { deleteRuntimeThread } from './use-cases/thread-operations.js';
import { DesktopVisionRecognitionRuntimeHost } from '../adapters/feature/vision-recognition-runtime-host.js';
import { InMemoryAppServerNotificationBus } from '../adapters/event/in-memory-app-server-notification-bus.js';
import { InMemoryEventBus } from '../adapters/event/in-memory-event-bus.js';
import { RandomIdGenerator } from '../adapters/id/random-id-generator.js';
import { McpElicitationCoordinator } from '../adapters/mcp/mcp-elicitation-coordinator.js';
import { BindableMcpControl } from '../adapters/mcp/bindable-mcp-control.js';
import { McpToolHostAdapter } from '../adapters/mcp/mcp-tool-host-adapter.js';
import { ImageAssetResolvingModelClient } from '../adapters/model/image-asset-resolving-model-client.js';
import { HttpDesktopNativeBridge } from '../adapters/native/http-desktop-native-bridge.js';
import { NativeBridgeProxyFetch } from '../adapters/network/native-bridge-proxy-fetch.js';
import { FilePluginBundleStore } from '../adapters/plugin/file-plugin-bundle-store.js';
import { FilePluginDraftStore } from '../adapters/plugin/file-plugin-draft-store.js';
import { FilePluginMarketplace } from '../adapters/plugin/file-plugin-marketplace.js';
import { createBuiltinPluginInitializer } from '../adapters/plugin/install-default-plugins.js';
import { CompositePluginMarketplace } from '../adapters/plugin/composite-plugin-marketplace.js';
import { RepositoryPluginMarketplace } from '../adapters/plugin/repository-plugin-marketplace.js';
import { createWorkspaceSearchEngine } from '../adapters/search/create-workspace-search-engine.js';
import { FileSkillRegistry } from '../adapters/skill/file-skill-registry.js';
import { SkillMcpDependencyCoordinator } from '../adapters/skill/skill-mcp-dependency-coordinator.js';
import { FileAttachmentStore } from '../adapters/store/file-attachment-store.js';
import { FileConfigStore } from '../adapters/store/file-config-store.js';
import { FileGeneratedImageStore } from '../adapters/store/file-generated-image-store.js';
import { FileMcpStore } from '../adapters/store/file-mcp-store.js';
import { FileMemoryStore } from '../adapters/store/file-memory-store.js';
import { FilePersistentToolApprovalStore } from '../adapters/store/file-persistent-tool-approval-store.js';
import { FilePolicyAmendmentStore } from '../adapters/store/file-policy-amendment-store.js';
import { FileToolResultStore } from '../adapters/store/file-tool-result-store.js';
import { SqliteThreadStore } from '../adapters/store/sqlite-thread-store.js';
import { ModelLatencyLog } from '../adapters/model/model-latency-log.js';
import { ArtifactToolHost } from '../adapters/tool/artifact-tool-host.js';
import { AutomationToolHost } from '../adapters/tool/automation-tool-host.js';
import { AssistantToolHost } from '../adapters/tool/assistant-tool-host.js';
import { ComputerToolHost } from '../adapters/tool/computer-tool-host.js';
import { DesignToolHost } from '../adapters/tool/design-tool-host.js';
import { BrowserToolHost } from '../adapters/tool/browser-tool-host.js';
import { CompositeToolHost } from '../adapters/tool/composite-tool-host.js';
import { ExtensionToolHost } from '../adapters/tool/extension-tool-host.js';
import { MemoryToolHost } from '../adapters/tool/memory-tool-host.js';
import { PcLocalToolHost } from '../adapters/tool/pc-local/pc-local-tool-host.js';
import { PluginBundleToolHost } from '../adapters/tool/plugin-bundle-tool-host.js';
import { PluginVerificationToolHost } from '../adapters/tool/plugin-verification-tool-host.js';
import { SkillManagementToolHost } from '../adapters/tool/skill-management-tool-host.js';
import { UserInputToolHost } from '../adapters/tool/user-input-tool-host.js';
import { WorkspaceImageToolHost } from '../adapters/tool/workspace-image-tool-host.js';
import { RuntimeApiToolHost } from '../adapters/tool/runtime-api-tool-host.js';
import { ThreadReadToolHost } from '../adapters/tool/thread-read-tool-host.js';
import { ThreadMessageToolHost } from '../adapters/tool/thread-message-tool-host.js';
import type { RuntimeApi } from '../ports/runtime-api.js';
import { FileProjectInstructionLoader } from '../adapters/workspace/file-project-instruction-loader.js';
import { FileProjectWorkflowResolver } from '../adapters/workspace/file-project-workflow-resolver.js';
import { FileWorkspaceProjectStore } from '../adapters/workspace/file-workspace-project-store.js';
import { createDesignConversationRelocation } from '../adapters/workspace/design-conversation-relocation.js';
import { GitWorkspaceFork } from '../adapters/workspace/git-workspace-fork.js';
import type { WorkspaceFork } from '../ports/workspace-fork.js';
import { WorkspaceRuntimeEnvironmentResolver } from '../adapters/workspace/workspace-runtime-environment-resolver.js';
import { ExtensionManager } from '../extensions/extension-manager.js';
import { RuntimeRouteRegistry } from '../features/routes/runtime-route-registry.js';
import { FileFeatureSettingsRegistry } from '../features/settings/file-feature-settings-registry.js';
import { RuntimeFeatureManagement } from '../features/management/runtime-feature-management.js';
import { ThreadStoreEventReader } from '../features/events/thread-store-event-reader.js';
import { ExtensionUiCoordinator } from '../extensions/extension-ui-coordinator.js';
import { FileExtensionStateStore } from '../extensions/file-extension-state-store.js';
import { ExtensionSecretStore } from '../extensions/extension-secret-store.js';
import { RuntimeHookManagement } from '../hooks/runtime-hook-management.js';
import { AgentLoop } from '../loop/core/agent-loop.js';
import { RuntimeEventWriter } from '../loop/lifecycle/runtime-event-writer.js';
import { systemClock } from '../ports/clock.js';
import type { DesktopNativeBridge } from '../ports/secret-store.js';
import { EventCoordinatedThreadStore } from './event-coordinated-thread-store.js';
import { WorktreeMaintenance } from './worktree-maintenance.js';

export type RuntimeFactoryOptions = {
  onModelDiagnostic?: ModelDiagnosticReporter;
  onTurnError?(threadId: string, turnId: string, error: unknown): void;
  runtimeApi?: RuntimeApi;
  dataDir: string;
  /** Desktop supplies its installed version; source-only embedders default to dev. */
  appVersion?: string;
  builtinSkillsDir?: string;
  builtinPluginsDir?: string;
  nativeBridge?: DesktopNativeBridge;
  ripgrepPath?: string;
  requireBundledRipgrep?: boolean;
  /** Overrides used by source-level tests or embedders that do not load the built worker entry. */
  extensionWorkerEntryPath?: string;
  extensionWorkerExecArgv?: string[];
};

export type RuntimeContainer = ReturnType<typeof createRuntimeFactory>;

/**
 * 为一个桌面数据目录组装 runtime 依赖，把 ports 接到文件存储和内存适配器上。
 *
 * @param options runtime 数据目录，以及可选的内置 skills 与精选插件目录。
 */
export function createRuntimeFactory(options: RuntimeFactoryOptions) {
  const runtimeDataDir = path.join(options.dataDir, 'runtime');
  const clock = systemClock;
  const ids = new RandomIdGenerator();
  const modelLatencyLog = new ModelLatencyLog(runtimeDataDir);
  const reportModelDiagnostic: ModelDiagnosticReporter = (record) => {
    modelLatencyLog.record(record);
    options.onModelDiagnostic?.(record);
  };
  modelLatencyLog.record({ phase: 'runtime.started' });
  const eventBus = new InMemoryEventBus((event) => modelLatencyLog.recordEvent(event));
  const conversationDebugTraceSink = new ConversationDebugRuntimeSink();
  const appServerNotificationBus = new InMemoryAppServerNotificationBus();
  const featureRoutes = new RuntimeRouteRegistry();
  const featureSettings = new FileFeatureSettingsRegistry(runtimeDataDir);
  const featureManagement = new RuntimeFeatureManagement();
  const approvalGate = new InMemoryApprovalGate(clock, ids);
  // thread/config/MCP/memory 分开落盘，便于后续独立迁移或排查单个数据域。Usage 由 Feature 自己落盘。
  const persistedThreadStore = new SqliteThreadStore(runtimeDataDir, clock, ids);
  const threadEventReader = new ThreadStoreEventReader(persistedThreadStore);
  const attachmentStore = new FileAttachmentStore(runtimeDataDir, clock, ids);
  const generatedImageStore = new FileGeneratedImageStore(runtimeDataDir, ids);
  const toolResultStore = new FileToolResultStore(runtimeDataDir);
  const eventWriter = new RuntimeEventWriter(
    persistedThreadStore,
    eventBus,
    undefined,
    conversationDebugTraceSink,
  );
  const threadStore = new EventCoordinatedThreadStore(persistedThreadStore, eventWriter, generatedImageStore);
  const nativeBridge = options.nativeBridge ?? HttpDesktopNativeBridge.fromEnvironment();
  const configStore = new FileConfigStore(runtimeDataDir, {
    validateProxyServerReferences: (proxyServerIds) =>
      nativeBridge.validateNetworkProxyReferences(proxyServerIds),
  });
  const hookManagement = new RuntimeHookManagement(configStore);
  const networkProxyFetch = new NativeBridgeProxyFetch(nativeBridge);
  const usageRecorder = new BindableUsageRecorder();
  const reviewControl = new BindableReviewControl();
  const mcpStore = new FileMcpStore(runtimeDataDir, nativeBridge);
  const mcpElicitations = new McpElicitationCoordinator(approvalGate, eventWriter, clock, ids);
  const mcpControl = new BindableMcpControl();
  const mcpToolHost = new McpToolHostAdapter();
  const policyAmendmentStore = new FilePolicyAmendmentStore(runtimeDataDir);
  const persistentToolApprovalStore = new FilePersistentToolApprovalStore(runtimeDataDir);
  const memoryStore = new FileMemoryStore(runtimeDataDir, clock, ids);
  const builtinSkillsDir =
    options.builtinSkillsDir ?? process.env.SETSUNA_DESKTOP_BUILTIN_SKILLS_DIR ?? path.join(process.cwd(), 'skills');
  const builtinPluginsDir =
    options.builtinPluginsDir ?? process.env.SETSUNA_DESKTOP_BUILTIN_PLUGINS_DIR ?? path.join(process.cwd(), 'plugins');
  const fileSkillRegistry = new FileSkillRegistry(builtinSkillsDir, runtimeDataDir, {
    getLanguage: async () => (await configStore.getConfig()).desktopSettings?.interfaceLanguage ?? 'zh-CN',
    bundledPluginsDir: builtinPluginsDir,
  });
  const extensionState = new FileExtensionStateStore(runtimeDataDir);
  const extensionSecrets = new ExtensionSecretStore(extensionState, nativeBridge);
  const pluginStore = new FilePluginBundleStore(
    runtimeDataDir,
    fileSkillRegistry,
    mcpStore,
    mcpControl,
    configStore,
    clock,
    extensionState,
    builtinPluginsDir,
    extensionSecrets,
  );
  const pluginDraftStore = new FilePluginDraftStore(path.join(runtimeDataDir, 'plugin-drafts'));
  const bundledPluginMarketplace = new FilePluginMarketplace(builtinPluginsDir, pluginStore);
  const builtinPlugins = createBuiltinPluginInitializer(runtimeDataDir, bundledPluginMarketplace);
  // Ordinary chats must not wait for peripheral authoring content.
  const isBuilderId = (id: string) => id === APP_BUILDER_PLUGIN_ID || id === PLUGIN_BUILDER_PLUGIN_ID;
  const skillRegistry = new SkillMcpDependencyCoordinator(fileSkillRegistry, mcpStore, mcpControl, async (skillIds) => {
    if (!skillIds || skillIds.some((id) => isBuilderId(id.split('.')[0]))) await builtinPlugins.ensureReady();
  });
  const pluginMarketplace = new CompositePluginMarketplace(
    bundledPluginMarketplace,
    new RepositoryPluginMarketplace(path.join(runtimeDataDir, 'plugin-repositories', 'openai-plugins'), pluginStore, networkProxyFetch.forRoute()),
  );
  const workspaceSearchEngine = createWorkspaceSearchEngine({
    ripgrepPath: options.ripgrepPath,
    requireBundledRipgrep: options.requireBundledRipgrep,
  });
  const workspaceFork: WorkspaceFork = new GitWorkspaceFork(path.join(runtimeDataDir, 'worktrees'), async () => {
    const { projects } = await workspaceProjects.listProjects({ includeArchived: true });
    return projects.map(({ id }) => id);
  });
  const relocateDesignChats = createDesignConversationRelocation(threadStore, (threadId, origin, projectId) =>
    eventWriter.append(threadId, { id: ids.id('event'), threadId, createdAt: clock.now().toISOString(),
      type: 'thread.updated', payload: { origin, projectId } }));
  const workspaceProjects = new FileWorkspaceProjectStore(runtimeDataDir, clock, {
    searchEngine: workspaceSearchEngine, worktrees: workspaceFork, relocateDesignChats,
  });
  const environmentResolver = new WorkspaceRuntimeEnvironmentResolver(workspaceProjects);
  const projectInstructions = new FileProjectInstructionLoader();
  const projectWorkflow = new FileProjectWorkflowResolver();
  const providerModelClient = new BindableModelClient();
  const trackedModelClient = new UsageTrackingModelClient(providerModelClient, {
    clock,
    recorder: usageRecorder,
    onRecordingError: () => console.warn('[usage] Failed to persist model request usage.'),
    onRecorded: async (record) => {
      // Background jobs can finish after the turn; refresh only after the ledger write commits.
      if (!await threadStore.getThreadMetadata(record.threadId)) return;
      await eventWriter.append(record.threadId, createFeatureEvent(usageRecordedEvent, {
        id: ids.id('event'), threadId: record.threadId, turnId: record.turnId,
        createdAt: clock.now().toISOString(),
      }, { recordId: record.id }));
    },
  });
  const modelClient = new ImageAssetResolvingModelClient(trackedModelClient, generatedImageStore, {
    reportDiagnostic: reportModelDiagnostic,
    getImageCompression: async () => (await configStore.getConfig()).imageCompression,
  });
  const visionRecognitionHost = new DesktopVisionRecognitionRuntimeHost({
    attachments: attachmentStore,
    clock,
    config: configStore,
    legacySettings: configStore.visionRecognitionLegacySettingsAdapter(),
    models: trackedModelClient,
    plugins: pluginStore,
    threads: threadStore,
  });
  const extensionUi = new ExtensionUiCoordinator(approvalGate, eventWriter, clock, ids);
  const extensionManager = new ExtensionManager(pluginStore, extensionState, extensionUi, {
    secrets: extensionSecrets,
    runtimeApi: options.runtimeApi,
    bundledPluginsDir: builtinPluginsDir,
    getLanguage: async () => (await configStore.getConfig()).desktopSettings?.interfaceLanguage ?? 'zh-CN',
    networkFetch: networkProxyFetch.forRoute(),
    ...(options.extensionWorkerEntryPath ? { workerEntryPath: options.extensionWorkerEntryPath } : {}),
    ...(options.extensionWorkerExecArgv ? { workerExecArgv: options.extensionWorkerExecArgv } : {}),
  });
  pluginStore.setRuntimeMutationCoordinator(extensionManager);
  const backgroundShellProcesses = new PcLocalToolHost(
    workspaceProjects,
    policyAmendmentStore,
    undefined,
    workspaceSearchEngine,
    {
      globalPolicyPaths: [
        path.join(runtimeDataDir, 'pc-local-policies', 'legacy-exec-policy.json'),
        path.join(runtimeDataDir, 'pc-local-policies', 'legacy-shell-policy.json'),
      ],
      mcpConfigPath: path.join(runtimeDataDir, 'mcp.json'),
      resolveShellEnvironment: () => networkProxyFetch.environmentForRoute(),
    },
  );
  const artifactToolHost = new ArtifactToolHost();
  const automationToolHost = new AutomationToolHost();
  const assistantToolHost = new AssistantToolHost();
  const notificationToolHost = new NotificationToolHost();
  const pullRequestToolHost = new PullRequestToolHost();
  const designToolHost = new DesignToolHost({ attachments: attachmentStore, threads: threadStore }, workspaceProjects);
  const browserToolHost = new BrowserToolHost();
  const computerToolHost = new ComputerToolHost();
  const memoryToolHost = new MemoryToolHost();
  // ToolHost 顺序会影响模型看到的能力面：先管理能力，再运行 MCP，最后是本地 workspace/memory 工具。
  const toolHost = new CompositeToolHost([
    new ThreadReadToolHost(threadStore),
    new ThreadMessageToolHost(threadStore, (threadId, input) => agentLoop.deliverMailboxInput(threadId, input)),
    ...(options.runtimeApi ? [new RuntimeApiToolHost(options.runtimeApi, pluginStore)] : []),
    new UserInputToolHost(approvalGate, eventWriter, clock, ids),
    automationToolHost,
    assistantToolHost,
    notificationToolHost,
    pullRequestToolHost,
    designToolHost,
    browserToolHost,
    computerToolHost,
    mcpToolHost,
    new PluginBundleToolHost(pluginStore, pluginDraftStore),
    new PluginVerificationToolHost(pluginStore, extensionManager),
    new ExtensionToolHost(extensionManager),
    new WorkspaceImageToolHost(workspaceProjects),
    artifactToolHost,
    backgroundShellProcesses,
    new SkillManagementToolHost(skillRegistry, skillRegistry),
    memoryToolHost,
  ], async (context) => {
    if (context.features?.plugins !== false && context.selectedPluginIds?.some(isBuilderId)) await builtinPlugins.ensureReady();
  });
  const agentLoop: AgentLoop = new AgentLoop({
    onTurnError: options.onTurnError,
    interactiveAnswersAvailable: () => featureManagement.statuses()
      .some(item => item.featureId === 'interactive-answer' && item.status === 'active'),
    queuedInputEditor: designToolHost,
    toolProgramRuntime: new QuickJsToolProgramRuntime(),
    attachmentStore,
    threadStore,
    modelClient,
    eventBus,
    environmentResolver,
    extensionManager,
    clock,
    ids,
    imageStore: generatedImageStore,
    approvalGate,
    appServerNotificationBus,
    configStore,
    debugTrace: conversationDebugTraceSink,
    skillRegistry,
    pluginStore,
    toolHost,
    memoryStore,
    mcpStore,
    policyAmendmentStore,
    persistentToolApprovalStore,
    projectInstructions,
    projectWorkflow,
    reviewControl,
    eventWriter,
    toolResultStore,
  });
  const reviewRuntimeHost = new DesktopReviewRuntimeHost({
    dataDir: runtimeDataDir,
    environments: environmentResolver,
    startWorkspaceTaskTurn: (threadId, request) => agentLoop.startWorkspaceTaskTurn(threadId, request),
    activeTurnId: (threadId) => agentLoop.activeTurnId(threadId),
    deleteWorkspaceTask: (threadId): Promise<void> => deleteRuntimeThread({
      agentLoop, threadStore, eventBus, mcpControl, attachmentStore, toolResultStore, workspaceProjects,
    }, threadId),
    config: configStore,
    models: providerModelClient,
    startTurn: (threadId, request) => agentLoop.startReviewTurn(threadId, request),
    threads: threadStore,
  });
  return {
    agentLoop,
    appVersion: options.appVersion ?? 'dev',
    artifactToolHost,
    assistantToolHost,
    automationToolHost,
    notificationToolHost,
    pullRequestToolHost,
    attachmentStore,
    approvalGate,
    appServerNotificationBus,
    backgroundShellProcesses,
    designToolHost,
    relocateDesignChats,
    browserToolHost,
    computerToolHost,
    configStore,
    clock,
    conversationDebugTraceSink,
    dataDir: runtimeDataDir,
    eventBus,
    eventWriter,
    featureRoutes,
    featureSettings,
    featureManagement,
    ids,
    hookManagement,
    environmentResolver,
    extensionManager,
    generatedImageStore,
    visionRecognitionHost,
    memoryStore,
    memoryToolHost,
    modelClient,
    providerModelClient,
    modelLatencyLog,
    reportModelDiagnostic,
    networkProxyFetch,
    mcpControl,
    mcpElicitations,
    mcpStore,
    mcpToolHost,
    nativeBridge,
    persistentToolApprovalStore,
    policyAmendmentStore,
    pluginStore,
    pluginMarketplace,
    installDefaultPlugins: builtinPlugins.ensureReady,
    stopBuiltinPlugins: builtinPlugins.stop,
    projectWorkflow,
    reviewControl,
    reviewRuntimeHost,
    skillRegistry,
    toolHost,
    toolResultStore,
    threadStore,
    threadEventReader,
    usageRecorder,
    workspaceProjects,
    workspaceSearchEngine,
    workspaceFork,
    worktreeMaintenance: new WorktreeMaintenance(),
  };
}
