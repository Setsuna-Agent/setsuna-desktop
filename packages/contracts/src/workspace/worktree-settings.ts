export type WorkspaceWorktreeSettings = {
  rootDirectory: string | null;
  fetchBeforeCreate: boolean;
  autoCleanup: boolean;
  retainedWorktrees: number;
  confirmRemoval: boolean;
};

export type WorktreeSettingState<T> = { revision: number; value: T };
export type WorkspaceWorktreeSettingsState = WorktreeSettingState<WorkspaceWorktreeSettings> & {
  defaultRootDirectory: string;
};
export type WorktreeScriptPlatform = 'default' | 'darwin' | 'win32';
export type WorktreeScripts = Partial<Record<WorktreeScriptPlatform, string>>;
export type WorktreeScriptKind = 'setup' | 'cleanup';

export type WorkspaceWorktreeEnvironment = {
  name: string;
  setup: WorktreeScripts;
  cleanup: WorktreeScripts;
};

export type WorkspaceWorktreeArchive = {
  id: string;
  gitRoot: string;
  head: string;
  archivedAt: string;
};

/** Runtime holds this authenticated native request open while removing a checkout. */
export const DESKTOP_WORKTREE_REMOVAL_GUARD_PATH = '/v1/worktrees/removal-guard';
