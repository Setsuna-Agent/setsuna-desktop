import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { Dropdown, type MenuItem } from '@setsuna-desktop/renderer-ui';
import { ChevronDown, Server } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import type { ModelProviderCatalogProvider } from '../contracts/index.js';
import type { ModelProviderRendererHost } from './capabilities.js';
import { CUSTOM_PROVIDER_ID } from './provider-catalog.js';

export function ProviderVendorPicker({ BrandIcon, providers, selected, translate: t, onChange }: Readonly<{
  BrandIcon: ModelProviderRendererHost['BrandIcon'];
  providers: readonly ModelProviderCatalogProvider[];
  selected: ModelProviderCatalogProvider | undefined;
  translate: RendererTranslate;
  onChange(provider: ModelProviderCatalogProvider | undefined): void;
}>) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const valueId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const search = query.trim().toLowerCase();
  const customLabel = t('feature.modelProvider.customProvider');
  const searchLabel = t('feature.modelProvider.searchVendors');
  const selectedId = selected?.id ?? CUSTOM_PROVIDER_ID;
  const label = selected?.name ?? customLabel;
  // Catalog choices use the vendor identity rather than a service's custom name or icon.
  const vendorIcon = (candidate?: ModelProviderCatalogProvider) => candidate ? (
    <BrandIcon size="compact" provider={{
      name: candidate.name,
      catalogProviderId: candidate.id,
      baseUrl: candidate.plans[0]?.baseUrl ?? '',
    }} />
  ) : <Server size={16} aria-hidden="true" />;
  const items: MenuItem[] = providers
    .filter(({ id, name }) => name.toLowerCase().includes(search) || id.toLowerCase().includes(search))
    .map((candidate) => ({ key: candidate.id, label: candidate.name, icon: vendorIcon(candidate) }));
  if (customLabel.toLowerCase().includes(search)) {
    items.push({ key: CUSTOM_PROVIDER_ID, label: customLabel, icon: vendorIcon() });
  }

  return (
    <Dropdown
      modal
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery('');
      }}
      placement="bottomRight"
      search={{ inputRef: searchRef, label: searchLabel, value: query, onChange: setQuery }}
      menu={{
        items: items.length ? items : [{ key: 'empty', disabled: true, label: t('feature.modelProvider.noMatchingVendors') }],
        selectedKeys: [selectedId],
        onClick: ({ key }) => {
          if (key === selectedId) return;
          if (key === CUSTOM_PROVIDER_ID) onChange(undefined);
          else {
            const candidate = providers.find(({ id }) => id === key);
            if (candidate) onChange(candidate);
          }
        },
      }}
    >
      <button type="button" aria-label={t('feature.modelProvider.vendor')} aria-describedby={valueId}
        className={`sd-field sd-select-field sd-select-field--with-icon${open ? ' is-open' : ''}`}>
        <span className="sd-select-field__icon" aria-hidden="true">{vendorIcon(selected)}</span>
        <span className="sd-select-field__value" id={valueId}>{label}</span>
        <ChevronDown className="sd-select-field__chevron" size={15} aria-hidden="true" />
      </button>
    </Dropdown>
  );
}
