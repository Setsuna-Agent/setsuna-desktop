import type {
  DesktopNetworkProxyRoute,
  DesktopNetworkProxyServerState,
  ModelProviderKind,
  ProviderConfigState,
} from '@setsuna-desktop/contracts';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import type { SettingsViewUi } from '@setsuna-desktop/renderer-contracts/settings';
import { SettingsDisclosure } from '@setsuna-desktop/renderer-ui';
import { LoaderCircle, PlugZap, Settings } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { ModelProviderCatalog } from '../contracts/index.js';
import type { ModelProviderRendererHost } from './capabilities.js';
import { ProviderApiKeyField } from './ProviderApiKeyField.js';
import { ProviderRequestHeadersField } from './ProviderRequestHeadersField.js';
import { ProviderVendorPicker } from './ProviderVendorPicker.js';
import { useProviderConnectionTest, type ProviderConnectionTester } from './useProviderConnectionTest.js';
import {
  catalogPlanForConfig,
  catalogProviderForConfig,
  detachCatalogProvider,
  selectCatalogPlan,
  selectCatalogProvider,
} from './provider-catalog.js';

export function ProviderConnection({
  BrandIcon,
  apiKey,
  catalog,
  onApiKeyChange,
  onClearApiKey,
  onCopyApiKey,
  onChange,
  onTestConnection,
  provider,
  providerIcon,
  proxyServers,
  translate,
  ui,
}: Readonly<{
  BrandIcon: ModelProviderRendererHost['BrandIcon'];
  apiKey: string;
  catalog: ModelProviderCatalog;
  onApiKeyChange(value: string): void;
  onClearApiKey(): void;
  onCopyApiKey(): Promise<void>;
  onChange(provider: ProviderConfigState): void;
  onTestConnection: ProviderConnectionTester;
  provider: ProviderConfigState;
  providerIcon: ReactNode;
  proxyServers: readonly DesktopNetworkProxyServerState[];
  translate: RendererTranslate;
  ui: SettingsViewUi;
}>) {
  const catalogProvider = catalogProviderForConfig(provider, catalog);
  const plan = catalogPlanForConfig(provider, catalogProvider);
  const custom = !catalogProvider;
  const [headersValid, setHeadersValid] = useState(true);
  const { testing, result, runTest } = useProviderConnectionTest(provider, apiKey, onTestConnection);
  const nameLabel = translate('feature.modelProvider.name');
  const planLabel = translate('feature.modelProvider.plan');
  const protocolLabel = translate('feature.modelProvider.protocol');
  const baseUrlLabel = translate('feature.modelProvider.baseUrl');
  const developerRoleLabel = translate('feature.modelProvider.developerRole');
  const proxyLabel = translate('feature.modelProvider.proxy');
  const baseUrlField = (
    <ui.Row label={baseUrlLabel}>
      <ui.TextField aria-label={baseUrlLabel} value={provider.baseUrl}
        onChange={(event) => onChange({ ...provider, baseUrl: event.target.value })} />
    </ui.Row>
  );
  return (
    <>
      <ui.Group
        className="model-provider-settings__connection"
        title={translate('feature.modelProvider.connection')}
        action={(
          <ui.Button
            disabled={testing || !headersValid || !provider.baseUrl.trim()}
            icon={testing ? <LoaderCircle className="is-spinning" size={14} /> : <PlugZap size={14} />}
            onClick={() => void runTest()}
          >
            {translate(testing ? 'feature.modelProvider.testingConnection' : 'feature.modelProvider.testConnection')}
          </ui.Button>
        )}
      >
        <ui.Toggle checked={provider.enabled} description={null} label={translate('feature.modelProvider.enabled')}
          onChange={(enabled) => onChange({ ...provider, enabled })} />
        <ui.Row label={nameLabel}>
          <div className="model-provider-settings__provider-name-input">
            {providerIcon}
            <ui.TextField aria-label={nameLabel} value={provider.name}
              onChange={(event) => onChange({ ...provider, name: event.target.value })} />
          </div>
        </ui.Row>
        <ui.Row label={translate('feature.modelProvider.vendor')}>
          <ProviderVendorPicker BrandIcon={BrandIcon} providers={catalog.providers} selected={catalogProvider}
            translate={translate}
            onChange={(next) => onChange(next ? selectCatalogProvider(provider, next) : detachCatalogProvider(provider))} />
        </ui.Row>
        {catalogProvider && catalogProvider.plans.length > 1 ? (
          <ui.Row label={planLabel}>
            <ui.SelectField aria-label={planLabel} value={plan?.id ?? ''} onValueChange={(value) => {
              const next = catalogProvider.plans.find((candidate) => candidate.id === value);
              if (next) onChange(selectCatalogPlan(provider, next, plan));
            }}>
              {catalogProvider.plans.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>{candidate.name}</option>
              ))}
            </ui.SelectField>
          </ui.Row>
        ) : null}
        {custom ? (
          <>
            <ui.Row label={protocolLabel}>
              <ui.SelectField aria-label={protocolLabel} value={provider.provider}
                onValueChange={(value) => onChange({ ...provider, provider: providerKind(value) })}>
                <option value="openai-compatible">OpenAI Chat Completions</option>
                <option value="openai-responses">OpenAI Responses</option>
                <option value="anthropic">Anthropic Messages</option>
              </ui.SelectField>
            </ui.Row>
            {baseUrlField}
          </>
        ) : null}
        <ProviderApiKeyField apiKey={apiKey} apiKeyPreview={provider.apiKeyPreview} apiKeySet={provider.apiKeySet}
          translate={translate} ui={ui} onChange={onApiKeyChange} onClear={onClearApiKey} onCopy={onCopyApiKey} />
      </ui.Group>
      <SettingsDisclosure title={translate('feature.modelProvider.advanced')} icon={<Settings size={16} />}>
        <ui.Group className="model-provider-settings__connection">
          {!custom ? (
            <>
              <ui.Row label={protocolLabel}>
                <ui.TextField aria-label={protocolLabel} disabled value={plan?.name ?? ''} />
              </ui.Row>
              {baseUrlField}
            </>
          ) : null}
          {provider.provider === 'openai-compatible' ? (
            <ui.Row label={developerRoleLabel}>
              <ui.SelectField
                aria-label={developerRoleLabel}
                value={provider.supportsDeveloperRole === undefined ? 'auto' : String(provider.supportsDeveloperRole)}
                onValueChange={(value) => onChange({
                  ...provider,
                  supportsDeveloperRole: value === 'auto' ? undefined : value === 'true',
                })}
              >
                <option value="auto">{translate('feature.modelProvider.developerRoleAuto')}</option>
                <option value="true">{translate('feature.modelProvider.developerRoleEnabled')}</option>
                <option value="false">{translate('feature.modelProvider.developerRoleDisabled')}</option>
              </ui.SelectField>
            </ui.Row>
          ) : null}
          <ui.Row label={proxyLabel}>
            <ui.SelectField
              aria-label={proxyLabel}
              value={routeValue(provider.proxyRoute)}
              onValueChange={(value) => onChange({ ...provider, proxyRoute: routeFromValue(value) })}
            >
              <option value="inherit">{translate('feature.modelProvider.proxyInherit')}</option>
              <option value="system">System</option>
              <option value="direct">{translate('feature.modelProvider.proxyDirect')}</option>
              {proxyServers.map((server) => <option key={server.id} value={`proxy:${server.id}`}>{server.name}</option>)}
            </ui.SelectField>
          </ui.Row>
          <ProviderRequestHeadersField
            catalogProviderId={provider.catalogProviderId}
            requestHeaders={provider.requestHeaders}
            translate={translate}
            ui={ui}
            onChange={(requestHeaders) => onChange({ ...provider, requestHeaders })}
            onValidityChange={setHeadersValid}
          />
        </ui.Group>
      </SettingsDisclosure>
      {result ? (
        <ui.Toast
          message={result.ok
            ? translate('feature.modelProvider.connectionSucceeded')
            : translate('feature.modelProvider.connectionFailed', { message: result.message })}
          tone={result.ok ? 'success' : 'error'}
        />
      ) : null}
    </>
  );
}

function providerKind(value: string): ModelProviderKind {
  return value === 'openai-responses' || value === 'anthropic' ? value : 'openai-compatible';
}

function routeValue(route: DesktopNetworkProxyRoute | undefined): string {
  if (!route || route.mode === 'inherit') return 'inherit';
  return route.mode === 'proxy' ? `proxy:${route.proxyServerId}` : route.mode;
}

function routeFromValue(value: string): DesktopNetworkProxyRoute {
  if (value === 'system' || value === 'direct') return { mode: value };
  return value.startsWith('proxy:') && value.slice(6)
    ? { mode: 'proxy', proxyServerId: value.slice(6) }
    : { mode: 'inherit' };
}
