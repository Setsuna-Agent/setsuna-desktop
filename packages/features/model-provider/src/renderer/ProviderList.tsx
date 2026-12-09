import type { ProviderConfigState } from '@setsuna-desktop/contracts';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import type { SettingsViewUi } from '@setsuna-desktop/renderer-contracts/settings';
import { usePageSessionState } from '@setsuna-desktop/renderer-ui';
import { Plus, Search } from 'lucide-react';
import type { ModelProviderRendererHost } from './capabilities.js';
import { useProviderListReorder } from './useProviderListReorder.js';

export function ProviderList({
  host,
  onAdd,
  onReorder,
  onSelect,
  providers,
  translate,
  ui,
}: Readonly<{
  host: ModelProviderRendererHost;
  onAdd(): void;
  onReorder(providers: ProviderConfigState[]): void;
  onSelect(providerId: string): void;
  providers: readonly ProviderConfigState[];
  translate: RendererTranslate;
  ui: SettingsViewUi;
}>) {
  const [search, setSearch] = usePageSessionState('settings:model-provider:query', '');
  const query = search.trim().toLocaleLowerCase();
  const visibleProviders = providers.filter((provider) => (
    (provider.name || provider.id).toLocaleLowerCase().includes(query)
  ));
  const reorder = useProviderListReorder({ providers, visibleProviders, onReorder });
  const BrandIcon = host.BrandIcon;
  const title = translate('feature.modelProvider.title');
  const searchLabel = translate('feature.modelProvider.searchProviders');
  return (
    <ui.PageLayout title={title} action={(
      <ui.Button icon={<Plus size={14} />} variant="primary" onClick={() => {
        setSearch('');
        onAdd();
      }}>
        {translate('feature.modelProvider.addProvider')}
      </ui.Button>
    )}>
      <ui.Section>
        {providers.length ? (
          <label className="model-provider-settings__provider-search">
            <Search aria-hidden="true" size={14} />
            <ui.TextField
              aria-label={searchLabel}
              placeholder={searchLabel}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        ) : null}
        <ui.Group>
          <nav ref={reorder.listRef} {...reorder.listProps} aria-label={title}>
            {visibleProviders.map((provider) => (
              <ui.NavigationRow
                key={provider.id}
                {...reorder.itemProps(provider.id)}
                className={`model-provider-settings__provider-row${provider.enabled ? '' : ' is-disabled'}`}
                icon={<BrandIcon provider={provider} />}
                label={(
                  <span className="model-provider-settings__provider-copy">
                    <span title={provider.name || provider.id}>{provider.name || provider.id}</span>
                    <small>{protocolLabel(provider.provider)} · {translate('feature.modelProvider.modelCount', { count: provider.models.length })}</small>
                  </span>
                )}
                onClick={() => onSelect(provider.id)}
              />
            ))}
            {visibleProviders.length === 0 ? (
              <ui.EmptyState title={translate(query ? 'feature.modelProvider.noMatchingProviders' : 'feature.modelProvider.empty')} />
            ) : null}
          </nav>
        </ui.Group>
      </ui.Section>
    </ui.PageLayout>
  );
}

function protocolLabel(provider: ProviderConfigState['provider']): string {
  if (provider === 'openai-responses') return 'Responses';
  if (provider === 'anthropic') return 'Anthropic';
  return 'OpenAI';
}
