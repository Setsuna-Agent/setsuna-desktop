import type {
  WorkspaceWorktreeEnvironment, WorkspaceWorktreeSettings, WorkspaceWorktreeSettingsState,
  WorkspaceWorktreeSetupUpdate, WorktreeScripts, WorktreeSettingState,
} from '@setsuna-desktop/contracts';
import path from 'node:path';
import { assertSafeRuntimeId } from '../../security/runtime-id.js';
import { withFileStateUpdate } from '../store/file-state-coordinator.js';
import { readJsonFile, writeJsonFile } from '../store/json-file.js';

const defaultSettings: WorkspaceWorktreeSettings = {
  rootDirectory: null, fetchBeforeCreate: false, autoCleanup: false, retainedWorktrees: 15, confirmRemoval: true,
};
type ProjectWorktreeSettings = WorktreeSettingState<WorkspaceWorktreeSettings>;
type StoredWorktreeSettings = { projects: Record<string, ProjectWorktreeSettings> };
type LegacyWorktreeSettings = WorktreeSettingState<WorkspaceWorktreeSettings & {
  repositoryRules: Record<string, Partial<Omit<WorkspaceWorktreeSettings, 'rootDirectory'>>>;
}>;

const currentPlatform = process.platform === 'darwin' || process.platform === 'win32' ? process.platform : 'default';

export function worktreeScriptForPlatform(scripts: WorktreeScripts): string {
  return scripts[currentPlatform] ?? scripts.default ?? '';
}

export class WorktreeConfiguration {
  constructor(
    private readonly root: string,
    private readonly listProjectIds: () => Promise<readonly string[]>,
  ) {}

  async readSettings(projectId?: string): Promise<WorkspaceWorktreeSettingsState> {
    const fallback = { revision: 0, value: defaultSettings, defaultRootDirectory: this.root };
    if (!projectId) return fallback;
    const stored = await this.readSettingsFile();
    const settings = 'projects' in stored ? stored
      : await withFileStateUpdate(this.settingsFile, () => this.readOrMigrateSettings());
    return { ...(settings.projects[projectId] ?? fallback), defaultRootDirectory: this.root };
  }

  saveSettings(projectId: string, input: ProjectWorktreeSettings): Promise<WorkspaceWorktreeSettingsState | undefined> {
    return withFileStateUpdate(this.settingsFile, async () => {
      const { projects } = await this.readOrMigrateSettings();
      if (input.revision !== (projects[projectId]?.revision ?? 0)) return undefined;
      const saved = { revision: input.revision + 1, value: input.value };
      await writeJsonFile(this.settingsFile, { projects: { ...projects, [projectId]: saved } });
      return { ...saved, defaultRootDirectory: this.root };
    });
  }

  private readSettingsFile() {
    return readJsonFile<StoredWorktreeSettings | LegacyWorktreeSettings>(this.settingsFile, { projects: {} });
  }

  /** Called under the settings file lock so migration and edits cannot overwrite each other. */
  private async readOrMigrateSettings(): Promise<StoredWorktreeSettings> {
    const stored = await this.readSettingsFile();
    if ('projects' in stored) return stored;
    const { repositoryRules, ...previousDefaults } = stored.value;
    const projects = Object.fromEntries((await this.listProjectIds()).map((id) => [id, {
      revision: stored.revision,
      value: { ...previousDefaults, ...repositoryRules[id] },
    }]));
    const settings = { projects };
    await writeJsonFile(this.settingsFile, settings);
    return settings;
  }

  async readEnvironment(projectId: string): Promise<WorktreeSettingState<WorkspaceWorktreeEnvironment>> {
    const saved = await readJsonFile<WorktreeSettingState<WorkspaceWorktreeEnvironment> | WorktreeScripts>(
      this.environmentFile(projectId), {},
    );
    // The original setup-only file stored the script directly under its platform key.
    return 'revision' in saved ? saved : { revision: 0, value: { name: '', setup: saved, cleanup: {} } };
  }

  saveEnvironment(projectId: string, input: WorktreeSettingState<WorkspaceWorktreeEnvironment>): Promise<WorktreeSettingState<WorkspaceWorktreeEnvironment> | undefined> {
    const file = this.environmentFile(projectId);
    return withFileStateUpdate(file, async () => {
      const current = await this.readEnvironment(projectId);
      if (input.revision !== current.revision) return undefined;
      const saved = { revision: current.revision + 1, value: input.value };
      await writeJsonFile(file, saved, { mode: 0o600 });
      return saved;
    });
  }

  async readSetupCommand(projectId: string): Promise<string> {
    return worktreeScriptForPlatform((await this.readEnvironment(projectId)).value.setup);
  }

  saveSetupCommand(projectId: string, input: WorkspaceWorktreeSetupUpdate): Promise<string | undefined> {
    const file = this.environmentFile(projectId);
    return withFileStateUpdate(file, async () => {
      const { revision, value } = await this.readEnvironment(projectId);
      const previous = worktreeScriptForPlatform(value.setup);
      if (input.command === previous) return previous;
      if (input.previousCommand !== previous) return undefined;
      await writeJsonFile(file, {
        revision: revision + 1, value: { ...value, setup: { ...value.setup, [currentPlatform]: input.command } },
      }, { mode: 0o600 });
      return input.command;
    });
  }

  private get settingsFile(): string { return path.join(this.root, 'settings.json'); }

  private environmentFile(projectId: string): string {
    return path.join(this.root, 'setup', `${assertSafeRuntimeId(projectId, 'Project id')}.json`);
  }
}
