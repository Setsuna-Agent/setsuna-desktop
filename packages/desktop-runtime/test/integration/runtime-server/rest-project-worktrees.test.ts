import type {
  WorkspaceWorktree, WorkspaceWorktreeArchive, WorkspaceWorktreeEnvironment, WorkspaceWorktreeSettingsState, WorktreeSettingState,
} from '@setsuna-desktop/contracts';
import { execFile } from 'node:child_process';
import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRuntimeServerTestHarness, type RuntimeServerTestHarness } from '../../support/runtime-server/harness.js';
import { createDelayedOpenAiCaptureServer, withTimeout } from '../../support/runtime-server/shared.js';

const execFileAsync = promisify(execFile);

describe('project worktrees over REST', () => {
  let harness: RuntimeServerTestHarness;
  let repository: string;

  beforeEach(async () => {
    harness = await createRuntimeServerTestHarness();
    repository = path.join(harness.runtimeDataDir, 'repository');
    await mkdir(path.join(repository, 'app'), { recursive: true });
    await writeFile(path.join(repository, 'app', 'code.txt'), 'committed');
    await git('init');
    await git('add', '.');
    await git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-m', 'Initial');
  });

  afterEach(async () => {
    await harness.close();
  });

  async function git(...args: string[]): Promise<string> {
    return (await execFileAsync('git', ['-c', 'core.hooksPath=', ...args], { cwd: repository })).stdout;
  }

  async function addProject(projectPath: string): Promise<string> {
    const project = await harness.runtimeFetch('/v1/projects', { method: 'POST', body: JSON.stringify({ path: projectPath }) });
    return project.id;
  }

  function list(projectId: string): Promise<WorkspaceWorktree[]> {
    return harness.runtimeFetch(`/v1/projects/${projectId}/worktrees`);
  }

  function createWorktree(projectId: string): Promise<{ id: string }> {
    return harness.runtimeFetch(`/v1/projects/${projectId}/worktrees`, { method: 'POST' });
  }

  function removeWorktree(projectId: string, worktreeId: string) {
    return harness.runtimeFetch(`/v1/projects/${projectId}/worktrees/${worktreeId}`, { method: 'DELETE' });
  }

  function createThread(input: { projectId: string; existingWorktreeId?: string; workspaceMode?: 'worktree' }) {
    return harness.runtimeFetch('/v1/threads', { method: 'POST', body: JSON.stringify(input) });
  }

  const settingsPath = (projectId: string) => `/v1/projects/${projectId}/worktree-settings`;
  const environmentPath = (projectId: string) => `/v1/projects/${projectId}/worktree-environment`;
  const archivesPath = (projectId: string) => `/v1/projects/${projectId}/worktree-archives`;
  const put = (url: string, body: unknown) => harness.runtimeFetch(url, { method: 'PUT', body: JSON.stringify(body) });

  it('attaches a Git checkout under the selected project and rejects a replacement at the old path', async () => {
    const projectId = await addProject(path.join(repository, 'app'));
    const rootProjectId = await addProject(repository);
    const checkout = path.join(harness.runtimeDataDir, 'linked checkout');
    await git('worktree', 'add', '-b', 'linked-branch', checkout);
    const gitRoot = await realpath(checkout);
    const [worktree] = await list(projectId);
    expect(worktree).toMatchObject({ gitRoot, path: path.join(gitRoot, 'app'), branch: 'linked-branch' });
    const before = await git('worktree', 'list', '--porcelain');
    await expect(createThread({ projectId: rootProjectId, existingWorktreeId: worktree.id })).rejects.toThrow('unavailable for this project');

    const thread = await createThread({ projectId, existingWorktreeId: worktree.id });
    expect(thread).toMatchObject({ projectId, workspaceId: worktree.id });
    await expect(harness.runtimeFetch(`/v1/workspace/status?threadId=${thread.id}`)).resolves.toMatchObject({
      gitRoot, exists: true, project: { path: worktree.path, id: worktree.id },
    });
    await expect(git('worktree', 'list', '--porcelain')).resolves.toBe(before);

    await git('worktree', 'remove', checkout);
    await mkdir(path.join(checkout, 'app'), { recursive: true });
    await expect(list(projectId)).resolves.toEqual([]);
    await expect(harness.runtimeFetch(`/v1/workspace/status?threadId=${thread.id}`)).resolves.toMatchObject({
      project: { id: worktree.id }, exists: false, readable: false,
    });
    await expect(createThread({ projectId, existingWorktreeId: worktree.id })).rejects.toThrow('unavailable for this project');
    await rm(checkout, { recursive: true });
    await git('worktree', 'add', '-b', 'replacement-branch', checkout);
    const [replacement] = await list(projectId);
    expect(replacement.branch).toBe('replacement-branch');
    await expect(harness.runtimeFetch(`/v1/workspace/status?threadId=${thread.id}`)).resolves.toMatchObject({ exists: false });
    await expect(removeWorktree(projectId, worktree.id)).rejects.toThrow('unavailable for this project');
    await expect(createThread({ projectId, existingWorktreeId: replacement.id })).resolves.toMatchObject({ workspaceId: replacement.id });
  });

  it.each([false, true])('keeps a legacy conversation separate from a replacement checkout (opened before removal: %s)', async (openFirst) => {
    const projectId = await addProject(repository);
    const thread = await createThread({ projectId, workspaceMode: 'worktree' });
    const [worktree] = await list(projectId);
    const settings: WorkspaceWorktreeSettingsState = await harness.runtimeFetch(settingsPath(projectId));
    const file = path.join(settings.defaultRootDirectory, `${worktree.id.slice('worktree_'.length)}.json`);
    const legacy = JSON.parse(await readFile(file, 'utf8'));
    delete legacy.registrationId;
    await writeFile(file, JSON.stringify(legacy));
    const status = () => harness.runtimeFetch(`/v1/workspace/status?threadId=${thread.id}`);
    if (openFirst) await expect(status()).resolves.toMatchObject({ exists: true, gitRoot: worktree.gitRoot });

    await git('worktree', 'remove', worktree.gitRoot);
    await expect(status()).resolves.toMatchObject({ exists: false });
    await git('worktree', 'add', '-b', 'new-checkout', worktree.gitRoot);
    const [replacement] = await list(projectId);
    await expect(status()).resolves.toMatchObject({ exists: false });
    await expect(removeWorktree(projectId, worktree.id)).rejects.toThrow('unavailable for this project');
    await expect(createThread({ projectId, existingWorktreeId: replacement.id })).resolves.toMatchObject({ workspaceId: replacement.id });
  });

  it('runs setup before exposing a new checkout and rolls back when setup fails', async () => {
    const projectId = await addProject(repository);
    const entered = path.join(harness.runtimeDataDir, 'setup-entered');
    const release = path.join(harness.runtimeDataDir, 'setup-release');
    await writeFile(path.join(repository, 'setup.cjs'), [
      "const { existsSync, writeFileSync } = require('node:fs')",
      'if (process.env.SETSUNA_WORKTREE_PATH !== process.cwd() || process.env.SETSUNA_DESKTOP_RUNTIME_TOKEN) process.exit(5)',
      `writeFileSync(${JSON.stringify(entered)}, 'entered')`,
      'const wait = setInterval(() => {',
      `  if (!existsSync(${JSON.stringify(release)})) return`,
      '  clearInterval(wait)',
      "  writeFileSync('setup-result.txt', process.env.SETSUNA_SOURCE_PATH)",
      '}, 20)',
    ].join('\n'));
    const setupPath = `/v1/projects/${projectId}/worktree-setup`;
    const save = (command: string, previousCommand = '') => harness.runtimeFetch(setupPath, {
      method: 'PUT', body: JSON.stringify({ command, previousCommand }),
    });
    const command = 'node setup.cjs';
    await save(command);
    await expect(save('exit 7')).rejects.toThrow('setup command changed');

    const creating = createThread({ projectId, workspaceMode: 'worktree' });
    try {
      const enteredSetup = vi.waitFor(async () => {
        await expect(readFile(entered, 'utf8')).resolves.toBe('entered');
      }, { timeout: harness.providerCaptureTimeoutMs });
      await Promise.race([enteredSetup, creating.then(() => { throw new Error('The conversation was created before setup completed.'); })]);
      await expect(list(projectId)).resolves.toEqual([]);
      expect((await harness.runtimeFetch('/v1/threads')).threads).toEqual([]);
    } finally {
      await writeFile(release, '');
    }
    const thread = await creating;
    const [worktree] = await list(projectId);
    expect(worktree.id).toBe(thread.workspaceId);
    await expect(readFile(path.join(worktree.path, 'setup-result.txt'), 'utf8')).resolves.toBe(await realpath(repository));
    await expect(readFile(path.join(repository, 'setup-result.txt'))).rejects.toMatchObject({ code: 'ENOENT' });

    const created = await createWorktree(projectId);
    const standalone = (await list(projectId)).find(({ id }) => id === created.id);
    if (!standalone) throw new Error('The standalone worktree was not published.');
    expect(standalone.id).not.toBe(thread.workspaceId);
    await expect(readFile(path.join(standalone.path, 'setup-result.txt'), 'utf8')).resolves.toBe(await realpath(repository));

    await save('exit 7', command);
    const reused = await createThread({ projectId, existingWorktreeId: worktree.id });
    expect(reused.workspaceId).toBe(worktree.id);
    const before = await git('worktree', 'list', '--porcelain');
    await expect(createThread({ projectId, workspaceMode: 'worktree' })).rejects.toThrow('Worktree setup failed (exit 7)');
    await expect(git('worktree', 'list', '--porcelain')).resolves.toBe(before);
    expect((await harness.runtimeFetch('/v1/threads')).threads.map(({ id }: { id: string }) => id).sort()).toEqual([thread.id, reused.id].sort());
  });

  it('protects a linked checkout with local edits or a running conversation and retains the branch and history after removal', async () => {
    const projectId = await addProject(repository);
    const appProjectId = await addProject(path.join(repository, 'app'));
    const checkout = path.join(harness.runtimeDataDir, 'linked checkout');
    await git('worktree', 'add', '-b', 'linked-branch', checkout);
    const [worktree] = await list(projectId);
    const [appWorktree] = await list(appProjectId);

    const file = path.join(checkout, 'app', 'code.txt');
    await writeFile(file, 'local edits');
    await expect(removeWorktree(projectId, worktree.id)).rejects.toThrow();
    await expect(readFile(file, 'utf8')).resolves.toBe('local edits');
    await writeFile(file, 'committed');

    const thread = await createThread({ projectId: appProjectId, existingWorktreeId: appWorktree.id });
    const capture = await createDelayedOpenAiCaptureServer();
    try {
      await harness.configureOpenAiProvider('worktree-removal', capture.baseUrl);
      const turn = await harness.runtimeFetch(`/v1/threads/${thread.id}/turns`, {
        method: 'POST', body: JSON.stringify({ input: 'Keep this worktree active.' }),
      });
      await withTimeout(capture.nextBody, harness.providerCaptureTimeoutMs, 'Waiting for the worktree turn to start');
      await expect(removeWorktree(projectId, worktree.id)).rejects.toThrow('conversations to finish');
      await expect(readFile(file, 'utf8')).resolves.toBe('committed');
      capture.release();
      await harness.waitForCompletedTurn(thread.id, turn.turnId);
    } finally {
      capture.release();
      await capture.close();
    }

    const branch = await git('rev-parse', 'refs/heads/linked-branch');
    await removeWorktree(projectId, worktree.id);
    await expect(list(projectId)).resolves.toEqual([]);
    await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(git('rev-parse', 'refs/heads/linked-branch')).resolves.toBe(branch);
    const saved = await harness.runtimeFetch(`/v1/threads/${thread.id}`);
    expect(saved.workspaceId).toBe(appWorktree.id);
    expect(saved.messages).toEqual(expect.arrayContaining([expect.objectContaining({ content: 'Keep this worktree active.' })]));
    await expect(harness.runtimeFetch(`/v1/workspace/status?threadId=${thread.id}`)).resolves.toMatchObject({ exists: false });
  });

  it('protects archived project directories and commits reachable only through a detached worktree', async () => {
    const projectId = await addProject(repository);
    const thread = await createThread({ projectId, workspaceMode: 'worktree' });
    const id = thread.workspaceId;
    const [worktree] = await list(projectId);
    const nestedProjectId = await addProject(path.join(worktree.gitRoot, 'app'));
    await harness.runtimeFetch(`/v1/projects/${nestedProjectId}/archive`, { method: 'POST' });
    await expect(removeWorktree(projectId, id)).rejects.toThrow('directory registered to a project');
    await harness.runtimeFetch(`/v1/projects/${nestedProjectId}`, { method: 'DELETE' });

    await git('-C', worktree.gitRoot, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
      '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-m', 'Worktree-only commit');
    const head = await git('-C', worktree.gitRoot, 'rev-parse', 'HEAD');
    await expect(removeWorktree(projectId, id)).rejects.toThrow('detached HEAD to a branch or tag');
    await git('-C', worktree.gitRoot, 'branch', 'retain-worktree-commit');
    await git('-C', worktree.gitRoot, 'sparse-checkout', 'set', '--cone', 'other-directory');
    await expect(readFile(path.join(worktree.gitRoot, 'app', 'code.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
    await removeWorktree(projectId, id);
    await expect(list(projectId)).resolves.toEqual([]);
    await expect(git('rev-parse', 'refs/heads/retain-worktree-commit')).resolves.toBe(head);
    await mkdir(worktree.gitRoot);
    await expect(harness.runtimeFetch(`/v1/workspace/status?threadId=${thread.id}`)).resolves.toMatchObject({ exists: false });
  });

  it('keeps a checkout registered as a project while its cleanup script is running', async () => {
    const projectId = await addProject(repository);
    const entered = path.join(harness.runtimeDataDir, 'cleanup-entered');
    const release = path.join(harness.runtimeDataDir, 'cleanup-release');
    const script = path.join(harness.runtimeDataDir, 'cleanup.cjs');
    await writeFile(script, [
      "const { existsSync, writeFileSync } = require('node:fs')",
      "const path = require('node:path')",
      "const release = path.join(__dirname, 'cleanup-release')",
      "writeFileSync(path.join(__dirname, 'cleanup-entered'), 'entered')",
      "const wait = setInterval(() => { if (existsSync(release)) clearInterval(wait) }, 20)",
    ].join('\n'));
    const environment: WorktreeSettingState<WorkspaceWorktreeEnvironment> = await harness.runtimeFetch(environmentPath(projectId));
    await put(environmentPath(projectId), {
      ...environment, value: { ...environment.value, cleanup: { default: `node "${script}"` } },
    });
    await createWorktree(projectId);
    const [workspace] = await list(projectId);
    const removal = removeWorktree(projectId, workspace.id);
    try {
      const enteredCleanup = vi.waitFor(async () => {
        await expect(readFile(entered, 'utf8')).resolves.toBe('entered');
      }, { timeout: harness.providerCaptureTimeoutMs });
      await Promise.race([enteredCleanup, removal.then(() => { throw new Error('The checkout was removed before cleanup finished.'); })]);
      await addProject(path.join(workspace.path, 'app'));
    } finally {
      await writeFile(release, '');
    }
    await expect(removal).rejects.toThrow('directory registered to a project');
    await expect(readFile(path.join(workspace.path, 'app', 'code.txt'), 'utf8')).resolves.toBe('committed');
  });

  it('uses repository fetch rules and a new root without breaking existing worktree bindings or setup scripts', async () => {
    const projectId = await addProject(repository);
    const original = await createThread({ projectId, workspaceMode: 'worktree' });
    const [previous] = await list(projectId);
    const remote = path.join(harness.runtimeDataDir, 'remote.git');
    await git('init', '--bare', remote);
    await git('push', remote, 'HEAD:refs/heads/test-remote');
    await git('remote', 'add', 'upstream', remote);
    const remoteRef = 'refs/remotes/upstream/test-remote';
    await expect(git('show-ref', '--verify', '--quiet', remoteRef)).rejects.toThrow();

    const settings: WorkspaceWorktreeSettingsState = await harness.runtimeFetch(settingsPath(projectId));
    const platform = process.platform === 'win32' || process.platform === 'darwin' ? process.platform : 'default';
    const setupDirectory = path.join(settings.defaultRootDirectory, 'setup');
    const setup = 'node --version';
    await mkdir(setupDirectory, { recursive: true });
    await writeFile(path.join(setupDirectory, `${projectId}.json`), JSON.stringify({ [platform]: setup }));
    const environment: WorktreeSettingState<WorkspaceWorktreeEnvironment> = await harness.runtimeFetch(environmentPath(projectId));
    expect(environment.value.setup[platform]).toBe(setup);
    await put(environmentPath(projectId), {
      ...environment, value: { ...environment.value, name: 'Local app', setup: { default: 'exit 13', [platform]: setup } },
    });

    const rootDirectory = path.join(harness.runtimeDataDir, 'managed checkouts');
    await put(settingsPath(projectId), { ...settings, value: {
      ...settings.value, rootDirectory, fetchBeforeCreate: true,
    } });
    const created = await createWorktree(projectId);
    const worktree = (await list(projectId)).find(({ id }) => id === created.id);
    expect(path.dirname(worktree!.gitRoot)).toBe(await realpath(rootDirectory));
    await expect(git('rev-parse', remoteRef)).resolves.toBe(await git('rev-parse', 'HEAD'));
    await expect(harness.runtimeFetch(`/v1/workspace/status?threadId=${original.id}`)).resolves.toMatchObject({
      exists: true, gitRoot: previous.gitRoot, project: { id: original.workspaceId },
    });
  });

  it('migrates effective worktree values and saves rules for each project independently', async () => {
    const projectId = await addProject(repository);
    const nestedProjectId = await addProject(path.join(repository, 'app'));
    const defaults: WorkspaceWorktreeSettingsState = await harness.runtimeFetch(settingsPath(projectId));
    const rootDirectory = path.join(harness.runtimeDataDir, 'previous worktrees');
    const legacyDefaults = { ...defaults.value, rootDirectory, fetchBeforeCreate: true, retainedWorktrees: 6 };
    const nestedOverrides = { fetchBeforeCreate: false, confirmRemoval: false };
    await mkdir(defaults.defaultRootDirectory, { recursive: true });
    await writeFile(path.join(defaults.defaultRootDirectory, 'settings.json'), JSON.stringify({
      revision: 3, value: { ...legacyDefaults, repositoryRules: { [nestedProjectId]: nestedOverrides } },
    }));

    const [root, nested]: [WorkspaceWorktreeSettingsState, WorkspaceWorktreeSettingsState] = await Promise.all([
      harness.runtimeFetch(settingsPath(projectId)),
      harness.runtimeFetch(settingsPath(nestedProjectId)),
    ]);
    expect(root.value).toEqual(legacyDefaults);
    expect(nested.value).toEqual({ ...legacyDefaults, ...nestedOverrides });
    await Promise.all([
      put(settingsPath(projectId), { revision: root.revision, value: { ...root.value, retainedWorktrees: 4 } }),
      put(settingsPath(nestedProjectId), { revision: nested.revision, value: { ...nested.value, rootDirectory: null } }),
    ]);
    await expect(harness.runtimeFetch(settingsPath(projectId))).resolves.toMatchObject({
      value: { ...legacyDefaults, retainedWorktrees: 4 },
    });
    await expect(harness.runtimeFetch(settingsPath(nestedProjectId))).resolves.toMatchObject({
      value: { ...legacyDefaults, ...nestedOverrides, rootDirectory: null },
    });
    const newDirectory = path.join(harness.runtimeDataDir, 'new project');
    await mkdir(newDirectory);
    const newProjectId = await addProject(newDirectory);
    await expect(harness.runtimeFetch(settingsPath(newProjectId))).resolves.toMatchObject({ value: defaults.value });
  });

  it('skips a clean-looking rebase during automatic archival and preserves its autostash', async () => {
    const projectId = await addProject(repository);
    const paused = await createWorktree(projectId);
    const checkout = (await list(projectId)).find(({ id }) => id === paused.id)!.gitRoot;
    await git('config', 'user.name', 'Test');
    await git('config', 'user.email', 'test@example.invalid');
    await git('-C', checkout, 'switch', '-c', 'topic');
    await writeFile(path.join(checkout, 'topic.txt'), 'topic');
    await git('-C', checkout, 'add', 'topic.txt');
    await git('-C', checkout, '-c', 'commit.gpgsign=false', 'commit', '-m', 'Topic change');
    const notes = path.join(checkout, 'app', 'code.txt');
    await writeFile(notes, 'uncommitted notes');
    await expect(git('-C', checkout, 'rebase', '--autostash', '--force-rebase', '--exec', 'false', 'HEAD~')).rejects.toThrow();
    expect((await git('-C', checkout, 'status', '--porcelain')).trim()).toBe('');

    const idle = await createWorktree(projectId);
    const settings: WorkspaceWorktreeSettingsState = await harness.runtimeFetch(settingsPath(projectId));
    await put(settingsPath(projectId), { ...settings, value: { ...settings.value, autoCleanup: true, retainedWorktrees: 1 } });
    await vi.waitFor(async () => {
      await expect(harness.runtimeFetch(archivesPath(projectId))).resolves.toMatchObject([{ id: idle.id }]);
    }, { timeout: harness.providerCaptureTimeoutMs });
    await git('-C', checkout, 'rebase', '--abort');
    expect(await readFile(notes, 'utf8')).toBe('uncommitted notes');
  });

  it('keeps a clean-looking worktree until its reftable cherry-pick is resolved', async (context) => {
    const directory = path.join(harness.runtimeDataDir, 'reftable-repository');
    try {
      await git('clone', '--ref-format=reftable', repository, directory);
    } catch (error) {
      if (error instanceof Error && /unknown option [^\n]*ref-format/u.test(error.message)) context.skip('Git does not support reftable');
      throw error;
    }
    const projectId = await addProject(directory);
    const worktree = await createWorktree(projectId);
    const [checkout] = await list(projectId);
    await expect(git('-C', checkout.gitRoot, 'cherry-pick', 'HEAD')).rejects.toThrow();
    const head = await git('-C', checkout.gitRoot, 'rev-parse', '--verify', 'CHERRY_PICK_HEAD');
    expect(await git('-C', checkout.gitRoot, 'status', '--porcelain')).toBe('');
    await expect(removeWorktree(projectId, worktree.id)).rejects.toThrow('Finish or abort the current Git operation');
    expect(await git('-C', checkout.gitRoot, 'rev-parse', '--verify', 'CHERRY_PICK_HEAD')).toBe(head);
    await git('-C', checkout.gitRoot, 'cherry-pick', '--skip');
    await removeWorktree(projectId, worktree.id);
    expect(await list(projectId)).toEqual([]);
  });

  it('archives a recoverable Git snapshot after cleanup and keeps active chats and local-only files', async () => {
    const projectId = await addProject(repository);
    await mkdir(path.join(repository, '.git', 'info'), { recursive: true });
    await writeFile(path.join(repository, '.git', 'info', 'exclude'), 'cache.local\nprivate.local\n');
    await writeFile(path.join(repository, 'cleanup.cjs'), [
      "const { rmSync } = require('node:fs')",
      'if (process.env.SETSUNA_WORKTREE_PATH !== process.cwd()) process.exit(9)',
      "rmSync('cache.local', { force: true })",
    ].join('\n'));
    await git('add', 'cleanup.cjs');
    await git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-m', 'Cleanup fixture');

    const active = await createThread({ projectId, workspaceMode: 'worktree' });
    const withLocalFiles = await createWorktree(projectId);
    const withHiddenEdit = await createWorktree(projectId);
    const older = await createThread({ projectId, workspaceMode: 'worktree' });
    await harness.runtimeFetch(`/v1/threads/${older.id}`, { method: 'PATCH', body: JSON.stringify({ archived: true }) });
    const paths = new Map((await list(projectId)).map(({ id, gitRoot }) => [id, gitRoot]));
    const activeCache = path.join(paths.get(active.workspaceId)!, 'cache.local');
    const localFile = path.join(paths.get(withLocalFiles.id)!, 'private.local');
    const archivedRoot = paths.get(older.workspaceId)!;
    const hiddenRoot = paths.get(withHiddenEdit.id)!;
    await git('-C', hiddenRoot, 'update-index', '--assume-unchanged', '--', 'app/code.txt');
    await writeFile(path.join(hiddenRoot, 'app', 'code.txt'), 'local customization');
    await expect(git('-C', hiddenRoot, 'status', '--porcelain')).resolves.toBe('');
    await writeFile(activeCache, 'active cache');
    await writeFile(localFile, 'local file');
    await writeFile(path.join(archivedRoot, 'cache.local'), 'stale cache');

    const environment: WorktreeSettingState<WorkspaceWorktreeEnvironment> = await harness.runtimeFetch(environmentPath(projectId));
    const failedEnvironment = await put(environmentPath(projectId), {
      ...environment, value: { ...environment.value, cleanup: { default: 'exit 11' } },
    });
    await expect(removeWorktree(projectId, older.workspaceId)).rejects.toThrow('Worktree cleanup failed (exit 11)');
    await expect(readFile(path.join(archivedRoot, 'cache.local'), 'utf8')).resolves.toBe('stale cache');
    await put(environmentPath(projectId), {
      ...failedEnvironment, value: { ...environment.value, cleanup: { default: 'node cleanup.cjs' } },
    });
    await writeFile(path.join(archivedRoot, 'app', 'snapshot.txt'), 'detached content');
    await git('-C', archivedRoot, 'add', 'app/snapshot.txt');
    await git('-C', archivedRoot, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
      '-c', 'commit.gpgsign=false', 'commit', '-m', 'Detached commit');
    const head = (await git('-C', archivedRoot, 'rev-parse', 'HEAD')).trim();

    const settings: WorkspaceWorktreeSettingsState = await harness.runtimeFetch(settingsPath(projectId));
    await put(settingsPath(projectId), { ...settings, value: { ...settings.value, autoCleanup: true, retainedWorktrees: 2 } });
    await vi.waitFor(async () => {
      const archives: WorkspaceWorktreeArchive[] = await harness.runtimeFetch(archivesPath(projectId));
      expect(archives).toMatchObject([{ id: older.workspaceId, head }]);
      await expect(readFile(path.join(archivedRoot, 'app', 'snapshot.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
    }, { timeout: 5_000 });
    await expect(readFile(activeCache, 'utf8')).resolves.toBe('active cache');
    await expect(readFile(localFile, 'utf8')).resolves.toBe('local file');
    await expect(readFile(path.join(hiddenRoot, 'app', 'code.txt'), 'utf8')).resolves.toBe('local customization');
    expect((await list(projectId)).map(({ id }) => id).sort()).toEqual([active.workspaceId, withLocalFiles.id, withHiddenEdit.id].sort());

    await harness.runtimeFetch(`${archivesPath(projectId)}/${older.workspaceId}`, { method: 'POST' });
    await expect(readFile(path.join(archivedRoot, 'app', 'snapshot.txt'), 'utf8')).resolves.toBe('detached content');
    await expect(readFile(path.join(archivedRoot, 'cache.local'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(harness.runtimeFetch(archivesPath(projectId))).resolves.toEqual([]);
    await expect(harness.runtimeFetch(`/v1/workspace/status?threadId=${older.id}`)).resolves.toMatchObject({
      gitRoot: archivedRoot, exists: true, project: { id: older.workspaceId },
    });
  });
});
