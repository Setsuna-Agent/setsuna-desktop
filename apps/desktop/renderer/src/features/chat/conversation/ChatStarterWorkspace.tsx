import type { WorkspaceProject, WorkspaceWorktree } from '@setsuna-desktop/contracts';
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
  const worktreeTitle = typeof value === 'object' ? `${label}\n${value.path}` : undefined;
  const worktreeItems = worktreeMenuItems(worktrees, t, onChange);
  return <Dropdown
    disabled={disabled}
    placement="topLeft"
    rootClassName="chat-starter-workspace__location-menu"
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
    }, ...(worktreeItems.length ? [
      { type: 'divider' as const },
      ...worktreeItems,
    ] : [])] }}
  >
    <Button variant="ghost" className="sd-picker-trigger" disabled={disabled} aria-label={t('chat.starter.location')}
      aria-description={worktreeTitle ?? label} title={worktreeTitle}>
      {value === 'local' ? <Laptop size={14} aria-hidden="true" /> : <Split size={14} aria-hidden="true" />}
      <span>{label}</span>
    </Button>
  </Dropdown>;
}

function worktreeLabel(worktree: WorkspaceWorktree, t: Translate): string {
  return worktree.branch ?? t('chat.starter.detachedWorktree', { commit: worktree.head.slice(0, 7) });
}

function worktreeMenuItems(worktrees: WorkspaceWorktree[], t: Translate, onSelect: (worktree: WorkspaceWorktree) => void) {
  const options = worktrees.map((worktree) => ({
    worktree, label: worktreeLabel(worktree, t), parts: worktree.gitRoot.split(/[\\/]+/u).filter(Boolean),
  }));
  return options.map(({ worktree, label, parts }) => {
    const peers = options.filter((other) => other.label === label && other.worktree.id !== worktree.id);
    let length = 1;
    // Detached checkouts can share both a commit and a repository name. Show just enough of the path to distinguish them.
    while (length < parts.length && peers.some((peer) => peer.parts.slice(-length).join('/') === parts.slice(-length).join('/'))) length++;
    const directory = parts.slice(-length).join('/') || worktree.gitRoot;
    return {
      key: worktree.id, label: peers.length ? `${label} · ${directory}` : label,
      icon: <Split size={14} />, tooltip: worktree.path, onClick: () => onSelect(worktree),
    };
  });
}
