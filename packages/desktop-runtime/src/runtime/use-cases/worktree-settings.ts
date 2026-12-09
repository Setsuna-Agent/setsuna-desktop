import { WORKTREE_SETUP_COMMAND_MAX_LENGTH } from '@setsuna-desktop/contracts';
import path from 'node:path';
import { z } from 'zod';
import type { RuntimeContainer } from '../runtime-factory.js';
import { RuntimeUseCaseError } from './errors.js';
import { requireWorktreeProject, scheduleWorktreeCleanup, setupCommand, type WorktreeSettingsRuntime } from './workspace-worktrees.js';

const revision = z.number().int().min(0);
const directory = z.string().trim().refine((value) => path.isAbsolute(value) && !value.includes('\0'))
  .transform((value) => path.resolve(value));
const settingsUpdate = z.object({
  revision,
  value: z.object({
    rootDirectory: directory.nullable(),
    fetchBeforeCreate: z.boolean(),
    autoCleanup: z.boolean(),
    retainedWorktrees: z.number().int().min(1).max(1000),
    confirmRemoval: z.boolean(),
  }),
});
const command = z.string().max(WORKTREE_SETUP_COMMAND_MAX_LENGTH).refine((value) => !value.includes('\0'))
  .transform((value) => setupCommand(value) || undefined);
const scripts = z.object({ default: command.optional(), darwin: command.optional(), win32: command.optional() });
const environmentUpdate = z.object({
  revision,
  value: z.object({ name: z.string().trim().min(1).max(80), setup: scripts, cleanup: scripts }),
});

type WorktreeConfigurationRuntime = Pick<RuntimeContainer, 'workspaceProjects' | 'workspaceFork'>;

export async function readRuntimeWorktreeSettings(runtime: WorktreeConfigurationRuntime, projectId: string) {
  const project = await requireWorktreeProject(runtime, projectId);
  return runtime.workspaceFork.readSettings(project.id);
}

export async function saveRuntimeWorktreeSettings(runtime: WorktreeSettingsRuntime, projectId: string, input: unknown) {
  const project = await requireWorktreeProject(runtime, projectId);
  const parsed = settingsUpdate.safeParse(input);
  if (!parsed.success) throw new RuntimeUseCaseError('invalid_input', 'Check the worktree directory and retention settings.');
  const saved = await runtime.workspaceFork.saveSettings(project.id, parsed.data);
  if (!saved) throw new RuntimeUseCaseError('conflict', 'Worktree settings changed in another window. Reopen Settings to load them.');
  runtime.worktreeMaintenance.cancelProject(project.id);
  if (project.path && saved.value.autoCleanup) scheduleWorktreeCleanup(runtime, project.id);
  return saved;
}

export async function readRuntimeWorktreeEnvironment(runtime: WorktreeConfigurationRuntime, projectId: string) {
  const project = await requireWorktreeProject(runtime, projectId);
  const state = await runtime.workspaceFork.readEnvironment(project.id);
  return { ...state, value: { ...state.value, name: state.value.name || project.name } };
}

export async function saveRuntimeWorktreeEnvironment(runtime: WorktreeConfigurationRuntime, projectId: string, input: unknown) {
  await requireWorktreeProject(runtime, projectId);
  const parsed = environmentUpdate.safeParse(input);
  if (!parsed.success) throw new RuntimeUseCaseError('invalid_input', 'Check the environment name and script lengths.');
  const saved = await runtime.workspaceFork.saveEnvironment(projectId, parsed.data);
  if (!saved) throw new RuntimeUseCaseError('conflict', 'This environment changed in another window. Reopen it to load the latest scripts.');
  return saved;
}
