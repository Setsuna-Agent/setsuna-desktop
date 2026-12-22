import type {
  RuntimeInterfaceLanguage,
  RuntimeExtensionCapability,
  RuntimeExtensionEventName,
  RuntimeExtensionStatus,
  RuntimeExtensionStatusList,
  RuntimePluginReference,
  RuntimePluginUiActionInput,
  RuntimePluginUiActionResult,
  RuntimePluginUiStateInput,
  RuntimePluginUiStateResult,
  RuntimePluginUiDataInput,
  RuntimePluginUiDataResult,
  RuntimePluginUiRuntimeRequest,
} from '@setsuna-desktop/contracts';
import {
  parseRuntimeApiRequest,
  RUNTIME_EXTENSION_EVENT_NAMES,
  runtimePluginUiSecretFields,
  WEB_SEARCH_PLUGIN_ID, WEB_SEARCH_TOOL_NAME,
} from '@setsuna-desktop/contracts';
import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathIsInside } from '../adapters/plugin/file-plugin-bundle-model.js';
import type {
  ExtensionEventContext,
  ExtensionEventOutcome,
  ExtensionRegisteredTool,
  ExtensionRuntime,
  ExtensionStateStore,
} from '../ports/extension-runtime.js';
import type {
  InstalledPluginExtensionRecord,
  InstalledPluginRecord,
  PluginBundleStore,
} from '../ports/plugin-bundle-store.js';
import {
  ToolExecutionError,
  type ToolExecutionContext,
  type ToolExecutionResult,
  type ToolTurnCleanupOutcome,
} from '../ports/tool-host.js';
import {
  ExtensionNetworkCoordinator,
  type ExtensionNetworkFetch,
} from './extension-network-coordinator.js';
import { ExtensionUiCoordinator } from './extension-ui-coordinator.js';
import {
  assertDeclaredExtensionRegistrations,
  validateStagedExtensionActivation,
} from './extension-activation-validator.js';
import {
  ExtensionBundleTrustCoordinator,
  type ExtensionBundleTrustResolver,
} from './extension-bundle-trust.js';
import {
  assertRendererUiScopeContext,
  contributionUsesAction,
  validateRendererUiActionValues,
} from './extension-renderer-ui-policy.js';
import { stateScope } from './extension-state-scope.js';
import { normalizeExtensionToolResult } from './extension-tool-result.js';
import { allowsExtensionToolsForTurn } from './extension-tool-policy.js';
import { projectRendererUiState } from './extension-renderer-ui.js';
import { readExtensionRendererUiData } from './extension-renderer-ui-data.js';
import type { ExtensionSecretStore } from './extension-secret-store.js';
import {
  ExtensionWorkerClient,
  type ExtensionWorkerReady,
  type ExtensionWorkerRequestContext,
} from './extension-worker-client.js';
import { safeWorkerContext, workerRequestContext, safeEventContext, eventWorkerRequestContext } from './extension-request-context.js';
import { protocolRecord } from './extension-worker-protocol.js';
import type { RuntimeApi } from '../ports/runtime-api.js';
import { requestPluginRuntimeApi } from './extension-runtime-api.js';
import { installedPluginMessages, localizePluginDisplayFields, pluginText } from '../adapters/plugin/bundled-plugin-localization.js';

type ActiveExtension = {
  client: ExtensionWorkerClient;
  plugin: InstalledPluginRecord;
  ready: ExtensionWorkerReady;
  signature: string;
  tools: ExtensionRegisteredTool[];
};

type ExtensionManagerOptions = {
  secrets?: ExtensionSecretStore;
  runtimeApi?: RuntimeApi;
  bundledPluginsDir?: string;
  getLanguage?(): Promise<RuntimeInterfaceLanguage>;
  workerEntryPath?: string;
  workerExecArgv?: string[];
  toolTimeoutMs?: number;
  imageGenerationToolTimeoutMs?: number;
  visionRecognitionToolTimeoutMs?: number;
  eventTimeoutMs?: number;
  networkFetch?: ExtensionNetworkFetch;
  verifyBundleTrust?: ExtensionBundleTrustResolver;
  imageGeneration?: {
    isAvailable(): Promise<boolean>;
    generate(input: unknown, context: ToolExecutionContext): Promise<unknown>;
    cleanupTurn(context: ToolExecutionContext, outcome: ToolTurnCleanupOutcome): Promise<void>;
  };
  visionRecognition?: {
    isAvailable(): Promise<boolean>;
    analyze(input: unknown, context: ToolExecutionContext): Promise<unknown>;
  };
};

const eventNames = new Set<string>(RUNTIME_EXTENSION_EVENT_NAMES);
const DEFAULT_TOOL_TIMEOUT_MS = 120_000;
const DEFAULT_IMAGE_GENERATION_TOOL_TIMEOUT_MS = 5 * 60_000;
// The configured model client may stream for 15 minutes. Keep the worker alive
// long enough for that deadline to settle and return its final error/result.
const DEFAULT_VISION_RECOGNITION_TOOL_TIMEOUT_MS = 16 * 60_000;
const FIRST_PARTY_HOST_CAPABILITIES = new Set<RuntimeExtensionCapability>([
  'image-generation',
  'vision-recognition',
]);
const RENDERER_UI_ACTION_MODEL_METHODS = new Set([
  'image-generation.generate',
  'vision-recognition.analyze',
]);

export class ExtensionManager implements ExtensionRuntime {
  private readonly active = new Map<string, ActiveExtension>();
  private readonly bundleTrust: ExtensionBundleTrustCoordinator;
  private readonly pluginLocks = new Map<string, Promise<void>>();
  private readonly statuses = new Map<string, RuntimeExtensionStatus>();
  private readonly workerEntryPath: string;
  private readonly workerExecArgv: string[];
  private readonly toolTimeoutMs: number;
  private readonly imageGenerationToolTimeoutMs: number;
  private readonly visionRecognitionToolTimeoutMs: number;
  private readonly eventTimeoutMs: number;
  private readonly network: ExtensionNetworkCoordinator;
  private imageGeneration?: ExtensionManagerOptions['imageGeneration'];
  private visionRecognition?: ExtensionManagerOptions['visionRecognition'];
  private shuttingDown = false;

  constructor(
    private readonly plugins: Pick<PluginBundleStore, 'listInstalledRecords'>,
    private readonly state: Pick<ExtensionStateStore, 'delete' | 'get' | 'set'>,
    private readonly ui: Pick<ExtensionUiCoordinator, 'handle'>,
    private readonly options: ExtensionManagerOptions = {},
  ) {
    this.workerEntryPath = options.workerEntryPath
      ?? fileURLToPath(new URL('./extension-worker-entry.js', import.meta.url));
    this.workerExecArgv = [...(options.workerExecArgv ?? [])];
    this.toolTimeoutMs = options.toolTimeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS;
    this.imageGenerationToolTimeoutMs = options.imageGenerationToolTimeoutMs
      ?? DEFAULT_IMAGE_GENERATION_TOOL_TIMEOUT_MS;
    this.visionRecognitionToolTimeoutMs = options.visionRecognitionToolTimeoutMs
      ?? DEFAULT_VISION_RECOGNITION_TOOL_TIMEOUT_MS;
    this.eventTimeoutMs = options.eventTimeoutMs ?? 10_000;
    this.network = new ExtensionNetworkCoordinator(options.networkFetch);
    this.bundleTrust = new ExtensionBundleTrustCoordinator(options.verifyBundleTrust);
    this.imageGeneration = options.imageGeneration;
    this.visionRecognition = options.visionRecognition;
  }

  setImageGenerationService(
    service: NonNullable<ExtensionManagerOptions['imageGeneration']>,
  ): () => void {
    if (this.imageGeneration && this.imageGeneration !== service) {
      throw new Error('Image generation service is already bound.');
    }
    this.imageGeneration = service;
    return bindingDisposer(
      () => this.imageGeneration,
      (value) => { this.imageGeneration = value; },
      service,
    );
  }

  setVisionRecognitionService(
    service: NonNullable<ExtensionManagerOptions['visionRecognition']>,
  ): () => void {
    if (this.visionRecognition && this.visionRecognition !== service) {
      throw new Error('Vision recognition service is already bound.');
    }
    this.visionRecognition = service;
    return bindingDisposer(
      () => this.visionRecognition,
      (value) => { this.visionRecognition = value; },
      service,
    );
  }

  async listTools(context: ToolExecutionContext): Promise<ExtensionRegisteredTool[]> {
    if (this.shuttingDown || context.features?.plugins === false) return [];
    const tools: ExtensionRegisteredTool[] = [];
    const language = context.interfaceLanguage ?? await this.options.getLanguage?.() ?? 'en-US';
    const records = (await this.plugins.listInstalledRecords()).sort((left, right) => left.id.localeCompare(right.id));
    for (const plugin of records) {
      if (!plugin.extension?.capabilities.includes('tools') || !allowsExtensionToolsForTurn(plugin, context)) continue;
      try {
        if (!await this.hostCapabilitiesAvailable(plugin)) continue;
        const active = await this.ensureActive(plugin);
        if (active) tools.push(...await this.localizedTools(active, language));
      } catch (error) {
        await this.markFailed(plugin.id, error);
      }
    }
    assertUniqueToolNames(tools);
    return tools;
  }

  private async localizedTools(active: ActiveExtension, language: RuntimeInterfaceLanguage) {
    const messages = await installedPluginMessages(active.plugin, language, this.options.bundledPluginsDir);
    const name = pluginText(messages, active.plugin.name);
    return active.tools.map((tool, index) => ({
      ...localizePluginDisplayFields(tool, messages),
      // 从原始注册文案重新组装，不能翻译带插件名称前缀的缓存字符串。
      description: `${name}: ${pluginText(messages, active.ready.tools[index].description)}`,
      plugin: { ...tool.plugin, name },
    }));
  }

  async runTool(name: string, input: unknown, context: ToolExecutionContext): Promise<ToolExecutionResult> {
    if (context.features?.plugins === false) throw new Error('Plugin extensions are disabled for this turn.');
    let active = [...this.active.values()].find((candidate) => candidate.tools.some((tool) => tool.name === name));
    if (active) {
      const current = (await this.plugins.listInstalledRecords()).find((plugin) => plugin.id === active?.plugin.id);
      if (!current) {
        await this.stopActive(active.plugin.id);
        throw new Error(`Extension plugin is no longer installed: ${active.plugin.id}`);
      }
      try {
        const verified = await this.ensureActive(current);
        if (!verified) throw new Error(`Extension bundle is no longer trusted: ${current.id}`);
        active = verified;
      } catch (error) {
        await this.markFailed(current.id, error);
        throw error;
      }
    }
    if (!active) {
      await this.listTools(context);
      active = [...this.active.values()].find((candidate) => candidate.tools.some((tool) => tool.name === name));
    }
    const tool = active?.tools.find((candidate) => candidate.name === name);
    if (!active || !tool) throw new Error(`Unknown extension tool: ${name}`);
    if (!allowsExtensionToolsForTurn(active.plugin, context)) throw new Error(`Select the vision recognition plugin or its Skill to use ${name} with an image-capable model.`);
    try {
      const result = await active.client.request(
        'tool.execute',
        {
          name: tool.localName, input,
          captureRateLimit: active.plugin.id === WEB_SEARCH_PLUGIN_ID && name === WEB_SEARCH_TOOL_NAME,
          context: safeWorkerContext({
            ...context,
            interfaceLanguage: context.interfaceLanguage ?? await this.options.getLanguage?.() ?? 'en-US',
          }),
        },
        workerRequestContext(context),
        this.toolTimeoutFor(active.plugin),
      );
      return normalizeExtensionToolResult(
        result,
        active.plugin.id,
        active.plugin.extension?.capabilities.includes('ui') === true,
        active.plugin.extension?.capabilities.includes('image-generation') === true,
        tool.localName,
      );
    } catch (error) {
      if (context.signal?.aborted) {
        await this.markStoppedAfterCancellation(active.plugin.id, active.client);
        throw extensionCancellationError(context.signal);
      }
      if (!(error instanceof ToolExecutionError)) await this.markFailed(active.plugin.id, error, active.client);
      throw error;
    }
  }

  async dispatch(eventName: RuntimeExtensionEventName, context: ExtensionEventContext): Promise<ExtensionEventOutcome> {
    if (this.shuttingDown || context.features?.plugins === false) return {};
    throwIfExtensionCancelled(context.signal);
    const aggregate: ExtensionEventOutcome = {};
    const records = (await this.plugins.listInstalledRecords()).sort((left, right) => left.id.localeCompare(right.id));
    for (const plugin of records) {
      throwIfExtensionCancelled(context.signal);
      if (!plugin.extension?.capabilities.includes('events')) continue;
      let active: ActiveExtension | null = null;
      try {
        active = await this.ensureActive(plugin);
        if (!active || !active.ready.events.includes(eventName)) continue;
        const result = await active.client.request(
          'event.dispatch',
          {
            eventName,
            payload: {
              ...context.payload,
              ...(aggregate.input !== undefined ? { input: aggregate.input } : {}),
            },
            context: { ...safeEventContext(context), interfaceLanguage: await this.options.getLanguage?.() ?? 'en-US' },
          },
          eventWorkerRequestContext(context),
          this.eventTimeoutMs,
        );
        mergeEventResults(aggregate, result);
        if (aggregate.block) break;
      } catch (error) {
        if (context.signal?.aborted) {
          if (active) await this.markStoppedAfterCancellation(plugin.id, active.client);
          throw extensionCancellationError(context.signal);
        }
        await this.markFailed(plugin.id, error, active?.client);
        const message = `Extension ${plugin.name} failed during ${eventName}: ${errorMessage(error)}`;
        if (isBeforeEvent(eventName)) {
          aggregate.block = true;
          aggregate.reason = message;
          break;
        }
        aggregate.feedback = [aggregate.feedback, message].filter(Boolean).join('\n');
      }
    }
    return aggregate;
  }

  async runRendererUiAction(
    input: RuntimePluginUiActionInput,
    signal?: AbortSignal,
  ): Promise<RuntimePluginUiActionResult> {
    if (this.shuttingDown) throw new Error('Extension runtime is shutting down.');
    throwIfExtensionCancelled(signal);
    const plugin = (await this.plugins.listInstalledRecords()).find((candidate) => candidate.id === input.pluginId);
    throwIfExtensionCancelled(signal);
    if (!plugin?.extension) throw new Error(`Extension plugin is not installed: ${input.pluginId}`);
    const rendererUi = plugin.extension.rendererUi;
    if (!rendererUi || !plugin.extension.capabilities.includes('ui')) {
      throw new Error(`Extension did not declare Renderer UI: ${input.pluginId}`);
    }
    const action = rendererUi.actions.find((candidate) => candidate.id === input.actionId);
    if (!action) throw new Error(`Unknown extension Renderer UI action: ${input.actionId}`);
    const contribution = rendererUi.contributions.find((candidate) => (
      candidate.id === input.context.contributionId
      && candidate.slot === input.context.surface
      && contributionUsesAction(candidate, input.actionId)
    ));
    if (!contribution) {
      throw new Error(
        `Extension Renderer UI action is not allowed by contribution ${input.context.contributionId}.`,
      );
    }
    if (input.context.surface === 'renderer.chat.composer.status' && !input.context.threadId) {
      throw new Error('Chat Renderer UI actions require an active thread.');
    }
    const actionStateScope = contribution.data?.scope ?? 'global';
    assertRendererUiScopeContext(actionStateScope, input.context);
    validateRendererUiActionValues(input.values, [contribution]);

    let active: ActiveExtension | null = null;
    try {
      active = await this.ensureActive(plugin);
      if (!active) throw new Error(`Extension bundle is not trusted: ${plugin.id}`);
      if (!active.ready.uiActions.includes(input.actionId)) {
        throw new Error(`Extension worker did not register Renderer UI action: ${input.actionId}`);
      }
      const secretFields = runtimePluginUiSecretFields(contribution.tree);
      if (secretFields.length || Object.keys(input.secretChanges ?? {}).length) {
        if (!this.options.secrets) throw new Error('Plugin credential storage is unavailable.');
        // Keep credential writes inside the same mutation gate as uninstall.
        await this.withPluginLock(plugin.id, async () => {
          if (this.active.get(plugin.id) !== active) throw new Error('Plugin changed before saving credentials.');
          await this.options.secrets!.apply(plugin.id, secretFields, input.secretChanges ?? {}, signal);
        });
      }
      await active.client.request(
        'ui.action',
        {
          actionId: input.actionId,
          input: {
            values: { ...input.values },
            ...(input.payload ? { payload: structuredClone(input.payload) } : {}),
          },
          context: {
            contributionId: contribution.id,
            interfaceLanguage: await this.options.getLanguage?.() ?? 'en-US',
            ...(input.context.cwd ? { cwd: input.context.cwd } : {}),
            surface: input.context.surface,
            stateScope: actionStateScope,
            ...(input.context.projectId ? { projectId: input.context.projectId } : {}),
            ...(input.context.threadId ? { threadId: input.context.threadId } : {}),
          },
        },
        {
          threadId: input.context.threadId ?? `renderer-ui:${plugin.id}`,
          ...(input.context.cwd ? { cwd: input.context.cwd } : {}),
          ...(input.context.projectId ? { projectId: input.context.projectId } : {}),
          rendererUiAction: true,
          rendererUiStateScope: actionStateScope,
          ...(signal ? { signal } : {}),
        },
        this.toolTimeoutMs,
      );
      throwIfExtensionCancelled(signal);
      return Object.freeze({ status: 'completed' });
    } catch (error) {
      if (signal?.aborted) {
        if (active) await this.markStoppedAfterCancellation(plugin.id, active.client);
        throw extensionCancellationError(signal);
      }
      await this.markFailed(plugin.id, error, active?.client);
      throw error;
    }
  }

  async readRendererUiState(input: RuntimePluginUiStateInput): Promise<RuntimePluginUiStateResult> {
    if (this.shuttingDown) throw new Error('Extension runtime is shutting down.');
    const plugin = (await this.plugins.listInstalledRecords()).find((candidate) => candidate.id === input.pluginId);
    if (!plugin?.extension) throw new Error(`Extension plugin is not installed: ${input.pluginId}`);
    const rendererUi = plugin.extension.rendererUi;
    if (!rendererUi || !plugin.extension.capabilities.includes('ui')) {
      throw new Error(`Extension did not declare Renderer UI: ${input.pluginId}`);
    }
    requireCapability(plugin.extension, 'state');
    const contribution = rendererUi.contributions.find((candidate) => (
      candidate.id === input.contributionId && candidate.stateKey
    ));
    if (!contribution?.stateKey) {
      throw new Error(`Renderer UI contribution does not declare state: ${input.contributionId}`);
    }
    await this.assertRendererUiBundleTrusted(plugin);
    const stored = await this.state.get(plugin.id, 'global', contribution.stateKey);
    return Object.freeze({ values: projectRendererUiState(stored, contribution) });
  }

  async readRendererUiData(input: RuntimePluginUiDataInput): Promise<RuntimePluginUiDataResult> {
    if (this.shuttingDown) throw new Error('Extension runtime is shutting down.');
    return readExtensionRendererUiData(input, {
      plugins: this.plugins, state: this.state, secrets: this.options.secrets,
      verify: (plugin) => this.assertRendererUiBundleTrusted(plugin),
    });
  }

  private toolTimeoutFor(plugin: InstalledPluginRecord): number {
    const capabilities = plugin.extension?.capabilities ?? [];
    if (capabilities.includes('vision-recognition')) return this.visionRecognitionToolTimeoutMs;
    if (capabilities.includes('image-generation')) return this.imageGenerationToolTimeoutMs;
    return this.toolTimeoutMs;
  }

  requestRuntimeApi(input: RuntimePluginUiRuntimeRequest, signal?: AbortSignal) {
    if (this.shuttingDown) throw new Error('Extension runtime is shutting down.');
    return requestPluginRuntimeApi(input, {
      api: this.options.runtimeApi, plugins: this.plugins,
      verify: (plugin) => this.assertRendererUiBundleTrusted(plugin),
    }, signal);
  }

  private async assertRendererUiBundleTrusted(plugin: InstalledPluginRecord): Promise<void> {
    if (await this.bundleTrust.verify(plugin)) return;
    await this.stopActive(plugin.id);
    this.statuses.set(plugin.id, { pluginId: plugin.id, state: 'stopped', tools: [], events: [] });
    throw new Error(`Extension bundle is not trusted: ${plugin.id}`);
  }

  async cleanupTurn(context: ToolExecutionContext, outcome: ToolTurnCleanupOutcome): Promise<void> {
    await this.imageGeneration?.cleanupTurn(context, outcome);
  }

  private async hostCapabilitiesAvailable(plugin: InstalledPluginRecord): Promise<boolean> {
    const capabilities = plugin.extension?.capabilities ?? [];
    if (capabilities.includes('image-generation') && !await this.imageGeneration?.isAvailable()) return false;
    if (capabilities.includes('vision-recognition') && !await this.visionRecognition?.isAvailable()) return false;
    return true;
  }

  async listStatuses(): Promise<RuntimeExtensionStatusList> {
    const records = (await this.plugins.listInstalledRecords()).filter((plugin) => plugin.extension);
    const language = await this.options.getLanguage?.() ?? 'en-US';
    for (const plugin of records) {
      const active = this.active.get(plugin.id);
      if (!active) continue;
      try {
        if (!active.client.isRunning()) {
          await this.markFailed(plugin.id, new Error('Extension worker exited unexpectedly.'), active.client);
          continue;
        }
        if (!await this.bundleTrust.verify(plugin)) {
          await this.stopActive(plugin.id);
          this.statuses.set(plugin.id, { pluginId: plugin.id, state: 'stopped', tools: [], events: [] });
        }
      } catch (error) {
        await this.markFailed(plugin.id, error, active.client);
      }
    }
    return {
      extensions: await Promise.all(records.map(async (plugin) => {
        const status = cloneStatus(this.statuses.get(plugin.id) ?? { pluginId: plugin.id, state: 'stopped', tools: [], events: [] });
        const active = this.active.get(plugin.id);
        if (active) status.tools = (await this.localizedTools(active, language)).map(({ name, description }) => ({ name, description }));
        return status;
      })),
    };
  }

  async beginPluginMutation(pluginId: string): Promise<() => Promise<void>> {
    const release = await this.acquirePluginLock(pluginId);
    try {
      this.bundleTrust.invalidate(pluginId);
      await this.stopActiveLocked(pluginId);
      this.statuses.set(pluginId, { pluginId, state: 'stopped', tools: [], events: [] });
      return async () => release();
    } catch (error) {
      release();
      throw error;
    }
  }

  async validatePluginActivation(plugin: InstalledPluginRecord): Promise<void> {
    if (!plugin.extension) return;
    if (this.shuttingDown) throw new Error('Extension runtime is shutting down.');
    assertFirstPartyHostCapabilities(plugin);
    await validateStagedExtensionActivation({
      plugin,
      workerEntryPath: this.workerEntryPath,
      workerExecArgv: this.workerExecArgv,
    });
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    const pluginIds = new Set([...this.active.keys(), ...this.pluginLocks.keys()]);
    await Promise.all([...pluginIds].map(async (pluginId) => {
      const release = await this.acquirePluginLock(pluginId);
      try {
        await this.stopActiveLocked(pluginId);
      } finally {
        release();
      }
    }));
  }

  private async ensureActive(plugin: InstalledPluginRecord): Promise<ActiveExtension | null> {
    if (this.shuttingDown) return null;
    return this.withPluginLock(plugin.id, async () => {
      if (this.shuttingDown) return null;
      return this.ensureActiveLocked(plugin);
    });
  }

  private async ensureActiveLocked(plugin: InstalledPluginRecord): Promise<ActiveExtension | null> {
    const extension = plugin.extension;
    if (!extension) return null;
    assertFirstPartyHostCapabilities(plugin);
    const bundleHash = await this.bundleTrust.verify(plugin);
    if (!bundleHash) {
      await this.stopActiveLocked(plugin.id);
      this.statuses.set(plugin.id, { pluginId: plugin.id, state: 'stopped', tools: [], events: [] });
      return null;
    }
    const signature = JSON.stringify({
      hash: bundleHash,
      entry: extension.entry,
      capabilities: extension.capabilities,
      network: extension.network,
      rendererUi: extension.rendererUi,
    });
    const existing = this.active.get(plugin.id);
    if (existing?.signature === signature && existing.client.isRunning()) return existing;
    await this.stopActiveLocked(plugin.id);

    const pluginRoot = await realpath(plugin.installPath);
    const entryPath = await realpath(path.resolve(pluginRoot, extension.entry));
    if (!pathIsInside(pluginRoot, entryPath)) throw new Error('Extension entry escapes the installed plugin directory.');
    const reference = pluginReference(plugin);
    this.statuses.set(plugin.id, { pluginId: plugin.id, state: 'starting', tools: [], events: [] });
    const client = new ExtensionWorkerClient({
      pluginId: plugin.id,
      entryPath,
      pluginRoot,
      capabilities: [...extension.capabilities],
      workerEntryPath: this.workerEntryPath,
      ...(this.workerExecArgv.length ? { execArgv: [...this.workerExecArgv] } : {}),
      onHostRequest: (method, params, context) => this.handleHostRequest(
        method,
        params,
        context,
        reference,
        extension,
      ),
    });
    try {
      const ready = await client.start();
      assertDeclaredExtensionRegistrations(
        plugin,
        ready.tools.map((tool) => tool.name),
        ready.uiActions,
      );
      const tools = ready.tools.map((tool): ExtensionRegisteredTool => {
        const policy = extensionToolPolicy(plugin, tool.name);
        return {
          name: policy.direct ? tool.name : extensionToolName(plugin.id, tool.name),
          localName: tool.name,
          description: `${plugin.name}: ${tool.description}`,
          inputSchema: { ...tool.inputSchema },
          plugin: reference,
          execution: {
            supportsParallel: policy.supportsParallel,
            requiresApproval: policy.requiresApproval,
            requiresSandboxBypassApproval: policy.requiresSandboxBypassApproval,
          },
        };
      });
      assertUniqueToolNames(tools);
      const active = { client, plugin, ready, signature, tools };
      this.active.set(plugin.id, active);
      this.statuses.set(plugin.id, {
        pluginId: plugin.id,
        state: 'running',
        tools: tools.map((tool) => ({ name: tool.name, description: tool.description })),
        events: ready.events.filter((event): event is RuntimeExtensionEventName => eventNames.has(event)),
      });
      return active;
    } catch (error) {
      await client.stop().catch(() => undefined);
      throw error;
    }
  }

  private async handleHostRequest(
    method: string,
    params: unknown,
    context: ExtensionWorkerRequestContext,
    plugin: RuntimePluginReference,
    extension: InstalledPluginExtensionRecord,
  ): Promise<unknown> {
    // Worker helpers are not a security boundary: extension code can write the
    // JSONL protocol directly. Enforce Renderer action restrictions at dispatch.
    if (context.rendererUiAction && RENDERER_UI_ACTION_MODEL_METHODS.has(method)) {
      throw new Error('Renderer UI actions cannot use model host capabilities.');
    }
    if (method === 'secrets.get') {
      requireCapability(extension, 'ui');
      const input = requiredRecord(params, 'Plugin secret request must be an object.');
      const name = requiredText(input.name, 'Plugin secret name');
      const fields = extension.rendererUi?.contributions.flatMap((item) => runtimePluginUiSecretFields(item.tree)) ?? [];
      if (!fields.some((field) => field.name === name)) throw new Error('Plugin secret is not declared.');
      if (!this.options.secrets) throw new Error('Plugin credential storage is unavailable.');
      return (await this.options.secrets.get(plugin.id, name)) ?? null;
    }
    if (method.startsWith('state.')) {
      requireCapability(extension, 'state');
      const input = requiredRecord(params, 'Extension state request must be an object.');
      const key = requiredText(input.key, 'Extension state key');
      if (context.rendererUiAction && !context.rendererUiStateScope) {
        throw new Error('Renderer UI action state scope is missing.');
      }
      const requestedScope = input.scope ?? context.rendererUiStateScope;
      if (context.rendererUiAction && requestedScope !== context.rendererUiStateScope) {
        throw new Error(`Renderer UI actions may use only ${context.rendererUiStateScope} extension state.`);
      }
      const scope = stateScope(requestedScope, context);
      if (method === 'state.get') return this.state.get(plugin.id, scope, key);
      if (method === 'state.set') {
        await this.state.set(plugin.id, scope, key, input.value);
        return null;
      }
      if (method === 'state.delete') {
        await this.state.delete(plugin.id, scope, key);
        return null;
      }
    }
    if (method === 'runtime.request') {
      if (!this.options.runtimeApi) throw new Error('Runtime API transport is unavailable.');
      return this.options.runtimeApi.request(parseRuntimeApiRequest(params), context.signal);
    }
    if (method.startsWith('ui.')) {
      requireCapability(extension, 'ui');
      if (context.rendererUiAction) throw new Error('Renderer UI actions cannot open nested interactive UI.');
      if (method !== 'ui.notify' && method !== 'ui.confirm' && method !== 'ui.select' && method !== 'ui.input') {
        throw new Error(`Unsupported extension UI method: ${method}`);
      }
      return this.ui.handle(method, params, context, plugin);
    }
    if (method === 'network.request') {
      requireCapability(extension, 'network');
      if (!extension.network) throw new Error('Extension network policy is missing.');
      return this.network.request(params, extension.network, context.signal);
    }
    if (method === 'image-generation.generate') {
      requireCapability(extension, 'image-generation');
      if (!this.imageGeneration) throw new Error('The image generation bridge is unavailable.');
      return this.imageGeneration.generate(params, context);
    }
    if (method === 'vision-recognition.analyze') {
      requireCapability(extension, 'vision-recognition');
      if (!this.visionRecognition) throw new Error('The vision recognition bridge is unavailable.');
      return this.visionRecognition.analyze(params, context);
    }
    throw new Error(`Unsupported extension host method: ${method}`);
  }

  private async stopActive(pluginId: string): Promise<void> {
    await this.withPluginLock(pluginId, () => this.stopActiveLocked(pluginId));
  }

  private async stopActiveLocked(pluginId: string): Promise<void> {
    const current = this.active.get(pluginId);
    this.active.delete(pluginId);
    await current?.client.stop();
  }

  private async markFailed(
    pluginId: string,
    error: unknown,
    expectedClient?: ExtensionWorkerClient,
  ): Promise<void> {
    await this.withPluginLock(pluginId, async () => {
      const current = this.active.get(pluginId);
      // A failed request may wait behind a newer activation. Never let that stale
      // failure tear down the healthy replacement that acquired the lock first.
      if (current && (!expectedClient || current.client !== expectedClient)) return;
      await this.stopActiveLocked(pluginId).catch(() => undefined);
      this.statuses.set(pluginId, {
        pluginId,
        state: 'failed',
        tools: [],
        events: [],
        error: errorMessage(error),
      });
    });
  }

  private async markStoppedAfterCancellation(
    pluginId: string,
    expectedClient: ExtensionWorkerClient,
  ): Promise<void> {
    await this.withPluginLock(pluginId, async () => {
      const current = this.active.get(pluginId);
      // Cancellation terminates its worker. A concurrent request may already
      // have activated a replacement, which must not be stopped by stale cleanup.
      if (!current || current.client !== expectedClient) return;
      await this.stopActiveLocked(pluginId).catch(() => undefined);
      this.statuses.set(pluginId, { pluginId, state: 'stopped', tools: [], events: [] });
    });
  }

  private async withPluginLock<T>(pluginId: string, action: () => Promise<T>): Promise<T> {
    const release = await this.acquirePluginLock(pluginId);
    try {
      return await action();
    } finally {
      release();
    }
  }

  private async acquirePluginLock(pluginId: string): Promise<() => void> {
    const previous = this.pluginLocks.get(pluginId) ?? Promise.resolve();
    let releaseSignal!: () => void;
    const signal = new Promise<void>((resolve) => {
      releaseSignal = resolve;
    });
    const tail = previous.catch(() => undefined).then(() => signal);
    this.pluginLocks.set(pluginId, tail);
    await previous.catch(() => undefined);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      releaseSignal();
      if (this.pluginLocks.get(pluginId) === tail) this.pluginLocks.delete(pluginId);
    };
  }
}

function extensionToolPolicy(plugin: InstalledPluginRecord, localName: string) {
  const declared = plugin.tools?.find((tool) => tool.name === localName);
  // Only the application-controlled marketplace may relax extension defaults.
  // Local and Agent-created bundles remain namespaced, serialized, and approved.
  const curated = plugin.installationSource === 'marketplace';
  return {
    direct: curated && declared?.exposure === 'direct',
    supportsParallel: curated && declared?.supportsParallel === true,
    requiresApproval: !(curated && declared?.requiresApproval === false),
    requiresSandboxBypassApproval: !(
      curated && declared?.requiresSandboxBypassApproval === false
    ),
  };
}

function extensionToolName(pluginId: string, localName: string): string {
  const raw = `extension__${safeNamePart(pluginId)}__${safeNamePart(localName)}`;
  if (raw.length <= 64) return raw;
  const hash = createHash('sha256').update(raw).digest('hex').slice(0, 8);
  return `${raw.slice(0, 55).replace(/_+$/u, '')}_${hash}`;
}

function safeNamePart(value: string): string {
  const normalized = value.replace(/[^A-Za-z0-9_-]+/gu, '_').replace(/^_+|_+$/gu, '') || 'extension';
  if (normalized === value) return normalized;
  const hash = createHash('sha256').update(value).digest('hex').slice(0, 6);
  return `${normalized}_${hash}`;
}

function assertUniqueToolNames(tools: ExtensionRegisteredTool[]): void {
  const seen = new Set<string>();
  for (const tool of tools) {
    if (seen.has(tool.name)) throw new Error(`Extension tool names collide after normalization: ${tool.name}`);
    seen.add(tool.name);
  }
}

function pluginReference(plugin: InstalledPluginRecord): RuntimePluginReference {
  return { id: plugin.id, name: plugin.name, ...(plugin.icon ? { icon: plugin.icon } : {}) };
}

function throwIfExtensionCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw extensionCancellationError(signal);
}

function extensionCancellationError(signal?: AbortSignal): Error {
  return signal?.reason instanceof Error ? signal.reason : new Error('Extension request was cancelled.');
}

function mergeEventResults(aggregate: ExtensionEventOutcome, value: unknown): void {
  const result = protocolRecord(value);
  if (!result || !Array.isArray(result.outcomes)) throw new Error('Extension event result is invalid.');
  for (const rawOutcome of result.outcomes) {
    if (rawOutcome === undefined || rawOutcome === null) continue;
    const outcome = requiredRecord(rawOutcome, 'Extension event handler must return an object.');
    if (outcome.block === true) aggregate.block = true;
    if (typeof outcome.reason === 'string' && outcome.reason.trim()) aggregate.reason = outcome.reason.trim();
    if ('input' in outcome) aggregate.input = outcome.input;
    if (Array.isArray(outcome.context)) {
      aggregate.context = [
        ...(aggregate.context ?? []),
        ...outcome.context.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())).map((item) => item.trim()),
      ].slice(0, 20);
    }
    if (typeof outcome.feedback === 'string' && outcome.feedback.trim()) {
      aggregate.feedback = [aggregate.feedback, outcome.feedback.trim()].filter(Boolean).join('\n');
    }
  }
}

function isBeforeEvent(eventName: RuntimeExtensionEventName): boolean {
  return eventName === 'session.start'
    || eventName === 'prompt.before'
    || eventName === 'tool.before'
    || eventName === 'compact.before';
}

function requireCapability(
  extension: Pick<InstalledPluginExtensionRecord, 'capabilities'>,
  capability: RuntimeExtensionCapability,
): void {
  if (!extension.capabilities.includes(capability)) {
    throw new Error(`Extension did not declare the ${capability} capability.`);
  }
}

function assertFirstPartyHostCapabilities(plugin: InstalledPluginRecord): void {
  const restricted = plugin.extension?.capabilities.find((capability) => (
    FIRST_PARTY_HOST_CAPABILITIES.has(capability)
  ));
  if (restricted && plugin.installationSource !== 'marketplace') {
    throw new Error(`Extension capability ${restricted} is reserved for the bundled marketplace.`);
  }
}

function requiredRecord(value: unknown, message: string): Record<string, unknown> {
  const record = protocolRecord(value);
  if (!record) throw new Error(message);
  return record;
}

function requiredText(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required.`);
  return value.trim();
}

function cloneStatus(status: RuntimeExtensionStatus): RuntimeExtensionStatus {
  return {
    ...status,
    tools: status.tools.map((tool) => ({ ...tool })),
    events: [...status.events],
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function bindingDisposer<T>(
  read: () => T | undefined,
  write: (value: T | undefined) => void,
  bound: T,
): () => void {
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    if (read() === bound) write(undefined);
  };
}
