import type { FeatureOperationTransport } from '@setsuna-desktop/feature-core/operation';
import {
  requestInstalledPluginRuntimeApi,
  deleteStandalonePluginHook,
  installMarketplacePlugin,
  readInstalledPlugins,
  readInstalledPluginItem,
  copyInstalledPluginSecret,
  readInstalledPluginRendererUiState,
  readInstalledPluginRendererUiData,
  readInstalledPluginRendererUiDocument,
  readPluginExtensionStatuses,
  readMarketplacePluginItem,
  readPluginManagementSnapshot,
  readPluginConnectorStatuses,
  refreshPluginMarketplace,
  readPluginHooks,
  removeInstalledPlugin,
  runInstalledPluginRendererUiAction,
  setPluginHookState,
  setInstalledPluginExtensionTrust,
  updateMarketplacePlugin,
  type PluginManagementExtensionTrustInput,
  type PluginManagementHookQuery,
  type PluginManagementHookStateInput,
  type PluginManagementHookTarget,
  type PluginManagementItemTarget,
  type PluginManagementPluginTarget,
  type PluginSecretTarget,
} from '../contracts/index.js';
import type {
  RuntimePluginUiRuntimeRequest,
  RuntimePluginUiActionInput,
  RuntimePluginUiStateInput,
  RuntimePluginUiDataInput,
  RuntimePluginUiDocumentReadInput,
} from '@setsuna-desktop/contracts';

export function createPluginManagementClient(transport: FeatureOperationTransport) {
  return Object.freeze({
    copySecret: (input: PluginSecretTarget, options?: Readonly<{ signal?: AbortSignal }>) => (
      transport.call(copyInstalledPluginSecret, input, options)
    ),
    requestRuntimeApi: (input: RuntimePluginUiRuntimeRequest, options?: Readonly<{ signal?: AbortSignal }>) => (
      transport.call(requestInstalledPluginRuntimeApi, input, options)
    ),
    readConnectorStatuses: (input: PluginManagementPluginTarget, options?: Readonly<{ signal?: AbortSignal }>) => (
      transport.call(readPluginConnectorStatuses, input, options)
    ),
    deleteStandaloneHook: (
      input: PluginManagementHookTarget,
      options?: Readonly<{ signal?: AbortSignal }>,
    ) => transport.call(deleteStandalonePluginHook, input, options),
    getInstalledItem: (input: PluginManagementItemTarget, options?: Readonly<{ signal?: AbortSignal }>) => (
      transport.call(readInstalledPluginItem, input, options)
    ),
    getMarketplaceItem: (input: PluginManagementItemTarget, options?: Readonly<{ signal?: AbortSignal }>) => (
      transport.call(readMarketplacePluginItem, input, options)
    ),
    installMarketplace: (input: PluginManagementPluginTarget, options?: Readonly<{ signal?: AbortSignal }>) => (
      transport.call(installMarketplacePlugin, input, options)
    ),
    readInstalled: (options?: Readonly<{ signal?: AbortSignal }>) => (
      transport.call(readInstalledPlugins, undefined, options)
    ),
    readRendererUiState: (
      input: RuntimePluginUiStateInput,
      options?: Readonly<{ signal?: AbortSignal }>,
    ) => transport.call(readInstalledPluginRendererUiState, input, options),
    readRendererUiData: (
      input: RuntimePluginUiDataInput,
      options?: Readonly<{ signal?: AbortSignal }>,
    ) => transport.call(readInstalledPluginRendererUiData, input, options),
    readRendererUiDocument: (
      input: RuntimePluginUiDocumentReadInput,
      options?: Readonly<{ signal?: AbortSignal }>,
    ) => transport.call(readInstalledPluginRendererUiDocument, input, options),
    readHooks: (input: PluginManagementHookQuery, options?: Readonly<{ signal?: AbortSignal }>) => (
      transport.call(readPluginHooks, input, options)
    ),
    readExtensions: (options?: Readonly<{ signal?: AbortSignal }>) => (
      transport.call(readPluginExtensionStatuses, undefined, options)
    ),
    readSnapshot: (options?: Readonly<{ signal?: AbortSignal }>) => (
      transport.call(readPluginManagementSnapshot, undefined, options)
    ),
    refreshMarketplace: (options?: Readonly<{ signal?: AbortSignal }>) => (
      transport.call(refreshPluginMarketplace, undefined, options)
    ),
    remove: (input: PluginManagementPluginTarget, options?: Readonly<{ signal?: AbortSignal }>) => (
      transport.call(removeInstalledPlugin, input, options)
    ),
    runRendererUiAction: (
      input: RuntimePluginUiActionInput,
      options?: Readonly<{ signal?: AbortSignal }>,
    ) => transport.call(runInstalledPluginRendererUiAction, input, options),
    setExtensionTrust: (
      input: PluginManagementExtensionTrustInput,
      options?: Readonly<{ signal?: AbortSignal }>,
    ) => transport.call(setInstalledPluginExtensionTrust, input, options),
    setHookState: (
      input: PluginManagementHookStateInput,
      options?: Readonly<{ signal?: AbortSignal }>,
    ) => transport.call(setPluginHookState, input, options),
    updateMarketplace: (input: PluginManagementPluginTarget, options?: Readonly<{ signal?: AbortSignal }>) => (
      transport.call(updateMarketplacePlugin, input, options)
    ),
  });
}

export type PluginManagementClient = ReturnType<typeof createPluginManagementClient>;
