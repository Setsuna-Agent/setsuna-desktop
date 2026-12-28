import type {
  SettingsActionMenuProps,
  SettingsGroupProps,
  SettingsNavigationRowProps,
  SettingsPageOutletProps,
  SettingsRowProps,
  SettingsSectionProps,
  SettingsSelectFieldProps,
  SettingsToastProps,
  SettingsTooltipProps,
  SettingsToggleProps,
  SettingsViewUi,
} from '@setsuna-desktop/renderer-contracts/settings';
import {
  settingsPageKey,
  settingsPageSlot,
} from '@setsuna-desktop/renderer-contracts/settings';
import { Dropdown, Switch, ToastNotice, type MenuProps } from '@setsuna-desktop/renderer-ui';
import { ChevronRight, MoreHorizontal } from 'lucide-react';
import { Component, useId, type ErrorInfo, type ReactNode } from 'react';
import { SettingsModelPicker } from '../../composition/ModelProviderFeatureBoundary.js';
import { SandboxedUiFrame } from '../../kernel/sandboxed-plugin-ui/SandboxedUiFrame.js';
import { reportRendererError } from '../lib/rendererDiagnostics.js';
import {
  Button,
  Checkbox,
  AppTooltip,
  EmptyState,
  IconButton,
  PageHeader,
  SelectField,
  TextArea,
  TextField,
} from './primitives.js';
import { SettingsDialog } from './SettingsDialog.js';
import { SettingsPageHeading, SettingsPageLayout } from './SettingsPageLayout.js';
export { SettingsPageHeading } from './SettingsPageLayout.js';
import { SettingsMarkdownDocument } from './SettingsMarkdownDocument.js';
import { SettingsDirectoryList } from './SettingsListFields.js';
import { SettingsPluginIcon } from '../../kernel/declarative-plugin-ui/app-appearance/SettingsPluginIcon.js';
import { SkillIcon } from './SkillIcon.js';
import {
  RendererOwnedKeyedSlot,
  useRendererOwnedKeyedEntries,
} from '../../kernel/renderer-plugins/RendererKernelProvider.js';
import { useI18n } from '../i18n/I18nProvider.js';

/**
 * Concrete host implementation of the renderer Feature settings contract.
 * Feature code receives this object through its view props and never imports
 * renderer-internal components or relies on their CSS class names.
 */
export const settingsViewUi = Object.freeze({
  ActionMenu: SettingsActionMenu,
  Button,
  Checkbox,
  Dialog: SettingsDialog,
  DirectoryList: SettingsDirectoryList,
  EmptyState,
  Group: SettingsGroup,
  IconButton,
  MarkdownDocument: SettingsMarkdownDocument,
  ModelPicker: SettingsModelPicker,
  NavigationRow: SettingsNavigationRow,
  PageHeader,
  PageHeading: SettingsPageHeading,
  PageLayout: SettingsPageLayout,
  PageOutlet: SettingsFeaturePageOutlet,
  PluginIcon: SettingsPluginIcon,
  Row: SettingsRow,
  SandboxedUiFrame,
  Section: SettingsSection,
  SelectField: SettingsSelectField,
  SkillIcon,
  TextArea,
  TextField,
  Toggle: SettingsToggle,
  Toast: SettingsToast,
  Tooltip: SettingsTooltip,
}) satisfies SettingsViewUi;

function SettingsActionMenu({ items, label, onSelect }: SettingsActionMenuProps) {
  const menuItems: MenuProps['items'] = items.map((item) => ({
    danger: item.danger,
    disabled: item.disabled,
    icon: item.icon,
    key: item.id,
    label: item.label,
  }));
  return (
    <Dropdown
      menu={{ items: menuItems, onClick: ({ key }) => onSelect(String(key)) }}
      placement="bottomRight"
      trigger={['click']}
    >
      <IconButton label={label}>
        <MoreHorizontal size={16} />
      </IconButton>
    </Dropdown>
  );
}

function SettingsFeaturePageOutlet({ sectionId }: SettingsPageOutletProps) {
  const { t } = useI18n();
  const key = settingsPageKey('capabilities', sectionId);
  const entry = useRendererOwnedKeyedEntries(settingsPageSlot).find((candidate) => candidate.key === key);
  if (!entry) return null;
  return (
    <SettingsOutletErrorBoundary
      key={entry.entryId}
      featureId={entry.owner.featureId ?? entry.owner.pluginId}
      retryLabel={t('featureRecovery.retryView')}
      title={t('featureRecovery.viewFailed')}
    >
      <RendererOwnedKeyedSlot
        entryKey={key}
        slot={settingsPageSlot}
        props={{ sectionId, translate: t, ui: settingsViewUi }}
      />
    </SettingsOutletErrorBoundary>
  );
}

class SettingsOutletErrorBoundary extends Component<
  Readonly<{
    children: ReactNode;
    featureId: string;
    retryLabel: string;
    title: string;
  }>,
  Readonly<{ failed: boolean }>
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    void reportRendererError('settings', error, info.componentStack);
    console.error('[renderer-feature] Nested settings contribution failed.', {
      errorName: error.name,
      featureId: this.props.featureId,
    });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <section data-feature-recovery="true" role="status">
        <EmptyState
          title={this.props.title}
          action={<Button onClick={() => this.setState({ failed: false })}>{this.props.retryLabel}</Button>}
        />
      </section>
    );
  }
}

export function SettingsSection({ children, className = '', featureId }: SettingsSectionProps) {
  return (
    <div
      className={classNames(
        'chat-user-settings__section',
        'chat-user-settings__section--stacked',
        'sd-settings-view',
        className,
      )}
      data-feature-id={featureId}
    >
      {children}
    </div>
  );
}

export function SettingsGroup({ action, children, className = '', title }: SettingsGroupProps) {
  return (
    <div className={classNames('chat-user-settings__section-block', 'sd-settings-group-block', className)}>
      {title ? <div className={classNames('chat-user-settings__group-title sd-settings-group-title', action ? 'sd-form-row' : '')}>
        {title}
        {action}
      </div> : null}
      {children != null && <div className="chat-user-settings__group sd-settings-group">{children}</div>}
    </div>
  );
}

export function SettingsRow({ children, className = '', description, icon, label }: SettingsRowProps) {
  return (
    <div className={classNames(
      'chat-user-settings__row',
      'sd-settings-row',
      'sd-settings-field-row',
      description ? 'sd-settings-row--described' : '',
      className,
    )}>
      <span className="chat-user-settings__row-label sd-settings-row__label">
        {icon}
        <span className="sd-settings-row__copy">
          <span>{label}</span>
          {description ? <small>{description}</small> : null}
        </span>
      </span>
      <div className="settings-local-control sd-settings-row__control">{children}</div>
    </div>
  );
}

export function SettingsToggle({
  checked,
  description,
  disabled = false,
  icon,
  label,
  onChange,
}: SettingsToggleProps) {
  const controlId = useId();
  const accessibleLabel = typeof label === 'string' ? label : undefined;
  return (
    <div className={classNames(
      'chat-user-settings__row chat-user-settings__toggle-row sd-settings-row sd-settings-toggle',
      description ? 'sd-settings-row--described' : '',
    )}>
      <span className="chat-user-settings__row-label chat-user-settings__toggle-label sd-settings-row__label">
        {icon}
        <span className="chat-user-settings__toggle-copy sd-settings-row__copy">
          <label htmlFor={controlId}>{label}</label>
          {description ? <small>{description}</small> : null}
        </span>
      </span>
      <Switch id={controlId} label={accessibleLabel} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}

/** The whole row is the hit target for opening a subpage; the trailing chevron is its only affordance. */
export function SettingsNavigationRow({
  className = '',
  icon,
  label,
  onClick,
  ...buttonProps
}: SettingsNavigationRowProps) {
  return (
    <button {...buttonProps} type="button" className={classNames('chat-user-settings__row sd-settings-row sd-settings-navigation-row', className)} onClick={onClick}>
      <span className="chat-user-settings__row-label sd-settings-row__label">
        {icon}
        <span className="sd-settings-row__copy">{label}</span>
      </span>
      <ChevronRight className="sd-settings-navigation-row__chevron" size={16} aria-hidden="true" />
    </button>
  );
}

function SettingsSelectField(props: SettingsSelectFieldProps) {
  return <SelectField {...props} />;
}

function SettingsTooltip(props: SettingsTooltipProps) {
  return <AppTooltip {...props} />;
}

function SettingsToast({ message, tone = 'info' }: SettingsToastProps) {
  return <ToastNotice message={message} tone={tone} />;
}

function classNames(...values: string[]): string {
  return values.filter(Boolean).join(' ');
}
