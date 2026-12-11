import { workspacePathName, type WorkspaceProject, type WorkspaceWorktree } from '@setsuna-desktop/contracts';
import { ToastNotice, Button, Dropdown, Popover, TextField } from '@setsuna-desktop/renderer-ui';
import { Check, Laptop, Plus, Search, Split, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useI18n, type Translate } from '../../../shared/i18n/I18nProvider.js';
import { ProjectIcon } from '../../../shared/ui/ProjectIcon.js';
import type { ChatStarterLocationChoice } from '../session/chatDraftRecovery.js';

export type ChatStarterProjectSelection = {
  projects: WorkspaceProject[];
  onSelectProject(projectId: string | null): Promise<void>;
  onCreateProject(): void;
};

export type ChatStarterLocationDraft = {
  value: ChatStarterLocationChoice;
  onChange(value: ChatStarterLocationChoice): void;
};

export type ChatStarterLocationSelection = ChatStarterLocationDraft & {
  worktrees: WorkspaceWorktree[];
  canCreateWorktree: boolean;
  disabled: boolean;
  onOpen(): void;
};

export function ChatStarterWorkspace({ activeProject, projects, children, locationSelection, onSelectProject, onCreateProject }: ChatStarterProjectSelection & {
  activeProject?: WorkspaceProject;
  children?: ReactNode;
  locationSelection?: ChatStarterLocationSelection;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const search = query.trim().toLocaleLowerCase();
  const matches = projects.filter((project) => !search || `${project.name}\n${project.path ?? ''}`.toLocaleLowerCase().includes(search));

  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setQuery('');
      setError(null);
    }
  };
  const selectProject = async (projectId: string | null) => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await onSelectProject(projectId);
      changeOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  };

  return <div className="chat-starter-workspace">
    <Popover open={open} onOpenChange={changeOpen} placement="topLeft" className="sd-menu-surface sd-picker" content={<>
      <label className="sd-picker__search">
        <Search size={14} aria-hidden="true" />
        <TextField value={query} aria-label={t('chat.starter.searchProjects')} placeholder={t('chat.starter.searchProjects')} onChange={(event) => setQuery(event.currentTarget.value)} />
      </label>
      <div className="sd-picker__list">
        {matches.map((project) => <Button
          key={project.id} variant="ghost" className="sd-picker__item"
          disabled={pending} title={project.path} aria-current={project.id === activeProject?.id ? 'true' : undefined}
          onClick={() => void selectProject(project.id)}
        >
          <ProjectIcon icon={project.icon} size={14} />
          <span>{project.name}</span>
          {project.id === activeProject?.id ? <Check size={14} aria-hidden="true" /> : null}
        </Button>)}
        {!matches.length ? <div className="sd-picker__empty">{t('chat.starter.noMatchingProjects')}</div> : null}
      </div>
      <div className="sd-picker__actions">
        <Button variant="ghost" className="sd-picker__item" disabled={pending} onClick={() => { changeOpen(false); onCreateProject(); }}>
          <Plus size={14} aria-hidden="true" /><span>{t('sidebar.createProject')}</span>
        </Button>
        <Button variant="ghost" className="sd-picker__item" disabled={pending} aria-current={!activeProject ? 'true' : undefined} onClick={() => void selectProject(null)}>
          <X size={14} aria-hidden="true" /><span>{t('chat.starter.noProject')}</span>
          {!activeProject ? <Check size={14} aria-hidden="true" /> : null}
        </Button>
      </div>
      {error ? <ToastNotice message={error} /> : null}
    </>}>
      <Button variant="ghost" className="chat-starter-workspace__project sd-picker-trigger" aria-label={t('chat.starter.switchProject')} title={activeProject?.path} disabled={pending}>
        <ProjectIcon icon={activeProject?.icon} size={14} />
        <span>{activeProject?.name ?? t('chat.starter.noProject')}</span>
      </Button>
    </Popover>
    {locationSelection ? <ChatStarterLocation {...locationSelection} /> : null}
    {children}
  </div>;
}

function ChatStarterLocation({ value, worktrees, canCreateWorktree, disabled, onOpen, onChange }: ChatStarterLocationSelection) {
  const { t } = useI18n();
  const selectedKey = typeof value === 'string' ? value : value.id;
  const label = typeof value === 'string'
    ? t(value === 'worktree' ? 'chat.starter.newWorktree' : 'chat.starter.local') : worktreeLabel(value, t);
  return <Dropdown
    disabled={disabled}
    placement="topLeft"
    onOpenChange={(open) => { if (open) onOpen(); }}
    menu={{ selectedKeys: [selectedKey], items: [{
      type: 'group', label: t('chat.starter.location'), children: [
        { key: 'local', label: t('chat.starter.local'), icon: <Laptop size={14} />,
          onClick: () => onChange('local') },
        { key: 'worktree', label: t('chat.starter.newWorktree'), icon: <Split size={14} />,
          disabled: !canCreateWorktree,
          tooltip: canCreateWorktree ? undefined : t('chat.fork.requiresGit'),
          onClick: () => onChange('worktree') },
      ],
    }, ...(worktrees.length ? [
      { type: 'divider' as const },
      ...worktrees.map((worktree) => ({
        key: worktree.id, label: worktreeLabel(worktree, t), icon: <Split size={14} />, tooltip: worktree.path,
        onClick: () => onChange(worktree),
      })),
    ] : [])] }}
  >
    <Button variant="ghost" className="sd-picker-trigger" disabled={disabled} aria-label={t('chat.starter.location')}
      aria-description={label} title={typeof value === 'string' ? undefined : `${label}\n${value.path}`}>
      {value === 'local' ? <Laptop size={14} aria-hidden="true" /> : <Split size={14} aria-hidden="true" />}
      <span>{label}</span>
    </Button>
  </Dropdown>;
}

function worktreeLabel(worktree: WorkspaceWorktree, t: Translate): string {
  return worktree.branch ?? t('chat.starter.detachedWorktree', {
    commit: worktree.head.slice(0, 7),
    name: workspacePathName(worktree.gitRoot),
  });
}
