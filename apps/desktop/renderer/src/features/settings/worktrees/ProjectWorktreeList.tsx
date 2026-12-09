import { workspacePathName, type WorkspaceWorktree } from '@setsuna-desktop/contracts';
import { Button, Dropdown, IconButton, useConfirm, useToast } from '@setsuna-desktop/renderer-ui';
import { FolderOpen, GitBranch, MessageSquarePlus, MoreHorizontal, Plus, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { EmptyState } from '../../../shared/ui/primitives.js';
import { SettingsGroup } from '../../../shared/ui/SettingsViewUi.js';
import { SettingsPathValue } from '../components/SettingsPathValue.js';
import type { ProjectWorktreeInventory } from './useProjectWorktrees.js';

function ProjectWorktreeTools({ controls }: { controls: ProjectWorktreeInventory }) {
  const { t } = useI18n();
  const { busy, creating, create, refresh, inventory } = controls;
  return <div className="worktree-settings__tools">
    <IconButton label={t('settings.worktrees.refresh')} disabled={busy} onClick={() => void refresh()}>
      <RefreshCw size={16} aria-hidden="true" />
    </IconButton>
    <Button icon={<Plus size={14} aria-hidden="true" />} loading={creating}
      disabled={busy || !inventory?.canCreate} onClick={() => void create()}>
      {t('settings.worktrees.create')}
    </Button>
  </div>;
}

export function ProjectWorktreeList({ projectId, controls, confirmRemoval, onChatInWorktree }: {
  projectId: string;
  controls: ProjectWorktreeInventory;
  confirmRemoval: boolean;
  onChatInWorktree?(projectId: string, worktree: WorkspaceWorktree): Promise<void>;
}) {
  const { t } = useI18n();
  const confirm = useConfirm();
  const toast = useToast();
  const listId = useId();
  const archivesId = useId();
  const { inventory, busy, remove, restore, startChat } = controls;
  const openWorktree = async (gitRoot: string) => {
    try {
      const result = await window.setsunaDesktop?.desktop.openPath(gitRoot);
      if (!result?.ok) throw new Error(result?.error || t('chat.mention.openDirectoryUnsupported'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };
  const removeWorktree = async (worktree: WorkspaceWorktree) => {
    if (confirmRemoval && !await confirm({
      danger: true,
      title: t('settings.worktrees.removeTitle'),
      description: t('settings.worktrees.removeDescription', { path: worktree.gitRoot }),
      confirmLabel: t('settings.worktrees.remove'),
    })) return;
    await remove(worktree.id);
  };

  return <>
    <section aria-labelledby={listId} aria-busy={busy}>
      <SettingsGroup title={<h2 id={listId} className="worktree-settings__heading">{t('settings.section.worktrees')}</h2>}
        action={<ProjectWorktreeTools controls={controls} />}>
        {inventory && (inventory.worktrees.length ? <ul className="worktree-settings__entries">
          {inventory.worktrees.map((worktree) => (
            <WorktreeRow key={worktree.id} name={worktree.branch} directory={worktree.gitRoot}>
              {onChatInWorktree ? <Button size="small" className="worktree-settings__chat-action"
                icon={<MessageSquarePlus size={14} aria-hidden="true" />} disabled={busy}
                aria-label={t('settings.worktrees.startChat')} title={t('settings.worktrees.startChat')}
                onClick={() => void startChat(() => onChatInWorktree(projectId, worktree))}>
                <span>{t('sidebar.newChat')}</span>
              </Button> : null}
              <Dropdown placement="bottomRight" menu={{ items: [
                { key: 'open', label: t('settings.worktrees.openFolder'), icon: <FolderOpen size={15} />, onClick: () => void openWorktree(worktree.gitRoot) },
                worktree.canRemove && { type: 'divider' },
                worktree.canRemove && { key: 'remove', label: t('settings.worktrees.remove'), disabled: busy, danger: true,
                  icon: <Trash2 size={15} />, onClick: () => void removeWorktree(worktree) },
              ] }}>
                <IconButton label={t('sidebar.moreActions')}><MoreHorizontal size={16} aria-hidden="true" /></IconButton>
              </Dropdown>
            </WorktreeRow>
          ))}
        </ul> : <EmptyState title={t('settings.worktrees.empty')} />)}
      </SettingsGroup>
    </section>
    {inventory?.archives.length ? <SettingsGroup title={
      <h2 id={archivesId} className="worktree-settings__heading">{t('settings.worktrees.snapshots')}</h2>
    }>
      <ul className="worktree-settings__entries" aria-labelledby={archivesId} aria-busy={busy}>
        {inventory.archives.map((archive) => (
          <WorktreeRow key={archive.id} directory={archive.gitRoot}>
            <IconButton label={t('settings.worktrees.restore')} disabled={busy} onClick={() => void restore(archive.id)}>
              <RotateCcw size={16} aria-hidden="true" />
            </IconButton>
          </WorktreeRow>
        ))}
      </ul>
    </SettingsGroup> : null}
  </>;
}

function WorktreeRow({ directory, name, children }: {
  directory: string; name?: string; children: ReactNode;
}) {
  const label = name ?? workspacePathName(directory);
  return <li className="chat-user-settings__row chat-user-settings__path-row">
    <span className="chat-user-settings__row-label">
      <GitBranch size={14} aria-hidden="true" />
      <span className="worktree-settings__checkout-name" title={label}>{label}</span>
    </span>
    <div className="chat-user-settings__path-actions">{children}</div>
    <SettingsPathValue kind="directory" path={directory} />
  </li>;
}
