import type { WorkspaceWorktreeSettings, WorkspaceWorktreeSettingsState } from '@setsuna-desktop/contracts';
import { IconButton, TextField, useToast } from '@setsuna-desktop/renderer-ui';
import { FolderOpen } from 'lucide-react';
import { useId } from 'react';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { SettingsRow, SettingsToggle } from '../../../shared/ui/SettingsViewUi.js';
import type { WorktreeForm } from './useWorktreeForm.js';
import { WorktreeSettingsForm } from './WorktreeSettingsForm.js';

type WorktreePolicyForm = WorktreeForm<WorkspaceWorktreeSettings, WorkspaceWorktreeSettingsState>;

export function WorktreePolicySettings({ form }: { form: WorktreePolicyForm }) {
  const { t } = useI18n();
  const toast = useToast();
  const directoryId = useId();
  const retentionId = useId();
  const { draft, saved, change } = form;
  const chooseDirectory = async () => {
    try {
      const selected = await window.setsunaDesktop?.desktop.selectDirectory({ title: t('settings.worktrees.rootDirectory') });
      if (selected) change('rootDirectory', selected, 'immediate');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <WorktreeSettingsForm title={t('settings.worktrees.repositoryRules')} onFlush={form.flush}>
      <SettingsRow label={<label htmlFor={directoryId}>{t('settings.worktrees.rootDirectory')}</label>}>
        <TextField id={directoryId} value={draft.rootDirectory ?? ''} aria-invalid={!validDirectory(draft.rootDirectory)}
          placeholder={saved.defaultRootDirectory} onChange={(event) => {
            const directory = event.currentTarget.value || null;
            change('rootDirectory', directory, validDirectory(directory) ? 'blur' : 'invalid');
          }} />
        <IconButton label={t('settings.worktrees.chooseDirectory')} onClick={() => void chooseDirectory()}>
          <FolderOpen size={16} aria-hidden="true" />
        </IconButton>
      </SettingsRow>
      <SettingsToggle label={t('settings.worktrees.fetchBeforeCreate')} description={null}
        checked={draft.fetchBeforeCreate} onChange={(value) => change('fetchBeforeCreate', value, 'immediate')} />
      <SettingsToggle label={t('settings.worktrees.autoCleanup')} description={null}
        checked={draft.autoCleanup} onChange={(value) => change('autoCleanup', value, 'immediate')} />
      <SettingsRow label={<label htmlFor={retentionId}>{t('settings.worktrees.retainedWorktrees')}</label>}>
        <TextField id={retentionId} className="worktree-settings__count" type="number" min={1} max={1000}
          aria-invalid={!validRetention(draft.retainedWorktrees)}
          value={Number.isNaN(draft.retainedWorktrees) ? '' : draft.retainedWorktrees} onChange={(event) => {
            const count = event.currentTarget.valueAsNumber;
            // Saving the retention limit can immediately archive worktrees. Wait for the finished number.
            change('retainedWorktrees', count, validRetention(count) ? 'blur' : 'invalid');
          }} />
      </SettingsRow>
      <SettingsToggle label={t('settings.worktrees.confirmRemoval')} description={null}
        checked={draft.confirmRemoval} onChange={(value) => change('confirmRemoval', value, 'immediate')} />
    </WorktreeSettingsForm>
  );
}

function validDirectory(directory: string | null): boolean {
  if (directory === null) return true;
  const path = directory.trim();
  if (path.includes('\0')) return false;
  return path.startsWith('/') || (window.setsunaDesktop?.desktop.platform === 'win32' && /^(?:\\|[a-z]:[\\/])/iu.test(path));
}

function validRetention(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 1000;
}
