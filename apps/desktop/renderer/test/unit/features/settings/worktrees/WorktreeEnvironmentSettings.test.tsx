// @vitest-environment happy-dom
import type { WorkspaceWorktreeEnvironment, WorkspaceWorktreeSettingsState, WorktreeSettingState } from '@setsuna-desktop/contracts';
import { composeRendererMessages } from '@setsuna-desktop/feature-core/renderer';
import { terminalRendererFeature } from '@setsuna-desktop/feature-terminal/renderer';
import { PageSessionProvider, SettingsPageNavigationProvider, ToastProvider } from '@setsuna-desktop/renderer-ui';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { WorktreeSettings, type WorktreeSettingsProps } from '../../../../../src/features/settings/worktrees/WorktreeSettings.js';
import { I18nProvider } from '../../../../../src/shared/i18n/I18nProvider.js';
import { hostMessages } from '../../../../../src/shared/i18n/messages.js';

type Environment = WorktreeSettingState<WorkspaceWorktreeEnvironment>;
const environment: Environment = { revision: 7, value: {
  name: 'Desktop', setup: { default: 'echo old setup', win32: 'Write-Output windows-setup' },
  cleanup: { default: 'echo default cleanup' },
} };
const policy: WorkspaceWorktreeSettingsState = { revision: 4, defaultRootDirectory: '/trees', value: {
  rootDirectory: null, retainedWorktrees: 15, fetchBeforeCreate: false, autoCleanup: true, confirmRemoval: true,
} };
const catalog = composeRendererMessages(hostMessages, [{ module: terminalRendererFeature }]);

function clientWith(overrides: Partial<WorktreeSettingsProps['client']>): WorktreeSettingsProps['client'] {
  return {
    getProjectWorktreeSettings: async () => policy, saveProjectWorktreeSettings: vi.fn(),
    getProjectWorktreeEnvironment: async () => environment, saveProjectWorktreeEnvironment: vi.fn(),
    getWorkspaceStatus: async () => ({ exists: true, readable: true, gitRoot: '/repo' }),
    listProjectWorktrees: async () => [], listProjectWorktreeArchives: async () => [],
    createProjectWorktree: vi.fn(), removeProjectWorktree: vi.fn(), restoreProjectWorktree: vi.fn(), ...overrides,
  };
}

function page(client: WorktreeSettingsProps['client'], projectId = 'desktop') {
  const project = { id: projectId, name: projectId, path: '/repo', createdAt: '', updatedAt: '' };
  return <I18nProvider initialLocale="en-US" messageCatalog={catalog}>
    <ToastProvider><PageSessionProvider><SettingsPageNavigationProvider value={{ path: ['worktrees', projectId], navigate: vi.fn() }}>
      <WorktreeSettings projects={[project]} client={client} />
    </SettingsPageNavigationProvider></PageSessionProvider></ToastProvider>
  </I18nProvider>;
}

afterEach(() => { cleanup(); vi.useRealTimers(); });

it('saves platform scripts in order when leaving during a write and reloads the final revision on return', async () => {
  let stored = environment;
  let finishSetup!: () => void;
  const pending = new Promise<void>((resolve) => { finishSetup = resolve; });
  const save = vi.fn(async (_projectId: string, input: Environment) => {
    if (input.revision === 7) await pending;
    stored = { ...input, revision: input.revision + 1 };
    return stored;
  });
  const client = clientWith({ getProjectWorktreeEnvironment: async () => stored, saveProjectWorktreeEnvironment: save });
  const user = userEvent.setup();
  const view = render(page(client));
  const setup = await screen.findByRole('textbox', { name: 'Setup script' });
  await user.click(setup);
  fireEvent.change(setup, { target: { value: 'echo new setup' } });
  await user.click(screen.getByRole('button', { name: 'Cleanup script' }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  await user.click(screen.getByRole('combobox', { name: 'Script platform' }));
  await user.click(await screen.findByRole('option', { name: 'Windows' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Cleanup script' }), { target: { value: 'Write-Output windows-cleanup' } });
  view.rerender(page(client, 'other-project'));
  view.rerender(page(client));

  await act(async () => finishSetup());
  expect(save).toHaveBeenLastCalledWith('desktop', {
    revision: 8, value: {
      name: 'Desktop', setup: { default: 'echo new setup', win32: 'Write-Output windows-setup' },
      cleanup: { default: 'echo default cleanup', win32: 'Write-Output windows-cleanup' },
    },
  });
  expect(save).toHaveBeenCalledTimes(2);
  expect((await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Setup script' })).value).toBe('echo new setup');
});

it('recovers the failed draft on return and continues editing the revision saved by retry', async () => {
  let stored = environment;
  let fail!: (error: Error) => void;
  const firstWrite = new Promise<Environment>((_, reject) => { fail = reject; });
  const save = vi.fn<WorktreeSettingsProps['client']['saveProjectWorktreeEnvironment']>()
    .mockReturnValueOnce(firstWrite)
    .mockImplementation(async (_projectId, input) => {
      stored = { ...input, revision: input.revision + 1 };
      return stored;
    });
  const client = clientWith({
    getProjectWorktreeEnvironment: async (projectId) => projectId === 'desktop' ? stored : environment,
    saveProjectWorktreeEnvironment: save,
  });
  const view = render(page(client));
  const script = await screen.findByRole('textbox', { name: 'Setup script' });
  vi.useFakeTimers();
  fireEvent.change(script, { target: { value: 'echo first' } });
  fireEvent.change(script, { target: { value: 'echo final' } });
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  vi.useRealTimers();
  const expected = { revision: 7, value: { ...environment.value, setup: { ...environment.value.setup, default: 'echo final' } } };
  expect(save).toHaveBeenCalledExactlyOnceWith('desktop', expected);

  view.rerender(page(client, 'other-project'));
  await act(async () => fail(new Error('Disk unavailable')));
  view.rerender(page(client));
  expect((await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Setup script' })).value).toBe('echo final');
  await userEvent.setup().click(await screen.findByRole('button', { name: 'Retry' }));
  expect(save.mock.calls).toEqual([['desktop', expected], ['desktop', expected]]);
  const name = screen.getByRole('textbox', { name: 'Name' });
  fireEvent.change(name, { target: { value: 'Renamed' } });
  await act(async () => { fireEvent.blur(name); });
  expect(save).toHaveBeenLastCalledWith('desktop', { revision: 8, value: { ...expected.value, name: 'Renamed' } });
});

it('waits for the finished retention limit when creating a checkout after returning to the project', async () => {
  let stored = policy;
  const retentionAtCreation: number[] = [];
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  const client = clientWith({
    saveProjectWorktreeSettings: vi.fn(async (_projectId, input) => {
      await pending;
      stored = { ...input, defaultRootDirectory: '/trees', revision: input.revision + 1 };
      return stored;
    }),
    createProjectWorktree: vi.fn(async () => {
      retentionAtCreation.push(stored.value.retainedWorktrees);
      return { id: 'created' };
    }),
  });
  const view = render(page(client));
  const count = await screen.findByRole('spinbutton', { name: 'Worktrees to keep' });
  vi.useFakeTimers();
  fireEvent.change(count, { target: { value: '1' } });
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  fireEvent.change(count, { target: { value: '' } });
  fireEvent.blur(count);
  expect(client.saveProjectWorktreeSettings).not.toHaveBeenCalled();

  fireEvent.change(count, { target: { value: '12' } });
  await act(async () => { fireEvent.keyDown(count, { key: 'Enter' }); });
  expect(client.saveProjectWorktreeSettings).toHaveBeenCalledExactlyOnceWith('desktop', {
    revision: 4, value: { ...policy.value, retainedWorktrees: 12 },
  });
  vi.useRealTimers();
  view.rerender(page(client, 'other-project'));
  view.rerender(page(client));
  const create = screen.getByRole<HTMLButtonElement>('button', { name: 'New worktree' });
  await waitFor(() => expect(create.disabled).toBe(false));
  await act(async () => { fireEvent.click(create); });
  expect(client.createProjectWorktree).not.toHaveBeenCalled();
  await act(async () => finish());
  expect(retentionAtCreation).toEqual([12]);
  expect(client.createProjectWorktree).toHaveBeenCalledExactlyOnceWith('desktop');
});
