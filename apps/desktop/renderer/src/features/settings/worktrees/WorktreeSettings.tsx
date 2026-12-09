import type {
  WorkspaceProject,
  WorkspaceWorktree,
} from '@setsuna-desktop/contracts';
import { useSettingsPageNavigation } from '@setsuna-desktop/renderer-ui';
import { useEffect, useRef } from 'react';
import { useTerminalActionsHost } from '../../../composition/TerminalWorkspaceFeatureBoundary.js';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { EmptyState } from '../../../shared/ui/primitives.js';
import { ProjectIcon } from '../../../shared/ui/ProjectIcon.js';
import { SettingsPageLayout } from '../../../shared/ui/SettingsPageLayout.js';
import { SettingsGroup, SettingsNavigationRow, SettingsSection } from '../../../shared/ui/SettingsViewUi.js';
import { ProjectWorktreeList } from './ProjectWorktreeList.js';
import { WorktreeEnvironmentActions, WorktreeEnvironmentSettings } from './WorktreeEnvironmentSettings.js';
import { WorktreePolicySettings } from './WorktreePolicySettings.js';
import { useProjectWorktrees, type ProjectWorktreeClient } from './useProjectWorktrees.js';
import { useProjectWorktreeForms, type WorktreeFormClient } from './useProjectWorktreeForms.js';
import './settings-worktrees.css';

export type WorktreeSettingsProps = {
  client: ProjectWorktreeClient & WorktreeFormClient;
  projects: readonly WorkspaceProject[];
  onChatInWorktree?(projectId: string, worktree: WorkspaceWorktree): Promise<void>;
};

export function WorktreeSettings({ client, projects, onChatInWorktree }: WorktreeSettingsProps) {
  const { t } = useI18n();
  const { path, navigate } = useSettingsPageNavigation();
  const terminalProject = useTerminalActionsHost()?.selection?.project;
  const title = t('settings.section.worktrees');
  const [section, projectId] = path;
  const project = projects.find(({ id }) => id === projectId);

  // Temporary terminal workspaces can still edit their own shortcut actions.
  if (section === 'environment' && !project && terminalProject && terminalProject.id === projectId) {
    return <SettingsPageLayout title={terminalProject.name} parent={{ label: title, onBack: () => navigate([]) }}>
      <WorktreeEnvironmentActions projectId={terminalProject.id} />
    </SettingsPageLayout>;
  }

  if (project) {
    return <SettingsPageLayout title={project.name} parent={{ label: title, onBack: () => navigate([]) }}>
      <WorktreeProjectPanel key={JSON.stringify([project.id, project.path])} project={project}
        client={client} onChatInWorktree={onChatInWorktree} openEnvironment={section === 'environment'} />
    </SettingsPageLayout>;
  }

  return <SettingsPageLayout title={title}>
    <SettingsGroup>
      {projects.length ? projects.map((item) => (
        <SettingsNavigationRow key={item.id} label={item.name} icon={<ProjectIcon icon={item.icon} size={16} />}
          onClick={() => navigate(['worktrees', item.id])} />
      )) : <EmptyState title={t('settings.worktrees.noProjects')} />}
    </SettingsGroup>
  </SettingsPageLayout>;
}

function WorktreeProjectPanel({ client, project, openEnvironment, onChatInWorktree }: {
  client: WorktreeSettingsProps['client'];
  project: WorkspaceProject;
  openEnvironment: boolean;
  onChatInWorktree: WorktreeSettingsProps['onChatInWorktree'];
}) {
  const { policy, environment, flush } = useProjectWorktreeForms(client, project.id);
  const worktrees = useProjectWorktrees(client, project.id, flush);
  const environmentSection = useRef<HTMLDivElement>(null);
  const worktreesLoaded = worktrees.inventory !== null || !worktrees.busy;
  useEffect(() => {
    // Worktree rows above this section can change its position during the first load.
    if (openEnvironment && worktreesLoaded) environmentSection.current?.scrollIntoView({ block: 'start' });
  }, [openEnvironment, worktreesLoaded]);
  const confirmRemoval = policy?.draft.confirmRemoval ?? true;

  return <SettingsSection>
    <ProjectWorktreeList projectId={project.id} controls={worktrees} confirmRemoval={confirmRemoval}
      onChatInWorktree={onChatInWorktree} />
    <div ref={environmentSection}>
      <WorktreeEnvironmentSettings form={environment} projectId={project.id} />
    </div>
    {policy ? <WorktreePolicySettings form={policy} /> : null}
  </SettingsSection>;
}
