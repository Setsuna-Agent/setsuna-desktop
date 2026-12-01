import { Button, Dropdown } from '@setsuna-desktop/renderer-ui';
import {
  Hand,
  ShieldAlert,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ComponentProps } from 'react';
import { useI18n } from '../i18n/I18nProvider.js';
import {
  localizedRuntimeAccessModeOptions,
  type LocalizedRuntimeAccessModeOption,
} from '../i18n/runtimeAccessModeCopy.js';
import {
  type RuntimeAccessMode,
} from '../lib/runtimeAccessMode.js';
import { RuntimeFullAccessDialog } from './RuntimeFullAccessDialog.js';
import { SelectField } from './SelectField.js';

const modeIcons: Record<RuntimeAccessMode, LucideIcon> = {
  'request-approval': Hand,
  'agent-approval': ShieldCheck,
  'full-access': ShieldAlert,
};

export function RuntimeAccessModeMenu({
  disabled,
  mode,
  onChange,
  variant = 'chat',
}: {
  disabled?: boolean;
  mode: RuntimeAccessMode;
  onChange: (mode: RuntimeAccessMode) => void;
  variant?: 'chat' | 'settings';
}) {
  const { t } = useI18n();
  const [fullAccessConfirmationOpen, setFullAccessConfirmationOpen] = useState(false);
  const runtimeAccessModeOptions = localizedRuntimeAccessModeOptions(t);
  const activeOption = runtimeAccessModeOptions.find((option) => option.value === mode) ?? runtimeAccessModeOptions[1];
  const ActiveIcon = modeIcons[activeOption.value];
  const items: NonNullable<ComponentProps<typeof Dropdown>['menu']>['items'] = runtimeAccessModeOptions.map((option) => {
    return {
      key: option.value,
      className: option.value === 'full-access' ? 'runtime-access-mode-menu__item--full-access' : undefined,
      label: (
        <span className="runtime-access-mode-menu__item">
          <RuntimeAccessModeOptionContent option={option} />
        </span>
      ),
    };
  });

  const settingsVariant = variant === 'settings';
  const requestModeChange = (nextMode: RuntimeAccessMode) => {
    if (nextMode !== 'full-access' || mode === 'full-access') {
      onChange(nextMode);
      return true;
    }
    setFullAccessConfirmationOpen(true);
    // The confirmation dialog takes focus; do not move it back to the closed select trigger.
    return false;
  };

  const confirmFullAccess = () => {
    setFullAccessConfirmationOpen(false);
    onChange('full-access');
  };
  const triggerClassName = mode === 'full-access' ? ' runtime-access-mode-trigger--full-access' : '';

  return (
    <>
      {settingsVariant ? (
        <SelectField
          aria-label={t('settings.runtime.permissionPolicy')}
          className={`settings-local-control chat-user-settings__runtime-policy-control runtime-access-mode-trigger runtime-access-mode-trigger--settings${triggerClassName}`}
          disabled={disabled}
          menuClassName="runtime-access-mode-menu-root runtime-access-mode-menu-root--select"
          menuMinWidth={320}
          value={mode}
          valueContent={<RuntimeAccessModeTriggerValue option={activeOption} />}
          onValueChange={(nextMode) => requestModeChange(nextMode as RuntimeAccessMode)}
        >
          {runtimeAccessModeOptions.map((option) => (
            <option key={option.value} value={option.value}>
              <span className={`runtime-access-mode-menu__item runtime-access-mode-menu__item--select${option.value === 'full-access' ? ' runtime-access-mode-menu__item--full-access' : ''}`}>
                <RuntimeAccessModeOptionContent option={option} />
              </span>
            </option>
          ))}
        </SelectField>
      ) : (
        <Dropdown
          rootClassName="runtime-access-mode-menu-root sd-menu-surface--neutral"
          trigger={['click']}
          placement="topLeft"
          disabled={disabled}
          menu={{
            items,
            selectedKeys: [mode],
            onClick: ({ key }) => requestModeChange(key as RuntimeAccessMode),
          }}
        >
          <Button
            variant="ghost"
            size="small"
            className={`chat-authorization-switch chat-approval-menu__trigger runtime-access-mode-trigger${triggerClassName}`}
            aria-label={activeOption.label}
            title={activeOption.label}
            disabled={disabled}
          >
            <ActiveIcon className="runtime-access-mode-trigger__icon" size={13} />
            <span className="runtime-access-mode-trigger__label">{activeOption.label}</span>
          </Button>
        </Dropdown>
      )}
      {fullAccessConfirmationOpen ? (
        <RuntimeFullAccessDialog onClose={() => setFullAccessConfirmationOpen(false)} onConfirm={confirmFullAccess} />
      ) : null}
    </>
  );
}

function RuntimeAccessModeOptionContent({ option }: { option: LocalizedRuntimeAccessModeOption }) {
  const Icon = modeIcons[option.value];
  return (
    <>
      <Icon className="runtime-access-mode-menu__icon" size={14} />
      <span className="runtime-access-mode-menu__copy">
        <strong>{option.label}</strong>
        <small>{option.description}</small>
      </span>
    </>
  );
}

function RuntimeAccessModeTriggerValue({ option }: { option: LocalizedRuntimeAccessModeOption }) {
  const Icon = modeIcons[option.value];
  return (
    <span className="runtime-access-mode-trigger__value">
      <Icon className="runtime-access-mode-trigger__icon" size={13} />
      <span className="runtime-access-mode-trigger__label">{option.label}</span>
    </span>
  );
}
