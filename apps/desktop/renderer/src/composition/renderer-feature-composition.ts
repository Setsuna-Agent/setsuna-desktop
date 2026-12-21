import { answerRendererService, interactiveAnswerRendererFeature } from '@setsuna-desktop/feature-interactive-answer/renderer';
import { pullRequestsRendererFeature, pullRequestsRendererHostCapability } from '@setsuna-desktop/feature-pull-requests/renderer';
import { threadPullRequestsStateCapability } from '@setsuna-desktop/feature-pull-requests/contracts';
import { automationClientCapability, automationRendererFeature, automationRendererHostCapability } from '@setsuna-desktop/feature-automation/renderer';
import { AutomationModelPicker } from './automation/AutomationModelPicker.js';
import { assistantsRendererFeature, assistantsRendererServiceCapability } from '@setsuna-desktop/feature-assistants/renderer';
import { PullRequestsFeatureBoundary } from './PullRequestsFeatureBoundary.js';
import {
  completeFeatureHostActivation,
  defineRendererFeatureHost,
  rendererFeatureEventFeedCapability,
  rendererFeatureOperationTransportCapability,
  type RendererFeatureComposition,
  type ComposedRendererMessages,
} from '@setsuna-desktop/feature-core/renderer';
import {
  optionalCapability,
  provideHostCapability,
  requiredCapability,
} from '@setsuna-desktop/feature-core/capability';
import {
  artifactRendererHostCapability,
  type ArtifactRendererHost,
} from '@setsuna-desktop/feature-artifact/contracts';
import { approvalReviewRendererFeature } from '@setsuna-desktop/feature-approval-review/renderer';
import { artifactRendererFeature } from '@setsuna-desktop/feature-artifact/renderer';
import { designAssetsCapability, designClientCapability, designRendererFeature } from '@setsuna-desktop/feature-design/renderer';
import { computerBridgeCapability } from '@setsuna-desktop/feature-computer-use/contracts';
import { computerRendererFeature } from '@setsuna-desktop/feature-computer-use/renderer';
import { browserRendererFeature, browserRendererHostCapability } from '@setsuna-desktop/feature-browser/renderer';
import {
  collaborationRendererStateCapability,
  createNoopCollaborationRendererStateService,
} from '@setsuna-desktop/feature-collaboration/contracts';
import { collaborationRendererFeature } from '@setsuna-desktop/feature-collaboration/renderer';
import {
  conversationDebugRendererFeature,
  conversationDebugRendererStateCapability,
  createNoopConversationDebugRendererService,
} from '@setsuna-desktop/feature-conversation-debug/renderer';
import { imageGenerationRendererAssetsCapability } from '@setsuna-desktop/feature-image-generation/contracts';
import { imageGenerationRendererFeature } from '@setsuna-desktop/feature-image-generation/renderer';
import { goalRendererFeature } from '@setsuna-desktop/feature-goal/renderer';
import { memoryRendererFeature } from '@setsuna-desktop/feature-memory/renderer';
import { threadTitleGenerationRendererFeature } from '@setsuna-desktop/feature-thread-title-generation/renderer';
import { mcpRendererFeature } from '@setsuna-desktop/feature-mcp/renderer';
import { mcpRendererHostCapability } from '@setsuna-desktop/feature-mcp/contracts';
import {
  modelProviderRendererFeature,
  modelProviderRendererHostCapability,
  modelProviderRendererStateCapability,
} from '@setsuna-desktop/feature-model-provider/renderer';
import {
  pluginManagementRendererHostCapability,
  pluginManagementRendererServiceCapability,
} from '@setsuna-desktop/feature-plugin-management/contracts';
import { pluginManagementRendererFeature } from '@setsuna-desktop/feature-plugin-management/renderer';
import { reviewRendererServiceCapability } from '@setsuna-desktop/feature-review/contracts';
import { reviewRendererFeature } from '@setsuna-desktop/feature-review/renderer';
import { runtimeActivityRendererServiceCapability } from '@setsuna-desktop/feature-runtime-activity/contracts';
import { runtimeActivityRendererFeature } from '@setsuna-desktop/feature-runtime-activity/renderer';
import {
  createNoopSideConversationRendererService,
  sideConversationRendererHostCapability,
  sideConversationRendererServiceCapability,
} from '@setsuna-desktop/feature-side-conversation/contracts';
import { sideConversationRendererFeature } from '@setsuna-desktop/feature-side-conversation/renderer';
import { skillsRendererServiceCapability } from '@setsuna-desktop/feature-skills/contracts';
import { skillsRendererFeature, skillsRendererHostCapability } from '@setsuna-desktop/feature-skills/renderer';
import {
  networkProxyRendererFeature,
  networkProxyRendererHostCapability,
  networkProxyRendererStateCapability,
} from '@setsuna-desktop/feature-network-proxy/renderer';
import { terminalRendererFeature } from '@setsuna-desktop/feature-terminal/renderer';
import {
  uiCardRendererFeature,
  uiCardRendererHostCapability,
} from '@setsuna-desktop/feature-ui-card/renderer';
import {
  createNoopUsageRendererStateService,
  usageRendererStateCapability,
} from '@setsuna-desktop/feature-usage/contracts';
import {
  usageRendererFeature,
  usageRendererHostCapability,
} from '@setsuna-desktop/feature-usage/renderer';
import {
  updaterRendererFeature,
  updaterRendererHostCapability,
} from '@setsuna-desktop/feature-updater/renderer';
import { visionRecognitionRendererFeature } from '@setsuna-desktop/feature-vision-recognition/renderer';
import { workspaceDependenciesRendererFeature } from '@setsuna-desktop/feature-workspace-dependencies/renderer';
import { workspaceAppsRendererFeature } from '@setsuna-desktop/feature-workspace-apps/renderer';
import { diagnosticsRendererFeature, diagnosticsRendererHostCapability } from '@setsuna-desktop/feature-diagnostics/renderer';
import { appReadySlot } from '@setsuna-desktop/renderer-contracts/shell';
import { chatToolResultResolverSlot } from '@setsuna-desktop/renderer-contracts/chat';
import { capabilitiesRefreshCoordinatorCapability } from '@setsuna-desktop/renderer-contracts/capabilities';
import {
  windowsSandboxRendererFeature,
  windowsSandboxRendererHostCapability,
} from '@setsuna-desktop/feature-windows-sandbox/renderer';
import { createDesktopFeatureOperationTransport } from './desktop-feature-operation-transport.js';
import { createDesktopRuntimeClient } from '../services/runtime-client/client.js';
import { createDesignAssets } from './design/design-assets.js';
import { createSideConversationHost } from './SideConversationFeatureBoundary.js';
import { RendererFeatureEventHub } from './renderer-feature-event-hub.js';
import { usageRendererHost } from './UsageFeatureBoundary.js';
import { modelProviderRendererHost } from './ModelProviderFeatureBoundary.js';
import { hostMessages } from '../shared/i18n/messages.js';
import type { AppLocale } from '../shared/i18n/I18nProvider.js';
import {
  createRendererPluginRuntime,
  type RendererPluginRuntime,
} from '../kernel/renderer-plugins/runtime.js';
import { createRendererLayoutPreferenceStore } from '../kernel/renderer-plugins/layout-preferences.js';
import { activateBuiltinRendererPlugins } from './builtin-renderer-plugins.js';
import type { BuiltinRendererFeatureServices } from './BuiltinRendererFeatureServicesBoundary.js';
import { activateDeclarativePluginUiGateway } from '../kernel/declarative-plugin-ui/gateway.js';
import { createCapabilitiesRefreshCoordinator } from './capabilities-refresh-coordinator.js';
import { SandboxedUiFrame } from '../kernel/sandboxed-plugin-ui/SandboxedUiFrame.js';

const rendererFeatures = defineRendererFeatureHost({
  required: [
    artifactRendererFeature,
    browserRendererFeature,
    computerRendererFeature,
    mcpRendererFeature,
    modelProviderRendererFeature,
    networkProxyRendererFeature,
    pluginManagementRendererFeature,
    reviewRendererFeature,
    runtimeActivityRendererFeature,
    skillsRendererFeature,
    terminalRendererFeature,
    uiCardRendererFeature,
    updaterRendererFeature,
    windowsSandboxRendererFeature,
    workspaceAppsRendererFeature,
  ],
  optional: [
    diagnosticsRendererFeature,
    automationRendererFeature,
    assistantsRendererFeature,
    pullRequestsRendererFeature,
    interactiveAnswerRendererFeature,
    approvalReviewRendererFeature,
    collaborationRendererFeature,
    conversationDebugRendererFeature,
    designRendererFeature,
    imageGenerationRendererFeature,
    goalRendererFeature,
    memoryRendererFeature,
    sideConversationRendererFeature,
    threadTitleGenerationRendererFeature,
    usageRendererFeature,
    visionRecognitionRendererFeature,
    workspaceDependenciesRendererFeature,
  ],
});

export type ActiveRendererFeatures = Readonly<{
  composition: RendererFeatureComposition;
  events: RendererFeatureEventHub;
  messages: ComposedRendererMessages<AppLocale>;
  rendererPlugins: RendererPluginRuntime;
  services: BuiltinRendererFeatureServices;
}>;

export async function activateBuiltinRendererFeatures(): Promise<ActiveRendererFeatures> {
  const runtime = window.setsunaDesktop?.runtime;
  const desktop = window.setsunaDesktop?.desktop;
  if (!runtime || !desktop) throw new Error('Desktop Feature bridge is unavailable.');
  const runtimeClient = createDesktopRuntimeClient();
  const events = new RendererFeatureEventHub();
  const capabilitiesRefresh = createCapabilitiesRefreshCoordinator();
  const layoutPreferenceStore = createRendererLayoutPreferenceStore(window.localStorage);
  const layoutPreferenceLoad = layoutPreferenceStore.load();
  if (layoutPreferenceLoad.issues.length) {
    console.warn('[RendererPluginRuntime] Ignored invalid saved layout preferences.');
  }
  const rendererPlugins = createRendererPluginRuntime({
    initialPreferences: layoutPreferenceLoad.preferences,
  });
  const activated = await rendererFeatures.activate({
      createUiRegistrar: (owner, track) => rendererPlugins.createRegistrar(owner, track),
      hostMessages,
      hostCapabilities: [
      ...(window.setsunaDesktop?.diagnostics ? [
        provideHostCapability(diagnosticsRendererHostCapability, window.setsunaDesktop.diagnostics),
      ] : []),
      provideHostCapability(computerBridgeCapability, window.setsunaDesktop?.computerUse ?? {
        status: async () => ({ active: false }), stop: async () => undefined,
        preview: async () => ({ active: false, frame: null }),
        settings: async () => { throw new Error('Desktop control settings are unavailable.'); },
        setEnabled: async () => { throw new Error('Desktop control settings are unavailable.'); },
        requestPermission: async () => { throw new Error('Desktop control settings are unavailable.'); },
      }),
      provideHostCapability(pullRequestsRendererHostCapability, PullRequestsFeatureBoundary),
      provideHostCapability(
        capabilitiesRefreshCoordinatorCapability,
        capabilitiesRefresh,
      ),
      provideHostCapability(
        artifactRendererHostCapability,
        Object.freeze({
          platform: desktop.platform,
          startFileDrag: typeof desktop.startFileDrag === 'function'
            ? (input) => desktop.startFileDrag(input)
            : null,
          createWorkspaceFilePreview: typeof desktop.createWorkspaceFilePreview === 'function'
            ? (workspaceRoot, filePath) => desktop.createWorkspaceFilePreview(workspaceRoot, filePath)
            : null,
          openWorkspaceFile: typeof desktop.openWorkspaceFile === 'function'
            ? (workspaceRoot, filePath) => desktop.openWorkspaceFile(workspaceRoot, filePath)
            : null,
          revealWorkspaceFile: typeof desktop.revealWorkspaceFile === 'function'
            ? (workspaceRoot, filePath) => desktop.revealWorkspaceFile(workspaceRoot, filePath)
            : null,
        } satisfies ArtifactRendererHost),
      ),
      provideHostCapability(
        automationRendererHostCapability,
        Object.freeze({ ModelPicker: AutomationModelPicker }),
      ),
      provideHostCapability(
        modelProviderRendererHostCapability,
        Object.freeze({
          ...modelProviderRendererHost,
          networkProxyBridge: window.setsunaDesktop?.networkProxy ?? null,
        }),
      ),
      provideHostCapability(
        rendererFeatureOperationTransportCapability,
        createDesktopFeatureOperationTransport(runtime),
      ),
      provideHostCapability(designAssetsCapability, createDesignAssets(runtimeClient, desktop,
        () => window.setsunaDesktop?.windowControls?.executeTextEdit?.('paste') ?? Promise.resolve(false))),
      provideHostCapability(
        rendererFeatureEventFeedCapability,
        events,
      ),
      provideHostCapability(
        sideConversationRendererHostCapability,
        createSideConversationHost(runtimeClient, window.setsunaDesktop?.browser),
      ),
      provideHostCapability(
        imageGenerationRendererAssetsCapability,
        Object.freeze({
          read: (assetId: string) => desktop.readImageAsset(assetId),
          copy: (input: { assetId: string; name: string }) => desktop.copyImageToClipboard(input),
          reveal: (input: { assetId: string; name: string }) => desktop.revealImageInFolder(input),
        }),
      ),
      provideHostCapability(
        networkProxyRendererHostCapability,
        Object.freeze({ bridge: window.setsunaDesktop?.networkProxy ?? null }),
      ),
      provideHostCapability(browserRendererHostCapability, Object.freeze({ bridge: window.setsunaDesktop?.browser ?? null })),
      provideHostCapability(skillsRendererHostCapability, Object.freeze({
        platform: window.setsunaDesktop?.desktop.platform ?? 'browser',
        revealFile: async (filePath: string) => {
          const desktop = window.setsunaDesktop?.desktop;
          if (!desktop) throw new Error('Desktop file actions are unavailable.');
          const result = await desktop.revealPath(filePath);
          if (!result.ok) throw new Error(result.error);
        },
      })),
      provideHostCapability(
        pluginManagementRendererHostCapability,
        Object.freeze({
          bridge: window.setsunaDesktop?.plugins ?? null,
          openExternal: (url: string) => window.setsunaDesktop?.links.openExternal(url)
            ?? Promise.resolve(false),
        }),
      ),
      provideHostCapability(
        mcpRendererHostCapability,
        Object.freeze({
          openExternal: (url: string) => window.setsunaDesktop?.links.openExternal(url)
            ?? Promise.resolve(false),
        }),
      ),
      provideHostCapability(
        uiCardRendererHostCapability,
        Object.freeze({ SandboxedUiFrame }),
      ),
      provideHostCapability(
        updaterRendererHostCapability,
        Object.freeze({
          bridge: window.setsunaDesktop?.updater ?? null,
          platform: desktop.platform,
          openExternal: (url: string) => window.setsunaDesktop?.links.openExternal(url)
            ?? Promise.resolve(false),
        }),
      ),
      provideHostCapability(usageRendererHostCapability, usageRendererHost),
      provideHostCapability(
        windowsSandboxRendererHostCapability,
        Object.freeze({
          bridge: window.setsunaDesktop?.windowsSandbox ?? null,
          platform: desktop.platform,
        }),
      ),
      ],
    }).catch(async (error: unknown) => {
    await rendererPlugins.dispose();
    throw error;
  });
  const { composition, messages } = activated;
  return completeFeatureHostActivation(composition, async (host) => {
    rendererPlugins.declareRoot(
      Object.freeze({ pluginId: 'core.renderer-kernel', scopeId: 'host:kernel' }),
      Object.freeze({ slot: appReadySlot, required: true }),
    );
    rendererPlugins.declareRoot(
      Object.freeze({ pluginId: 'core.chat-host', scopeId: 'host:chat' }),
      Object.freeze({
        slot: chatToolResultResolverSlot,
        fallback: Object.freeze({ resolve: () => null }),
      }),
    );
    let disposeBuiltinPlugins: Awaited<ReturnType<typeof activateBuiltinRendererPlugins>>;
    try {
      disposeBuiltinPlugins = await activateBuiltinRendererPlugins(rendererPlugins);
    } catch (error) {
      await rendererPlugins.dispose();
      throw error;
    }
    host.add(async () => {
      await rendererPlugins.dispose();
      await disposeBuiltinPlugins();
    });
    rendererPlugins.commitInitial();
    const dependencies = host.composition.resolveHostDependencies({
      automation: optionalCapability(automationClientCapability, () => null),
      assistants: optionalCapability(assistantsRendererServiceCapability, () => null),
      design: optionalCapability(designClientCapability, () => null),
      answers: optionalCapability(answerRendererService, () => null),
      pullRequests: optionalCapability(threadPullRequestsStateCapability, () => null),
      collaboration: optionalCapability(
        collaborationRendererStateCapability,
        createNoopCollaborationRendererStateService,
      ),
      conversationDebug: optionalCapability(
        conversationDebugRendererStateCapability,
        createNoopConversationDebugRendererService,
      ),
      networkProxy: requiredCapability(networkProxyRendererStateCapability),
      modelProvider: requiredCapability(modelProviderRendererStateCapability),
      pluginManagement: requiredCapability(pluginManagementRendererServiceCapability),
      runtimeActivity: requiredCapability(runtimeActivityRendererServiceCapability),
      review: requiredCapability(reviewRendererServiceCapability),
      sideConversation: optionalCapability(
        sideConversationRendererServiceCapability,
        createNoopSideConversationRendererService,
      ),
      skills: requiredCapability(skillsRendererServiceCapability),
      usage: optionalCapability(
        usageRendererStateCapability,
        createNoopUsageRendererStateService,
      ),
    });
    try {
      const disposeDeclarativePluginUi = activateDeclarativePluginUiGateway(
        rendererPlugins,
        dependencies.pluginManagement,
        capabilitiesRefresh,
      );
      host.add(disposeDeclarativePluginUi);
    } catch {
      console.warn('[DeclarativePluginUi] Gateway activation failed; third-party UI was isolated.');
    }
    return Object.freeze({
      composition: host.composition,
      events,
      messages,
      rendererPlugins,
      services: Object.freeze({ ...dependencies, capabilitiesRefresh }),
    });
  });
}
