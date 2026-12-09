import type {
  WorkspaceProject, WorkspaceWorktree, WorkspaceWorktreeArchive, WorkspaceWorktreeEnvironment,
  WorkspaceWorktreeSettings, WorkspaceWorktreeSettingsState, WorkspaceWorktreeSetupUpdate, WorktreeSettingState,
} from '@setsuna-desktop/contracts';

export type CreatedWorkspaceFork = {
  workspaceId: string;
  path: string;
  /** Expose the checkout after setup and any originating conversation have been saved. */
  publish(): void;
  /** Only for rolling back a failed creation before the workspace reaches the user. */
  rollback(): Promise<void>;
};

export type WorkspaceFork = {
  createWorktree(workspacePath: string, project?: WorkspaceProject, signal?: AbortSignal): Promise<CreatedWorkspaceFork>;
  listWorktrees(project: WorkspaceProject): Promise<WorkspaceWorktree[]>;
  listArchives(project: WorkspaceProject): Promise<WorkspaceWorktreeArchive[]>;
  restoreArchive(project: WorkspaceProject, worktreeId: string): Promise<boolean>;
  reuseWorktree<T>(project: WorkspaceProject, worktreeId: string, bind: (workspaceId: string) => Promise<T>): Promise<T | undefined>;
  removeWorktree(
    project: WorkspaceProject,
    worktreeId: string,
    whileIdle: (worktree: WorkspaceWorktree, remove: (assertUnoccupied: () => Promise<void>) => Promise<void>) => Promise<void>,
    options?: { archive?: boolean; signal?: AbortSignal },
  ): Promise<boolean>;
  readSettings(projectId?: string): Promise<WorkspaceWorktreeSettingsState>;
  saveSettings(projectId: string, input: WorktreeSettingState<WorkspaceWorktreeSettings>): Promise<WorkspaceWorktreeSettingsState | undefined>;
  readEnvironment(projectId: string): Promise<WorktreeSettingState<WorkspaceWorktreeEnvironment>>;
  saveEnvironment(projectId: string, input: WorktreeSettingState<WorkspaceWorktreeEnvironment>): Promise<WorktreeSettingState<WorkspaceWorktreeEnvironment> | undefined>;
  getSetupCommand(projectId: string): Promise<string>;
  setSetupCommand(projectId: string, input: WorkspaceWorktreeSetupUpdate): Promise<string | undefined>;
  /** Resolves managed workspaces without registering sidebar projects. */
  getWorkspace(workspaceId: string, sourceProject?: WorkspaceProject): Promise<(WorkspaceProject & { sourceProjectId?: string }) | undefined>;
};
