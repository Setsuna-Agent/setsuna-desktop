import {
  WORKTREE_SETUP_COMMAND_MAX_LENGTH, type WorkspaceWorktreeEnvironment, type WorktreeScriptKind,
  type WorktreeScriptPlatform, type WorktreeScripts,
} from '@setsuna-desktop/contracts';
import { Dropdown, IconButton, SegmentedControl, SelectField, TextArea, TextField, useToast } from '@setsuna-desktop/renderer-ui';
import { Braces } from 'lucide-react';
import { Suspense, useId, useState } from 'react';
import { TerminalProjectActionSettings } from '../../../composition/TerminalWorkspaceFeatureBoundary.js';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { SettingsRow, SettingsSection, settingsViewUi } from '../../../shared/ui/SettingsViewUi.js';
import type { WorktreeForm } from './useWorktreeForm.js';
import { WorktreeSettingsForm } from './WorktreeSettingsForm.js';

export function WorktreeEnvironmentSettings({ form, projectId }: {
  form: WorktreeForm<WorkspaceWorktreeEnvironment> | null;
  projectId: string;
}) {
  const { t } = useI18n();
  const nameId = useId();
  return <SettingsSection>
    {form ? <WorktreeSettingsForm title={t('settings.worktrees.environment')} onFlush={form.flush}>
      <SettingsRow label={<label htmlFor={nameId}>{t('settings.worktrees.environmentName')}</label>}>
        <TextField id={nameId} value={form.draft.name} maxLength={80} required aria-invalid={!form.draft.name.trim()}
          onChange={(event) => {
            const name = event.currentTarget.value;
            form.change('name', name, name.trim() ? 'debounced' : 'invalid');
          }} />
      </SettingsRow>
      <WorktreeScriptEditor environment={form.draft} onChange={(kind, scripts) => form.change(kind, scripts)} />
    </WorktreeSettingsForm> : null}
    <WorktreeEnvironmentActions projectId={projectId} />
  </SettingsSection>;
}

export function WorktreeEnvironmentActions({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  return <Suspense fallback={null}>
    <TerminalProjectActionSettings projectId={projectId} translate={t} ui={settingsViewUi} />
  </Suspense>;
}

const scriptPlatforms = ['default', 'darwin', 'win32'] as const;
const scriptKinds = ['setup', 'cleanup'] as const;
const scriptVariables = ['SETSUNA_SOURCE_PATH', 'SETSUNA_WORKTREE_PATH'] as const;

function WorktreeScriptEditor({ environment, onChange }: {
  environment: WorkspaceWorktreeEnvironment;
  onChange(kind: WorktreeScriptKind, scripts: WorktreeScripts): void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [kind, setKind] = useState<WorktreeScriptKind>('setup');
  const [platform, setPlatform] = useState<WorktreeScriptPlatform>('default');
  const scripts = environment[kind];
  const label = t(`settings.worktrees.${kind}Script`);
  const windows = platform === 'win32' || (platform === 'default' && window.setsunaDesktop?.desktop.platform === 'win32');
  const variableItems = scriptVariables.map((name) => {
    const variable = windows ? `$env:${name}` : `$${name}`;
    return {
      key: name,
      label: <code>{variable}</code>,
      onClick: () => {
        void navigator.clipboard.writeText(variable).catch((error: unknown) => {
          toast.error(error instanceof Error ? error.message : String(error));
        });
      },
    };
  });
  return <div className="worktree-settings__script">
    <div className="sd-form-row worktree-settings__script-toolbar">
      <SegmentedControl<WorktreeScriptKind> label={t('settings.worktrees.script')} value={kind}
        options={scriptKinds.map((value) => ({ value, label: t(`settings.worktrees.${value}Script`) }))} onChange={setKind} />
      <div className="worktree-settings__tools">
        <SelectField aria-label={t('settings.worktrees.scriptPlatform')} value={platform}
          onValueChange={(value) => setPlatform(value as WorktreeScriptPlatform)}>
          {scriptPlatforms.map((value) => <option key={value} value={value}>{t(`settings.worktrees.platform.${value}`)}</option>)}
        </SelectField>
        <Dropdown placement="bottomRight" menu={{ items: variableItems }}>
          <IconButton label={t('settings.worktrees.variables')}><Braces size={16} aria-hidden="true" /></IconButton>
        </Dropdown>
      </div>
    </div>
    <TextArea key={`${kind}:${platform}`} aria-label={label} value={scripts[platform] ?? ''}
      spellCheck={false} rows={6} maxLength={WORKTREE_SETUP_COMMAND_MAX_LENGTH} onChange={(event) => {
        const next = { ...scripts };
        if (event.currentTarget.value) next[platform] = event.currentTarget.value;
        else delete next[platform];
        onChange(kind, next);
      }} />
  </div>;
}
