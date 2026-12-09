import {
  type ProviderConfigInput,
  type ProviderConfigState,
  type RuntimeAvailableModel,
} from '@setsuna-desktop/contracts';
import type {
  RendererTranslate,
} from '@setsuna-desktop/feature-core/renderer';
import type {
  SettingsViewUi,
} from '@setsuna-desktop/renderer-contracts/settings';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSettingsPageNavigation } from '@setsuna-desktop/renderer-ui';
import type { ModelProviderCatalog } from '../contracts/index.js';
import type { ModelProviderRendererHost } from './capabilities.js';
import { useModelProviderSnapshot } from './context.js';
import { copyProvider } from './provider-copy.js';
import { ProviderEditor } from './ProviderEditor.js';
import { ProviderList } from './ProviderList.js';
import {
  attachInferredCatalogProviders,
  createProvider,
} from './provider-catalog.js';
import type { ModelProviderRendererStateService } from './service.js';

const EMPTY_CATALOG: ModelProviderCatalog = Object.freeze({ providers: Object.freeze([]) as never[] });

export function ModelProviderSettingsView({
  host,
  service,
  translate,
  ui,
}: Readonly<{
  host: ModelProviderRendererHost;
  service: ModelProviderRendererStateService;
  translate: RendererTranslate;
  ui: SettingsViewUi;
}>) {
  const { path: [selectedProviderId], navigate } = useSettingsPageNavigation();
  const snapshot = useModelProviderSnapshot(service);
  const catalog = snapshot.catalog ?? EMPTY_CATALOG;
  const providers = useMemo(() => (
    snapshot.state && snapshot.catalog
      ? attachInferredCatalogProviders(snapshot.state.providers, snapshot.catalog)
      : []
  ), [snapshot.catalog, snapshot.state]);
  const activeProviderId = snapshot.state?.activeProviderId;
  const [apiKeys, setApiKeys] = useState<Record<string, string>>(() => service.draftApiKeys());
  const [operationError, setOperationError] = useState('');
  const [discoveringProviderId, setDiscoveringProviderId] = useState<string>();
  const discoveryRequest = useRef<AbortController>();
  const providersRef = useRef(providers);
  const apiKeysRef = useRef(apiKeys);
  providersRef.current = providers;
  apiKeysRef.current = apiKeys;

  useEffect(() => {
    setOperationError('');
    setDiscoveringProviderId(undefined);
    return () => {
      // Sync belongs to the open provider detail. Closing it also discards late responses.
      discoveryRequest.current?.abort();
      discoveryRequest.current = undefined;
    };
  }, [selectedProviderId]);

  useEffect(() => () => service.flushScheduledSave(), [service]);

  const selectedProvider = providers.find((provider) => provider.id === selectedProviderId);
  const selectedCatalogProviderId = selectedProvider?.catalogProviderId;
  useEffect(() => {
    if (!selectedCatalogProviderId || !selectedProviderId) return;
    void service.refreshCatalog({ catalogProviderId: selectedCatalogProviderId, providerId: selectedProviderId });
  }, [selectedCatalogProviderId, selectedProviderId, service]);

  const stageProviders = (
    nextProviders: ProviderConfigState[],
    nextApiKeys = apiKeys,
    nextActiveProviderId = activeProviderId,
  ) => {
    service.stage({
      ...(nextActiveProviderId ? { activeProviderId: nextActiveProviderId } : {}),
      providers: nextProviders.map((provider) => providerInput(provider, nextApiKeys[provider.id])),
    }, {
      ...(nextActiveProviderId ? { activeProviderId: nextActiveProviderId } : {}),
      providers: nextProviders,
    });
    setOperationError('');
  };
  const replaceProvider = (nextProvider: ProviderConfigState) => {
    stageProviders(providers.map((provider) => provider.id === nextProvider.id ? nextProvider : provider));
  };
  const addProvider = () => {
    const provider = createProvider(catalog);
    stageProviders([...providers, provider], apiKeys, activeProviderId ?? provider.id);
    navigate([provider.id]);
  };
  const removeProvider = () => {
    if (!selectedProvider || providers.length <= 1) return;
    const next = providers.filter((provider) => provider.id !== selectedProvider.id);
    const nextSelectedId = next[0]?.id;
    const nextActiveProviderId = activeProviderId === selectedProvider.id
      ? next.find((provider) => provider.enabled)?.id ?? nextSelectedId
      : activeProviderId;
    const nextApiKeys = Object.fromEntries(Object.entries(apiKeys).filter(([id]) => id !== selectedProvider.id));
    setApiKeys(nextApiKeys);
    stageProviders(next, nextApiKeys, nextActiveProviderId);
    navigate([]);
  };
  const discoverModels = async (): Promise<RuntimeAvailableModel[] | undefined> => {
    if (!selectedProvider) return undefined;
    discoveryRequest.current?.abort();
    const request = new AbortController();
    discoveryRequest.current = request;
    const input = {
      providerId: selectedProvider.id,
      catalogProviderId: selectedProvider.catalogProviderId ?? null,
      provider: selectedProvider.provider,
      baseUrl: selectedProvider.baseUrl,
      proxyRoute: selectedProvider.proxyRoute,
      requestHeaders: selectedProvider.requestHeaders ?? null,
      apiKey: apiKeys[selectedProvider.id] || undefined,
      ...(!apiKeys[selectedProvider.id]?.trim() && !selectedProvider.apiKeySet ? { clearApiKey: true } : {}),
    } satisfies ProviderConfigDiscoveryInput;
    const isCurrent = () => {
      const currentProvider = providersRef.current.find((provider) => provider.id === input.providerId);
      return !request.signal.aborted && currentProvider
        && matchesDiscoveryInput(currentProvider, apiKeysRef.current[currentProvider.id], input);
    };
    setOperationError('');
    setDiscoveringProviderId(selectedProvider.id);
    try {
      const result = await service.discover(input, { signal: request.signal });
      return isCurrent() ? result.models : undefined;
    } catch (error) {
      if (isCurrent()) setOperationError(translate('feature.modelProvider.discoveryFailed', { message: errorMessage(error) }));
      return undefined;
    } finally {
      if (discoveryRequest.current === request) {
        discoveryRequest.current = undefined;
        setDiscoveringProviderId(undefined);
      }
    }
  };

  const initialStatus = !snapshot.state && (snapshot.loading ? translate('feature.modelProvider.loading') : snapshot.error);
  return (
    <ui.Section className="model-provider-settings" featureId="model-provider">
      {operationError ? <ui.Toast message={operationError} tone="error" /> : null}
      {snapshot.catalogError ? (
        <ui.Toast message={translate('feature.modelProvider.catalogRefreshFailed', { message: snapshot.catalogError })} tone="error" />
      ) : null}
      {initialStatus ? (
        <ui.PageLayout title={translate('feature.modelProvider.title')}>
          <ui.EmptyState title={initialStatus} />
        </ui.PageLayout>
      ) : selectedProvider ? (
        <ProviderEditor
          key={selectedProvider.id}
          apiKey={apiKeys[selectedProvider.id] ?? ''}
          canDelete={providers.length > 1}
          catalog={catalog}
          discovering={discoveringProviderId === selectedProvider.id}
          refreshingCatalog={snapshot.refreshingCatalogProviderId === selectedCatalogProviderId}
          host={host}
          provider={selectedProvider}
          proxyServers={snapshot.proxyServers}
          translate={translate}
          ui={ui}
          onBack={() => navigate([])}
          onApiKeyChange={(value) => {
            const nextApiKeys = { ...apiKeys, [selectedProvider.id]: value };
            setApiKeys(nextApiKeys);
            stageProviders(providers, nextApiKeys);
          }}
          onClearApiKey={() => {
            const nextApiKeys = { ...apiKeys, [selectedProvider.id]: '' };
            setApiKeys(nextApiKeys);
            stageProviders(providers.map((provider) => provider.id === selectedProvider.id
              ? { ...provider, apiKeySet: false, apiKeyPreview: '' }
              : provider), nextApiKeys);
          }}
          onChange={replaceProvider}
          onCopyApiKey={() => service.copyApiKey({
            providerId: selectedProvider.id,
            apiKey: apiKeys[selectedProvider.id],
          })}
          onDuplicate={() => {
            const copy = copyProvider(selectedProvider, translate('feature.modelProvider.copyName', { name: selectedProvider.name }));
            stageProviders([...providers, copy]);
            navigate([copy.id]);
          }}
          onDelete={removeProvider}
          onDiscover={discoverModels}
          onTestConnection={async (input, signal) => { await service.discover(input, { signal }); }}
          onRefreshCatalog={() => {
            if (selectedCatalogProviderId) void service.refreshCatalog({
              catalogProviderId: selectedCatalogProviderId, providerId: selectedProvider.id, force: true,
            });
          }}
        />
      ) : (
        <ProviderList
          host={host}
          providers={providers}
          translate={translate}
          ui={ui}
          onAdd={addProvider}
          onReorder={stageProviders}
          onSelect={(providerId) => navigate([providerId])}
        />
      )}
    </ui.Section>
  );
}

function providerInput(provider: ProviderConfigState, apiKey: string | undefined): ProviderConfigInput {
  return {
    id: provider.id,
    name: provider.name,
    catalogProviderId: provider.catalogProviderId ?? null,
    provider: provider.provider,
    baseUrl: provider.baseUrl,
    enabled: provider.enabled,
    icon: provider.icon ?? null,
    proxyRoute: provider.proxyRoute,
    requestHeaders: provider.requestHeaders ?? null,
    supportsDeveloperRole: provider.supportsDeveloperRole ?? null,
    ...(apiKey?.trim() ? { apiKey: apiKey.trim() } : provider.apiKeySet ? {} : { clearApiKey: true }),
    models: provider.models,
  };
}

type ProviderConfigDiscoveryInput = Readonly<{
  providerId: string;
  catalogProviderId: string | null;
  provider: ProviderConfigState['provider'];
  baseUrl: string;
  proxyRoute: ProviderConfigState['proxyRoute'];
  requestHeaders: ProviderConfigState['requestHeaders'] | null;
  apiKey: string | undefined;
  clearApiKey?: boolean;
}>;

function matchesDiscoveryInput(
  provider: ProviderConfigState,
  apiKey: string | undefined,
  input: ProviderConfigDiscoveryInput,
): boolean {
  return provider.id === input.providerId
    && (provider.catalogProviderId ?? null) === input.catalogProviderId
    && provider.provider === input.provider
    && provider.baseUrl === input.baseUrl
    && (apiKey || undefined) === input.apiKey
    && (!apiKey?.trim() && !provider.apiKeySet) === Boolean(input.clearApiKey)
    && JSON.stringify(provider.requestHeaders ?? null) === JSON.stringify(input.requestHeaders)
    && JSON.stringify(provider.proxyRoute ?? null) === JSON.stringify(input.proxyRoute ?? null);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
