import type {
  DesktopNetworkProxyServerState,
  RuntimeAvailableModel,
  ProviderConfigState,
} from '@setsuna-desktop/contracts';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import type { SettingsViewUi } from '@setsuna-desktop/renderer-contracts/settings';
import { Copy, Pencil, Trash2, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import type { ModelProviderCatalog } from '../contracts/index.js';
import { withBrandIcon } from './brand-icon.js';
import type { ModelProviderRendererHost } from './capabilities.js';
import { ProviderConnection } from './ProviderConnection.js';
import { ProviderModelList } from './ProviderModelList.js';
import { catalogPlanForConfig, catalogProviderForConfig } from './provider-catalog.js';
import type { ProviderConnectionTester } from './useProviderConnectionTest.js';

export function ProviderEditor({
  apiKey,
  catalog,
  canDelete,
  onDuplicate,
  discovering,
  refreshingCatalog,
  host,
  onApiKeyChange,
  onBack,
  onClearApiKey,
  onCopyApiKey,
  onChange,
  onDelete,
  onDiscover,
  onRefreshCatalog,
  onTestConnection,
  provider,
  proxyServers,
  translate,
  ui,
}: Readonly<{
  apiKey: string;
  catalog: ModelProviderCatalog;
  canDelete: boolean;
  onDuplicate?(): void;
  discovering: boolean;
  refreshingCatalog: boolean;
  host: ModelProviderRendererHost;
  onApiKeyChange(value: string): void;
  onBack(): void;
  onClearApiKey(): void;
  onCopyApiKey(): Promise<void>;
  onChange(provider: ProviderConfigState): void;
  onDelete(): void;
  onDiscover(): Promise<RuntimeAvailableModel[] | undefined>;
  onRefreshCatalog(): void;
  onTestConnection: ProviderConnectionTester;
  provider: ProviderConfigState;
  proxyServers: readonly DesktopNetworkProxyServerState[];
  translate: RendererTranslate;
  ui: SettingsViewUi;
}>) {
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const BrandIcon = host.BrandIcon;
  const BrandIconPicker = host.BrandIconPicker;
  const name = provider.name || provider.id;
  const catalogProvider = catalogProviderForConfig(provider, catalog);
  const catalogPlan = catalogPlanForConfig(provider, catalogProvider);
  return (
    <ui.PageLayout
      title={name}
      parent={{ label: translate('feature.modelProvider.title'), onBack }}
      scrollId={`model-provider:${provider.id}`}
      action={(
        <div className="model-provider-settings__provider-actions">
          <ui.IconButton label={translate('feature.modelProvider.duplicate')} disabled={!onDuplicate} onClick={onDuplicate}>
            <Copy aria-hidden="true" size={14} />
          </ui.IconButton>
          <ui.IconButton label={translate('feature.modelProvider.deleteProvider')} variant="danger" disabled={!canDelete}
            onClick={() => setDeleteDialogOpen(true)}>
            <Trash2 aria-hidden="true" size={14} />
          </ui.IconButton>
        </div>
      )}
    >
      <ui.Section>
        <ProviderConnection
          BrandIcon={BrandIcon}
          apiKey={apiKey}
          catalog={catalog}
          provider={provider}
          providerIcon={(
            <ui.IconButton
              className="model-provider-settings__provider-icon-trigger"
              label={translate('feature.modelProvider.configureProviderIcon', { name })}
              onClick={() => setIconPickerOpen(true)}
            >
              <BrandIcon provider={provider} size="compact" />
              <span aria-hidden="true"><Pencil size={7} /></span>
            </ui.IconButton>
          )}
          proxyServers={proxyServers}
          translate={translate}
          ui={ui}
          onApiKeyChange={onApiKeyChange}
          onClearApiKey={onClearApiKey}
          onCopyApiKey={onCopyApiKey}
          onChange={onChange}
          onTestConnection={onTestConnection}
        />
        <ProviderModelList
          catalogPlan={catalogPlan}
          discovering={discovering}
          refreshingCatalog={refreshingCatalog}
          host={host}
          provider={provider}
          translate={translate}
          ui={ui}
          onChange={onChange}
          onDiscover={onDiscover}
          onRefreshCatalog={onRefreshCatalog}
        />
      </ui.Section>
      {iconPickerOpen ? (
        <BrandIconPicker
          icon={provider.icon}
          provider={provider}
          onClose={() => setIconPickerOpen(false)}
          onConfirm={(icon) => {
            onChange(withBrandIcon(provider, icon));
            setIconPickerOpen(false);
          }}
        />
      ) : null}
      {deleteDialogOpen ? (
        <ui.Dialog
          className="model-provider-settings__confirmation-dialog"
          closeLabel={translate('feature.modelProvider.close')}
          footer={(
            <>
              <ui.Button onClick={() => setDeleteDialogOpen(false)}>
                {translate('feature.modelProvider.cancel')}
              </ui.Button>
              <ui.Button
                variant="danger"
                onClick={() => {
                  setDeleteDialogOpen(false);
                  onDelete();
                }}
              >
                {translate('feature.modelProvider.deleteProvider')}
              </ui.Button>
            </>
          )}
          size="small"
          title={translate('feature.modelProvider.deleteTitle', { name })}
          titleIcon={<TriangleAlert size={16} />}
          onClose={() => setDeleteDialogOpen(false)}
        >
          <p className="model-provider-settings__delete-confirm-copy">
            {translate('feature.modelProvider.deleteDescription', { count: provider.models.length })}
          </p>
        </ui.Dialog>
      ) : null}
    </ui.PageLayout>
  );
}
