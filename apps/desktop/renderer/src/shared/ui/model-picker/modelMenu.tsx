import type { MenuItem } from '@setsuna-desktop/renderer-ui';
import type { Translate } from '../../i18n/I18nProvider.js';
import type { ReactNode } from 'react';
import { BrandIconMark } from '../../branding/BrandIconMark.js';
import { resolveModelBrand, resolveProviderBrand } from '../../branding/providerBranding.js';
import { ModelDetails } from './ModelDetails.js';
import { modelSearchText, groupModelOptions, type ModelOption } from './modelOptions.js';
import './model-picker.css';

/** Build model groups and their shortcuts from the same provider order. */
export function createModelMenu({ options, query, onSelect, translate: t, emptyLabel, leadingItems = [] }: {
  options: readonly ModelOption[];
  query: string;
  onSelect(option: ModelOption, event: Event): void;
  translate: Translate;
  emptyLabel: ReactNode;
  leadingItems?: readonly MenuItem[];
}) {
  const normalizedQuery = query.trim().toLowerCase();
  const providers = groupModelOptions(options).map(({ provider, options }) => ({
    key: `provider:${provider.id}`,
    label: provider.name || t('chat.model.unnamedProvider'),
    provider, options,
  }));
  const groups = providers.flatMap<MenuItem>(({ key, label, options }) => {
    const visible = normalizedQuery ? options.filter((option) => modelSearchText(option).includes(normalizedQuery)) : options;
    if (!visible.length) return [];
    return [{
      key, label, type: 'group',
      className: 'model-picker-menu__provider',
      children: visible.map((option) => ({
        key: `model:${option.key}`,
        label: option.model.name || option.model.code,
        icon: <BrandIconMark brand={resolveModelBrand(option.model, option.provider)} fallbackName={option.model.name || option.model.code} size="compact" />,
        tooltip: <ModelDetails option={option} />,
        tooltipClassName: 'model-details-tooltip',
        onClick: ({ domEvent }) => onSelect(option, domEvent),
      })),
    }];
  });
  const items: MenuItem[] = [...leadingItems, ...(groups.length ? groups : [{ key: 'empty', disabled: true, label: emptyLabel }])];
  return {
    items,
    navigation: {
      label: t('chat.model.providerNavigation'),
      sections: providers.map(({ key, label, provider }) => ({
        key, label,
        icon: <BrandIconMark brand={resolveProviderBrand(provider)} fallbackName={label} size="compact" />,
      })),
    },
  };
}
