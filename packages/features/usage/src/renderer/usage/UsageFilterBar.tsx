import { Dropdown, ToastNotice, type MenuItem } from '@setsuna-desktop/renderer-ui';
import { ChevronDown } from 'lucide-react';
import { useId, useRef, useState, type ReactNode } from 'react';
import type { RuntimeUsageBucket, UsageProviderDescriptor } from '../../contracts/index.js';
import { usageRangeLabel } from './usage-format.js';
import { isUsageTimePreset, USAGE_TIME_PRESETS, type UsageFilters } from './usageFilters.js';
import { useUsageView } from './view-context.js';

type UsageFilterBarProps = {
  error: string | null;
  filters: UsageFilters;
  /** 选项来自未筛选的全量分桶，避免选中某项后其他选项从列表中消失。 */
  modelBuckets: readonly RuntimeUsageBucket[];
  providerBuckets: readonly RuntimeUsageBucket[];
  providers: readonly UsageProviderDescriptor[];
  onChange: (filters: UsageFilters) => void;
};

export function UsageFilterBar({
  error,
  filters,
  modelBuckets,
  providerBuckets,
  providers,
  onChange,
}: UsageFilterBarProps) {
  const { host: { BrandIcon }, translate: t, ui: { SelectField } } = useUsageView();
  const modelProvider = new Map(modelBuckets.map((bucket) => [bucket.key, bucket]));
  const brandIcon = (kind: 'model' | 'provider') => (value: string) => {
    if (!value) return null;
    const bucket = kind === 'model' ? modelProvider.get(value) : undefined;
    return (
      <BrandIcon
        kind={kind}
        name={value}
        providers={providers}
        providerId={bucket?.dominantProviderId}
        providerName={bucket?.dominantProvider}
      />
    );
  };

  return (
    <div className="settings-usage-filters">
      <div className="settings-usage-filters__fields" role="group" aria-label={t('feature.usage.filters')}>
        <SelectField
          aria-label={t('feature.usage.timeRange')}
          className="settings-usage-filters__field"
          value={filters.range}
          onValueChange={(range) => {
            if (isUsageTimePreset(range)) onChange({ ...filters, range });
          }}
        >
          {USAGE_TIME_PRESETS.map((range) => (
            <option key={range} value={range}>{usageRangeLabel(range, t)}</option>
          ))}
        </SelectField>
        <UsageNameFilter
          label={t('feature.usage.provider')}
          allLabel={t('feature.usage.allProviders')}
          searchLabel={t('feature.usage.searchProviders')}
          buckets={providerBuckets}
          renderOptionIcon={brandIcon('provider')}
          value={filters.provider}
          onValueChange={(provider) => onChange({ ...filters, provider })}
        />
        <UsageNameFilter
          label={t('feature.usage.model')}
          allLabel={t('feature.usage.allModels')}
          searchLabel={t('feature.usage.searchModels')}
          buckets={modelBuckets}
          renderOptionIcon={brandIcon('model')}
          value={filters.model}
          onValueChange={(model) => onChange({ ...filters, model })}
        />
      </div>
      {error ? <ToastNotice message={error} /> : null}
    </div>
  );
}

function UsageNameFilter({ label, allLabel, searchLabel, buckets, renderOptionIcon, value, onValueChange }: Readonly<{
  label: string;
  allLabel: string;
  searchLabel: string;
  buckets: readonly RuntimeUsageBucket[];
  renderOptionIcon(value: string): ReactNode;
  value: string;
  onValueChange(value: string): void;
}>) {
  const { translate: t } = useUsageView();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const valueId = useId();
  const search = query.trim().toLowerCase();
  const selectedIcon = renderOptionIcon(value);
  const items: MenuItem[] = optionKeys(buckets, value)
    .filter((key) => key.toLowerCase().includes(search))
    .map((key) => ({ key, label: key, icon: renderOptionIcon(key) }));
  if (allLabel.toLowerCase().includes(search)) items.unshift({ key: '', label: allLabel });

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
        items: items.length ? items : [{ disabled: true, label: t('feature.usage.noMatchingOptions') }],
        selectedKeys: [value],
        onClick: ({ key }) => {
          if (key !== value) onValueChange(key);
        },
      }}
    >
      <button type="button" aria-label={label} aria-describedby={valueId}
        className={`sd-field sd-select-field settings-usage-filters__field${selectedIcon ? ' sd-select-field--with-icon' : ''}${open ? ' is-open' : ''}`}>
        {selectedIcon ? <span className="sd-select-field__icon" aria-hidden="true">{selectedIcon}</span> : null}
        <span className="sd-select-field__value" id={valueId}>{value || allLabel}</span>
        <ChevronDown className="sd-select-field__chevron" size={15} aria-hidden="true" />
      </button>
    </Dropdown>
  );
}

/** 按用量排序的选项键；当前选中项即使已不在最新数据中也保留，防止下拉框静默回退到“全部”。 */
function optionKeys(buckets: readonly RuntimeUsageBucket[], selected: string): string[] {
  const keys = buckets.map((bucket) => bucket.key);
  return selected && !keys.includes(selected) ? [...keys, selected] : keys;
}
