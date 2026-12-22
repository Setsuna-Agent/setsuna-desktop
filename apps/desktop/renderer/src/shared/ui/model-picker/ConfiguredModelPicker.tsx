import type { SettingsModelPickerProps } from '@setsuna-desktop/renderer-contracts/settings';
import { Dropdown, type MenuItem } from '@setsuna-desktop/renderer-ui';
import { ChevronDown, Link2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BrandIconMark } from '../../branding/BrandIconMark.js';
import { resolveModelBrand } from '../../branding/providerBranding.js';
import { useI18n } from '../../i18n/I18nProvider.js';
import { createModelMenu } from './modelMenu.js';
import { modelOptionKey, type ModelOption } from './modelOptions.js';

export function ConfiguredModelPicker({
  'aria-label': accessibleLabel,
  className = '',
  defaultKind = 'inherit',
  defaultLabel,
  disabled,
  onChange,
  options,
  unavailableLabel,
  value,
}: Omit<SettingsModelPickerProps, 'models'> & { options: readonly ModelOption[] }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const selectedKey = value ? `model:${modelOptionKey(value.providerId, value.modelId)}` : 'default';
  const selected = options.find((option) => `model:${option.key}` === selectedKey);
  const label = selected ? selected.model.name || selected.model.code : value ? unavailableLabel : defaultLabel;
  const defaultIcon = defaultKind === 'inherit'
    ? <Link2 className="model-picker__inherit-icon" size={16} strokeWidth={1.75} aria-hidden="true" />
    : undefined;
  const triggerIcon = selected ? (
    <BrandIconMark brand={resolveModelBrand(selected.model, selected.provider)} fallbackName={label} size="compact" />
  ) : value ? undefined : defaultIcon;
  const changeOpen = useCallback((next: boolean) => {
    setOpen(next);
    if (!next) setQuery('');
  }, []);

  useEffect(() => {
    if (disabled) changeOpen(false);
  }, [changeOpen, disabled]);

  const leadingItems: MenuItem[] = query.trim() ? [] : [
    { key: 'default', label: defaultLabel, icon: defaultIcon, onClick: () => { if (!disabled) onChange(null); } },
    ...(value && !selected ? [{ key: selectedKey, label: unavailableLabel, disabled: true }] : []),
    { key: 'default-divider', type: 'divider' },
  ];
  const { items, navigation } = createModelMenu({
    options, query, translate: t, leadingItems,
    emptyLabel: t(options.length ? 'chat.model.noMatch' : 'chat.model.notConfigured'),
    onSelect: (option) => {
      if (!disabled) onChange({ providerId: option.provider.id, modelId: option.model.id });
    },
  });

  return (
    <Dropdown modal placement="bottomRight" disabled={disabled} open={open} onOpenChange={changeOpen}
      search={{ inputRef: searchRef, label: t('chat.model.search'), value: query, onChange: setQuery, navigation, scrollToSelectedOnOpen: true }}
      menu={{ items, selectedKeys: [selectedKey] }}>
      <button type="button" aria-label={accessibleLabel} disabled={disabled} title={label}
        className={`sd-field sd-select-field${triggerIcon ? ' sd-select-field--with-icon' : ''}${open ? ' is-open' : ''} ${className}`.trim()}>
        {triggerIcon ? <span className="sd-select-field__icon" aria-hidden="true">{triggerIcon}</span> : null}
        <span className="sd-select-field__value">{label}</span>
        <ChevronDown className="sd-select-field__chevron" size={15} aria-hidden="true" />
      </button>
    </Dropdown>
  );
}
