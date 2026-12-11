import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ReviewFilePreviewRegistry } from '../../../src/contracts/index.js';
import { describe, expect, it } from 'vitest';
import { createReviewImagePreviewUrl } from '../../../src/main/image-preview.js';
import {
  checkoutReviewBranch,
  commitReviewChanges,
  createAndCheckoutReviewBranch,
  discardUnstagedReviewFiles,
  getCommitMessageGenerationSource,
  getDesktopReviewState,
  pullReviewBranch,
  stageReviewFiles,
  unstageReviewFiles,
} from '../../../src/main/state.js';

const execFileAsync = promisify(execFile);
// 这些测试会启动真实的 Git 进程，因此 CI 运行器可能超过 Vitest 默认的 5 秒超时。
const GIT_INTEGRATION_TEST_TIMEOUT_MS = 50_000;

describe('desktop review state actions', () => {
  it('reports the detached HEAD and occupied branch, then allows checkout once the branch is released', async () => {
    const repo = await mkGitRepo();
    const worktreePrefix = process.platform === 'win32' ? 'setsuna occupied worktree-' : 'setsuna occupied\nworktree-';
    const worktree = await mkdtemp(path.join(await realpath(tmpdir()), worktreePrefix));
    try {
      const head = await git(repo, ['rev-parse', '--short', 'HEAD']);
      await git(repo, ['checkout', '--detach']);
      await git(repo, ['worktree', 'add', worktree, 'main']);
      const state = await getDesktopReviewState(repo);
      expect(state).toMatchObject({ isWorktree: false, currentBranch: null, detachedHead: head });
      expect(state.branches).toMatchObject([{ name: 'main', current: false, otherWorktreePath: worktree }]);
      expect(state.baseRefs).toContain('main');
      await expect(checkoutReviewBranch(repo, 'main')).rejects.toThrow(`分支已被其他工作树占用：${worktree}`);
      expect(await git(repo, ['branch', '--show-current'])).toBe('');
      expect(await git(worktree, ['branch', '--show-current'])).toBe('main');

      await git(worktree, ['checkout', '--detach']);
      expect((await getDesktopReviewState(repo)).branches[0]?.otherWorktreePath).toBeUndefined();
      const checkedOut = await checkoutReviewBranch(repo, 'main');
      expect(checkedOut).toMatchObject({ status: 'checked-out', state: { currentBranch: 'main', detachedHead: undefined } });
    } finally {
      await git(repo, ['worktree', 'remove', '--force', worktree]).catch(() => undefined);
      await rm(worktree, { recursive: true, force: true });
      await rm(repo, { recursive: true, force: true });
    }
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it.each([false, true])('locks a linked worktree HEAD before checkout or auto-staging (attached branch: %s)', async (attached) => {
    const repo = await mkGitRepo();
    const worktree = await mkdtemp(path.join(tmpdir(), 'setsuna-review-worktree-'));
    try {
      await git(repo, ['worktree', 'add', ...(attached ? ['-b', 'existing-worktree'] : ['--detach']), worktree, 'HEAD']);
      const subdirectory = path.join(worktree, 'subdirectory');
      await mkdir(subdirectory);
      await writeFile(path.join(worktree, 'tracked.txt'), 'staged\n');
      await git(worktree, ['add', 'tracked.txt']);
      await writeFile(path.join(worktree, 'tracked.txt'), 'unstaged\n');
      const state = await getDesktopReviewState(subdirectory);
      expect(state).toMatchObject({ isWorktree: true, currentBranch: attached ? 'existing-worktree' : null });
      const head = await git(worktree, ['rev-parse', 'HEAD']);
      const index = await git(worktree, ['write-tree']);
      const branches = await git(repo, ['branch', '--list']);
      await expect(checkoutReviewBranch(subdirectory, 'main', { stashFrom: { branch: state.currentBranch, head } }))
        .rejects.toThrow('工作树已绑定 HEAD');
      await expect(createAndCheckoutReviewBranch(subdirectory, 'must-not-exist', { stageUnstaged: true }))
        .rejects.toThrow('工作树已绑定 HEAD');
      expect(await git(worktree, ['rev-parse', 'HEAD'])).toBe(head);
      expect(await git(worktree, ['write-tree'])).toBe(index);
      expect(await git(repo, ['branch', '--list'])).toBe(branches);
      expect(await readFile(path.join(worktree, 'tracked.txt'), 'utf8')).toBe('unstaged\n');
      expect(await readFile(path.join(repo, 'tracked.txt'), 'utf8')).toBe('initial\n');
      const committed = await commitReviewChanges(subdirectory, { message: 'Worktree change' });
      expect(committed.state.isWorktree).toBe(true);
      expect(await git(worktree, ['branch', '--show-current'])).toBe(attached ? 'existing-worktree' : '');
      expect(await git(repo, ['rev-parse', 'HEAD'])).toBe(head);
      await createAndCheckoutReviewBranch(repo, 'regular-branch');
      await expect(checkoutReviewBranch(repo, 'main')).resolves.toMatchObject({
        status: 'checked-out', state: { currentBranch: 'main' },
      });
    } finally {
      await git(repo, ['worktree', 'remove', '--force', worktree]).catch(() => undefined);
      await rm(worktree, { recursive: true, force: true });
      await rm(repo, { recursive: true, force: true });
    }
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('switches after confirmation and preserves the index, working edits, untracked files, and older stashes', async () => {
    const repo = await mkGitRepo();
    try {
      const tracked = path.join(repo, 'tracked.txt');
      await writeFile(tracked, 'older change\n');
      await git(repo, ['stash', 'push', '-m', 'Keep this stash']);
      const olderStash = await git(repo, ['rev-parse', 'refs/stash']);
      await git(repo, ['switch', '-c', 'target']);
      await writeFile(tracked, 'target version\n');
      await git(repo, ['commit', '-am', 'Update the target']);
      await git(repo, ['switch', 'main']);
      await writeFile(tracked, 'staged version\n');
      await git(repo, ['add', 'tracked.txt']);
      await writeFile(tracked, 'working version\n');
      await writeFile(path.join(repo, 'scratch.txt'), 'new file\n');
      const head = await git(repo, ['rev-parse', 'HEAD']);
      const status = await git(repo, ['status', '--porcelain']);

      const pending = await checkoutReviewBranch(repo, 'target');
      expect(pending).toEqual({ status: 'stash-required', source: { branch: 'main', head } });
      if (pending.status !== 'stash-required') throw new Error('Expected confirmation before Git writes');
      expect(await git(repo, ['branch', '--show-current'])).toBe('main');
      expect(await git(repo, ['status', '--porcelain'])).toBe(status);
      expect(await git(repo, ['rev-parse', 'refs/stash'])).toBe(olderStash);

      // A different branch can share the same HEAD. It cannot use the previous decision.
      await git(repo, ['switch', '-c', 'other']);
      await expect(checkoutReviewBranch(repo, 'target', { stashFrom: pending.source })).rejects.toThrow('当前检出已变化');
      expect(await git(repo, ['status', '--porcelain'])).toBe(status);
      expect(await git(repo, ['rev-parse', 'refs/stash'])).toBe(olderStash);
      await git(repo, ['switch', 'main']);

      await expect(checkoutReviewBranch(repo, 'target', { stashFrom: pending.source })).resolves.toMatchObject({
        status: 'checked-out', state: { currentBranch: 'target' },
      });
      expect(await git(repo, ['status', '--porcelain'])).toBe('');
      await expect(readFile(tracked, 'utf8')).resolves.toBe('target version\n');
      const stash = await git(repo, ['rev-parse', 'refs/stash']);
      expect(await git(repo, ['show', `${stash}^2:tracked.txt`])).toBe('staged version');
      expect(await git(repo, ['show', `${stash}:tracked.txt`])).toBe('working version');
      expect(await git(repo, ['show', `${stash}^3:scratch.txt`])).toBe('new file');
      expect(await git(repo, ['rev-parse', 'stash@{1}'])).toBe(olderStash);
    } finally {
      await rm(repo, { recursive: true, force: true });
    }
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('keeps a recoverable stash and preserves an ignored file when Git cannot switch', async () => {
    const repo = await mkGitRepo();
    try {
      const ignored = path.join(repo, 'local-settings.txt');
      await git(repo, ['switch', '-c', 'target']);
      await writeFile(ignored, 'target settings\n');
      await git(repo, ['add', '-f', '--', 'local-settings.txt']);
      await git(repo, ['commit', '-m', 'Track target settings']);
      await git(repo, ['switch', 'main']);
      await writeFile(path.join(repo, '.git', 'info', 'exclude'), '/local-settings.txt\n');
      await writeFile(ignored, 'local settings\n');
      await writeFile(path.join(repo, 'tracked.txt'), 'local change\n');
      const pending = await checkoutReviewBranch(repo, 'target');
      if (pending.status !== 'stash-required') throw new Error('Expected local changes to require confirmation');

      const switching = checkoutReviewBranch(repo, 'target', { stashFrom: pending.source });
      await expect(switching).rejects.toThrow('git stash apply --index');
      const stash = await git(repo, ['rev-parse', 'refs/stash']);
      await expect(switching).rejects.toThrow(`git stash apply --index ${stash}`);
      expect(await git(repo, ['branch', '--show-current'])).toBe('main');
      await expect(readFile(ignored, 'utf8')).resolves.toBe('local settings\n');
      await git(repo, ['stash', 'apply', '--index', stash]);
      await expect(readFile(path.join(repo, 'tracked.txt'), 'utf8')).resolves.toBe('local change\n');
    } finally {
      await rm(repo, { recursive: true, force: true });
    }
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it.each(['file', 'directory'])('preserves ignored contents replacing a staged deletion of a %s', async (kind) => {
    const repo = await mkGitRepo();
    const config = path.join(repo, 'config');
    const nested = path.join(config, 'settings');
    try {
      if (kind === 'directory') await mkdir(config);
      await writeFile(kind === 'file' ? config : nested, 'committed');
      await git(repo, ['add', 'config']);
      await git(repo, ['commit', '-m', 'Add configuration']);
      await git(repo, ['branch', 'target']);
      // On a case-insensitive volume, the replacement can use another spelling of the tracked path.
      const spelling = await realpath(path.join(repo, 'CONFIG')).then(() => 'CONFIG', () => 'config');
      await git(repo, ['rm', '-r', 'config']);
      await writeFile(path.join(repo, '.git', 'info', 'exclude'), `/${spelling}\n`);
      const onDisk = path.join(repo, spelling);
      if (kind === 'file') await mkdir(onDisk);
      const replacement = kind === 'file' ? path.join(onDisk, 'settings') : onDisk;
      await writeFile(replacement, 'local only');
      const before = await git(repo, ['status', '--porcelain']);
      const pending = await checkoutReviewBranch(repo, 'target');
      if (pending.status !== 'stash-required') throw new Error('Expected confirmation');
      await expect(checkoutReviewBranch(repo, 'target', { stashFrom: pending.source })).rejects.toThrow('Git 忽略');
      expect(await readFile(replacement, 'utf8')).toBe('local only');
      expect(await git(repo, ['branch', '--show-current'])).toBe('main');
      expect(await git(repo, ['status', '--porcelain'])).toBe(before);
      expect(await git(repo, ['stash', 'list'])).toBe('');
    } finally { await rm(repo, { recursive: true, force: true }); }
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it.each([
    { relative: 'tracked.txt', staged: false },
    { relative: 'tracked.txt/tools', staged: false },
    { relative: 'tracked.txt/tools', staged: true },
  ])('protects the contents of an embedded repository during checkout ($relative, staged: $staged)', async ({ relative, staged }) => {
    const repo = await mkGitRepo();
    const nested = path.join(repo, relative);
    try {
      await git(repo, ['branch', 'target']);
      await rm(path.join(repo, 'tracked.txt'));
      await mkdir(nested, { recursive: true });
      await git(nested, ['init']);
      await git(nested, ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
        '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-m', 'Embedded history']);
      const innerHead = await git(nested, ['rev-parse', 'HEAD']);
      await writeFile(path.join(nested, 'draft'), 'private work');
      if (staged) await git(repo, ['add', '--all']);
      const source = { branch: 'main', head: await git(repo, ['rev-parse', 'HEAD']) };
      await expect(checkoutReviewBranch(repo, 'target', { stashFrom: source })).rejects.toThrow(relative);
      expect(await git(nested, ['rev-parse', 'HEAD'])).toBe(innerHead);
      expect(await readFile(path.join(nested, 'draft'), 'utf8')).toBe('private work');
      expect(await git(repo, ['stash', 'list'])).toBe('');
    } finally { await rm(repo, { recursive: true, force: true }); }
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('preserves a replacement file omitted by rebase and saves it on a confirmed switch', async () => {
    const repo = await mkGitRepo();
    try {
      await git(repo, ['branch', 'target']);
      await git(repo, ['config', 'branch.main.remote', '.']);
      await git(repo, ['config', 'branch.main.merge', 'refs/heads/target']);
      await git(repo, ['rm', 'tracked.txt']);
      const replacement = path.join(repo, 'tracked.txt', 'scratch');
      await mkdir(path.dirname(replacement));
      await writeFile(replacement, 'local draft');
      await mkdir(path.join(repo, 'cache'));
      await writeFile(path.join(repo, '.git', 'info', 'exclude'), '/cache/\n');
      await writeFile(path.join(repo, 'cache', 'local'), 'outside the replacement');
      await expect(pullReviewBranch(repo, { rebase: true })).rejects.toThrow('tracked.txt/scratch');
      expect(await readFile(replacement, 'utf8')).toBe('local draft');
      const source = { branch: 'main', head: await git(repo, ['rev-parse', 'HEAD']) };
      await expect(checkoutReviewBranch(repo, 'target', { stashFrom: source })).resolves.toMatchObject({ status: 'checked-out' });
      expect(await git(repo, ['show', 'stash@{0}^3:tracked.txt/scratch'])).toBe('local draft');
      expect(await readFile(path.join(repo, 'cache', 'local'), 'utf8')).toBe('outside the replacement');
    } finally { await rm(repo, { recursive: true, force: true }); }
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('protects assume-unchanged edits and allows a switch when the flagged file matches its staged version', async () => {
    const repo = await mkGitRepo();
    const tracked = path.join(repo, 'tracked.txt');
    try {
      await git(repo, ['branch', 'target']);
      await writeFile(tracked, 'staged settings');
      await git(repo, ['add', 'tracked.txt']);
      await git(repo, ['update-index', '--assume-unchanged', '--', 'tracked.txt']);
      await writeFile(tracked, 'local customization');
      const source = { branch: 'main', head: await git(repo, ['rev-parse', 'HEAD']) };
      await expect(checkoutReviewBranch(repo, 'target', { stashFrom: source })).rejects.toThrow('assume-unchanged');
      expect(await git(repo, ['ls-files', '-v', 'tracked.txt'])).toBe('h tracked.txt');
      expect(await git(repo, ['show', ':tracked.txt'])).toBe('staged settings');
      expect(await readFile(tracked, 'utf8')).toBe('local customization');
      expect(await git(repo, ['stash', 'list'])).toBe('');
      await writeFile(tracked, 'staged settings');
      await utimes(tracked, new Date('2001-01-01T00:00:00Z'), new Date('2001-01-01T00:00:00Z'));
      await expect(checkoutReviewBranch(repo, 'target', { stashFrom: source })).resolves.toMatchObject({ status: 'checked-out' });
      expect(await git(repo, ['show', 'stash@{0}^2:tracked.txt'])).toBe('staged settings');
    } finally { await rm(repo, { recursive: true, force: true }); }
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('prefers the matching master base ref for a master worktree', async () => {
    const repo = await mkGitRepo();
    await git(repo, ['branch', '-M', 'master']);
    await git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    await git(repo, ['update-ref', 'refs/remotes/origin/master', 'HEAD']);
    await git(repo, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/master']);

    const state = await getDesktopReviewState(repo);

    expect(state.currentBranch).toBe('master');
    expect(state.baseRef).toBe('origin/master');
    expect(state.baseRefs).toContain('master');
    expect(state.baseRefs).toContain('origin/master');
    expect(state.baseRefs).not.toContain('origin');
    expect(state.baseRefs).not.toContain('origin/HEAD');
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('prefers the current branch upstream before default main refs', async () => {
    const repo = await mkGitRepo();
    await git(repo, ['remote', 'add', 'origin', repo]);
    await git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    await git(repo, ['checkout', '-b', 'feature/review']);
    await git(repo, ['update-ref', 'refs/remotes/origin/feature/review', 'HEAD']);
    await git(repo, ['config', 'branch.feature/review.remote', 'origin']);
    await git(repo, ['config', 'branch.feature/review.merge', 'refs/heads/feature/review']);

    await writeFile(path.join(repo, 'tracked.txt'), 'branch committed\n');
    await git(repo, ['add', 'tracked.txt']);
    await git(repo, ['commit', '-m', 'feature change']);
    await writeFile(path.join(repo, 'scratch.txt'), 'scratch\n');

    const state = await getDesktopReviewState(repo);
    const branchPaths = state.branchSummary?.files.map((file) => file.path).sort();

    expect(state.currentBranch).toBe('feature/review');
    expect(state.currentRemoteRef).toBe('origin/feature/review');
    expect(state.baseRef).toBe('origin/feature/review');
    expect(state.currentRemoteSummary?.files.map((file) => file.path).sort()).toEqual(['scratch.txt', 'tracked.txt']);
    expect(branchPaths).toEqual(['scratch.txt', 'tracked.txt']);
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('summarizes branch changes from merge base through local worktree changes', async () => {
    const repo = await mkGitRepo();
    await git(repo, ['checkout', '-b', 'feature/review']);

    await writeFile(path.join(repo, 'tracked.txt'), 'branch committed\n');
    await git(repo, ['add', 'tracked.txt']);
    await git(repo, ['commit', '-m', 'feature change']);

    await writeFile(path.join(repo, 'tracked.txt'), 'working tree\n');
    await writeFile(path.join(repo, 'staged.txt'), 'staged\n');
    await git(repo, ['add', 'staged.txt']);
    await writeFile(path.join(repo, 'scratch.txt'), 'scratch\n');

    const state = await getDesktopReviewState(repo, { baseRef: 'main' });
    const branchPaths = state.branchSummary?.files.map((file) => file.path).sort();

    expect(state.currentBranch).toBe('feature/review');
    expect(state.baseRef).toBe('main');
    expect(state.baseRefs).toContain('main');
    expect(state.branches).toContainEqual({
      name: 'feature/review',
      current: true,
      remote: false,
      uncommittedFiles: 3,
    });
    expect(branchPaths).toEqual(['scratch.txt', 'staged.txt', 'tracked.txt']);
    expect(state.stagedSummary?.files.map((file) => file.path)).toEqual(['staged.txt']);
    expect(state.unstagedSummary?.files.map((file) => file.path).sort()).toEqual(['scratch.txt', 'tracked.txt']);
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('skips branch payloads when the renderer only needs local change summaries', async () => {
    const repo = await mkGitRepo();
    await writeFile(path.join(repo, 'tracked.txt'), 'working tree\n');

    const state = await getDesktopReviewState(repo, { includeBranchSummary: false });

    expect(state.branchSummary).toBeNull();
    expect(state.currentRemoteSummary).toBeNull();
    expect(state.unstagedSummary?.files.map((file) => file.path)).toEqual(['tracked.txt']);
    expect(state.stagedSummary?.files).toEqual([]);
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('summarizes separated diff hunks with an omitted-lines gap', async () => {
    const repo = await mkGitRepo();
    const trackedPath = path.join(repo, 'tracked.txt');
    const baselineLines = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`);
    await writeFile(trackedPath, `${baselineLines.join('\n')}\n`);
    await git(repo, ['add', 'tracked.txt']);
    await git(repo, ['commit', '-m', 'expand tracked fixture']);

    const changedLines = [...baselineLines];
    changedLines[1] = 'line 2 changed';
    changedLines[29] = 'line 30 changed';
    await writeFile(trackedPath, `${changedLines.join('\n')}\n`);

    const state = await getDesktopReviewState(repo);
    const file = state.unstagedSummary?.files.find((item) => item.path === 'tracked.txt');

    expect(file?.lines.some((line) => line.type === 'gap' && line.content.includes('unmodified lines'))).toBe(true);
    expect(file?.lines.some((line) => line.content.startsWith('@@'))).toBe(false);
    expect(file?.patch).toContain('diff --git a/tracked.txt b/tracked.txt');
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('omits raw patches from truncated tracked and untracked previews', async () => {
    const repo = await mkGitRepo();
    const largeContent = `${Array.from({ length: 2_501 }, (_, index) => `line ${index + 1}`).join('\n')}\n`;
    await writeFile(path.join(repo, 'tracked.txt'), largeContent);
    await writeFile(path.join(repo, 'scratch.txt'), largeContent);

    const state = await getDesktopReviewState(repo);
    const tracked = state.unstagedSummary?.files.find((file) => file.path === 'tracked.txt');
    const untracked = state.unstagedSummary?.files.find((file) => file.path === 'scratch.txt');

    expect(tracked).toMatchObject({ truncated: true });
    expect(tracked?.lines).toHaveLength(2_500);
    expect(tracked?.patch).toBeUndefined();
    expect(untracked).toMatchObject({ truncated: true });
    expect(untracked?.lines).toHaveLength(2_500);
    expect(untracked?.patch).toBeUndefined();
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('does not decode binary files into text diff lines', async () => {
    const repo = await mkGitRepo();
    const png = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    ]);
    await writeFile(path.join(repo, 'icon.png'), png);
    await writeFile(path.join(repo, 'archive.bin'), Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]));

    const state = await getDesktopReviewState(repo);
    const file = state.unstagedSummary?.files.find((item) => item.path === 'icon.png');
    const binaryFile = state.unstagedSummary?.files.find((item) => item.path === 'archive.bin');

    expect(file).toMatchObject({
      additions: 0,
      contentKind: 'image',
      deletions: 0,
      lines: [],
      truncated: false,
    });
    expect(file?.patch).toBeUndefined();
    expect(binaryFile).toMatchObject({ contentKind: 'binary', lines: [] });
    expect(binaryFile?.patch).toBeUndefined();

    await git(repo, ['add', 'icon.png', 'archive.bin']);
    await git(repo, ['commit', '-m', 'add binary fixture']);
    await writeFile(path.join(repo, 'icon.png'), Buffer.concat([png, Buffer.from([0x01])]));

    const trackedState = await getDesktopReviewState(repo);
    const trackedFile = trackedState.unstagedSummary?.files.find((item) => item.path === 'icon.png');
    expect(trackedFile).toMatchObject({ contentKind: 'image', lines: [] });
    expect(trackedFile?.patch).toBeUndefined();
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('classifies modified tracked SVG files as image previews', async () => {
    const repo = await mkGitRepo();
    const svg = (fill: string) => [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">',
      `<rect width="10" height="10" fill="${fill}"/>`,
      '</svg>',
      '',
    ].join('\n');
    await writeFile(path.join(repo, 'icon.svg'), svg('red'));
    await git(repo, ['add', 'icon.svg']);
    await git(repo, ['commit', '-m', 'add SVG']);

    await writeFile(path.join(repo, 'icon.svg'), svg('blue'));
    const unstagedState = await getDesktopReviewState(repo);
    expect(unstagedState.unstagedSummary?.files.find((file) => file.path === 'icon.svg')).toMatchObject({
      contentKind: 'image',
      lines: [],
      truncated: false,
    });

    await git(repo, ['add', 'icon.svg']);
    const stagedState = await getDesktopReviewState(repo);
    expect(stagedState.stagedSummary?.files.find((file) => file.path === 'icon.svg')).toMatchObject({
      contentKind: 'image',
      lines: [],
      truncated: false,
    });
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('loads image comparison sides from the matching Git versions', async () => {
    const repo = await mkGitRepo();
    const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const version = (label: string) => Buffer.concat([pngSignature, Buffer.from(label)]);
    const imagePath = path.join(repo, 'icon.png');
    await writeFile(imagePath, version('before'));
    await git(repo, ['add', 'icon.png']);
    await git(repo, ['commit', '-m', 'add image fixture']);
    await writeFile(imagePath, version('staged'));
    await git(repo, ['add', 'icon.png']);
    await writeFile(imagePath, version('worktree'));
    const canonicalImagePath = await realpath(imagePath);

    const registeredFiles: string[] = [];
    const registeredContent: Buffer[] = [];
    const previews: ReviewFilePreviewRegistry = {
      registerHtmlPreview: () => { throw new Error('Expected an image preview.'); },
      createWorkspacePreview: async (_workspaceRoot, filePath) => {
        const targetPath = await realpath(path.join(repo, filePath));
        registeredFiles.push(targetPath);
        return { ok: true, previewId: 'file-preview', url: `file:${targetPath}` };
      },
      registerContentPreview: (preview) => {
        registeredContent.push(Buffer.from(preview.content));
        return {
          previewId: `content-preview-${registeredContent.length}`,
          url: `content:${registeredContent.length}`,
        };
      },
      release: () => false,
    };
    const preview = (source: 'unstaged' | 'staged' | 'branch', side: 'before' | 'after') => (
      createReviewImagePreviewUrl(repo, {
        baseRef: 'main',
        filePath: 'icon.png',
        side,
        source,
      }, previews)
    );

    await expect(preview('staged', 'before')).resolves.toEqual({
      ok: true, previewId: 'content-preview-1', url: 'content:1',
    });
    await expect(preview('staged', 'after')).resolves.toEqual({
      ok: true, previewId: 'content-preview-2', url: 'content:2',
    });
    await expect(preview('unstaged', 'before')).resolves.toEqual({
      ok: true, previewId: 'content-preview-3', url: 'content:3',
    });
    await expect(preview('unstaged', 'after')).resolves.toEqual({
      ok: true, previewId: 'file-preview', url: `file:${canonicalImagePath}`,
    });
    await expect(preview('branch', 'before')).resolves.toEqual({
      ok: true, previewId: 'content-preview-4', url: 'content:4',
    });

    expect(registeredContent).toEqual([
      version('before'),
      version('staged'),
      version('staged'),
      version('before'),
    ]);
    expect(registeredFiles).toEqual([canonicalImagePath]);
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('falls back to the branch base ref when image histories have no merge base', async () => {
    const repo = await mkGitRepo();
    const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const baseImage = Buffer.concat([pngSignature, Buffer.from([0x00, 0x01])]);
    const currentImage = Buffer.concat([pngSignature, Buffer.from([0x00, 0x02])]);
    await writeFile(path.join(repo, 'icon.png'), baseImage);
    await git(repo, ['add', 'icon.png']);
    await git(repo, ['commit', '-m', 'add base image']);

    await git(repo, ['switch', '--orphan', 'unrelated']);
    await writeFile(path.join(repo, 'icon.png'), currentImage);
    await git(repo, ['add', 'icon.png']);
    await git(repo, ['commit', '-m', 'add unrelated image']);

    const state = await getDesktopReviewState(repo, { baseRef: 'main' });
    expect(state.branchSummary?.files.find((file) => file.path === 'icon.png')).toMatchObject({
      contentKind: 'image',
    });

    const registeredContent: Buffer[] = [];
    const preview = await createReviewImagePreviewUrl(repo, {
      baseRef: 'main',
      filePath: 'icon.png',
      side: 'before',
      source: 'branch',
    }, {
      createWorkspacePreview: async () => ({
        ok: true,
        previewId: 'file-preview',
        url: 'file:preview',
      }),
      registerContentPreview: (input) => {
        registeredContent.push(Buffer.from(input.content));
        return { previewId: 'content-preview', url: 'content:preview' };
      },
      registerHtmlPreview: () => { throw new Error('Expected an image preview.'); },
      release: () => false,
    });
    expect(preview).toEqual({
      ok: true,
      previewId: 'content-preview',
      url: 'content:preview',
    });
    expect(registeredContent).toEqual([baseImage]);
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('recognizes renamed and deleted images from their available Git versions', async () => {
    const repo = await mkGitRepo();
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from([0x00, 0x01, 0x02]),
    ]);
    await writeFile(path.join(repo, 'before.png'), png);
    await git(repo, ['add', 'before.png']);
    await git(repo, ['commit', '-m', 'add image']);

    await git(repo, ['mv', 'before.png', 'after.png']);
    const renamedState = await getDesktopReviewState(repo);
    expect(renamedState.stagedSummary?.files.find((file) => file.path === 'after.png')).toMatchObject({
      action: 'Renamed',
      contentKind: 'image',
      previousPath: 'before.png',
    });

    await git(repo, ['commit', '-m', 'rename image']);
    await rm(path.join(repo, 'after.png'));
    const deletedState = await getDesktopReviewState(repo);
    expect(deletedState.unstagedSummary?.files.find((file) => file.path === 'after.png')).toMatchObject({
      action: 'Deleted',
      contentKind: 'image',
    });
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it.skipIf(process.platform === 'win32')('does not sample untracked files through escaping symlinks', async () => {
    const repo = await mkGitRepo();
    const outsideRoot = await mkdtemp(path.join(tmpdir(), 'setsuna-review-outside-'));
    const outsideImage = path.join(outsideRoot, 'outside.png');
    await writeFile(outsideImage, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    await symlink(outsideImage, path.join(repo, 'linked.png'));

    const state = await getDesktopReviewState(repo);
    expect(state.unstagedSummary?.files.some((file) => file.path === 'linked.png')).toBe(false);
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('creates a branch and commits included unstaged changes', async () => {
    const repo = await mkGitRepo();
    const branched = await createAndCheckoutReviewBranch(repo, 'feature/commit-ui');
    expect(branched.currentBranch).toBe('feature/commit-ui');

    await writeFile(path.join(repo, 'tracked.txt'), 'changed\n');
    await writeFile(path.join(repo, 'scratch.txt'), 'scratch\n');

    const source = await getCommitMessageGenerationSource(repo, true);
    expect(source.branch).toBe('feature/commit-ui');
    expect(source.status).toContain('tracked.txt');
    expect(source.status).toContain('scratch.txt');
    expect(source.diff).toContain('changed');

    const committed = await commitReviewChanges(repo, {
      includeUnstaged: true,
      message: 'feat: add commit controls',
    });

    expect(committed.commitHash).toMatch(/^[0-9a-f]+$/u);
    expect(committed.state.currentBranch).toBe('feature/commit-ui');
    expect(committed.state.stagedSummary?.files).toEqual([]);
    expect(committed.state.unstagedSummary?.files).toEqual([]);
    await expect(git(repo, ['log', '-1', '--pretty=%s'])).resolves.toBe('feat: add commit controls');
    await expect(git(repo, ['status', '--short'])).resolves.toBe('');
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('rejects commit messages that only contain invisible text', async () => {
    const repo = await mkGitRepo();
    await writeFile(path.join(repo, 'tracked.txt'), 'changed\n');

    await expect(commitReviewChanges(repo, {
      includeUnstaged: true,
      message: '\u200B\u2060',
    })).rejects.toThrow('提交信息不能为空');
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('reports a push failure without hiding the completed local commit', async () => {
    const repo = await mkGitRepo();
    await git(repo, ['remote', 'add', 'origin', path.join(repo, 'missing-remote.git')]);
    await writeFile(path.join(repo, 'tracked.txt'), 'committed locally\n');

    const committed = await commitReviewChanges(repo, {
      includeUnstaged: true,
      message: 'fix: preserve partial push result',
      push: true,
    });

    expect(committed).toMatchObject({ ok: true, pushed: false });
    expect(committed.pushError).toBeTruthy();
    await expect(git(repo, ['log', '-1', '--pretty=%s'])).resolves.toBe('fix: preserve partial push result');
    await expect(git(repo, ['status', '--short'])).resolves.toBe('');
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('requires unstaged changes to be handled before creating and checking out a branch', async () => {
    const repo = await mkGitRepo();
    await writeFile(path.join(repo, 'tracked.txt'), 'changed\n');

    await expect(createAndCheckoutReviewBranch(repo, 'feature/blocked')).rejects.toThrow('未暂存更改');

    const dirtyTargetBranch = await createAndCheckoutReviewBranch(repo, 'feature/dirty-target', { allowUnstaged: true });
    expect(dirtyTargetBranch.currentBranch).toBe('feature/dirty-target');

    await git(repo, ['add', 'tracked.txt']);
    const branched = await createAndCheckoutReviewBranch(repo, 'feature/staged-ok');

    expect(branched.currentBranch).toBe('feature/staged-ok');

    const untrackedRepo = await mkGitRepo();
    await writeFile(path.join(untrackedRepo, 'scratch.txt'), 'scratch\n');

    await expect(createAndCheckoutReviewBranch(untrackedRepo, 'feature/untracked-blocked')).rejects.toThrow('未暂存更改');
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('auto-stages working changes when requested and carries the complete index to the new branch without committing', async () => {
    const repo = await mkGitRepo();
    const head = await git(repo, ['rev-parse', 'HEAD']);
    await writeFile(path.join(repo, 'staged.txt'), 'already staged\n');
    await git(repo, ['add', 'staged.txt']);
    await writeFile(path.join(repo, 'tracked.txt'), 'changed\n');
    await writeFile(path.join(repo, 'new.txt'), 'new file\n');
    await writeFile(path.join(repo, '.git', 'info', 'exclude'), 'ignored.log\n');
    await writeFile(path.join(repo, 'ignored.log'), 'ignored\n');

    const result = await createAndCheckoutReviewBranch(repo, 'feature/auto-stage', { stageUnstaged: true });

    expect(result.currentBranch).toBe('feature/auto-stage');
    expect(result.stagedSummary?.files.map((file) => file.path).sort()).toEqual(['new.txt', 'staged.txt', 'tracked.txt']);
    expect(result.unstagedSummary?.files).toEqual([]);
    await expect(git(repo, ['rev-parse', 'HEAD'])).resolves.toBe(head);
    await expect(git(repo, ['show', ':tracked.txt'])).resolves.toBe('changed');
    await expect(readFile(path.join(repo, 'new.txt'), 'utf8')).resolves.toBe('new file\n');
    await expect(readFile(path.join(repo, 'ignored.log'), 'utf8')).resolves.toBe('ignored\n');
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('preserves partial staging when branch creation fails, including ref namespace conflicts', async () => {
    const repo = await mkGitRepo();
    await git(repo, ['branch', 'existing']);
    await git(repo, ['branch', 'nested/branch']);
    await writeFile(path.join(repo, 'tracked.txt'), 'staged version\n');
    await git(repo, ['add', 'tracked.txt']);
    await writeFile(path.join(repo, 'tracked.txt'), 'working version\n');
    await writeFile(path.join(repo, 'untracked.txt'), 'untracked\n');
    const index = await git(repo, ['diff', '--cached']);
    const working = await git(repo, ['diff']);
    const branch = await git(repo, ['branch', '--show-current']);

    for (const name of ['invalid name', 'existing', 'existing/new', 'nested']) {
      await expect(createAndCheckoutReviewBranch(repo, name, { stageUnstaged: true })).rejects.toThrow();
      await expect(git(repo, ['diff', '--cached'])).resolves.toBe(index);
      await expect(git(repo, ['diff'])).resolves.toBe(working);
      await expect(git(repo, ['branch', '--show-current'])).resolves.toBe(branch);
      await expect(git(repo, ['ls-files', '--others', '--exclude-standard'])).resolves.toBe('untracked.txt');
    }
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('does not auto-stage unresolved merge conflicts', async () => {
    const repo = await mkGitRepo();
    await git(repo, ['checkout', '-b', 'other']);
    await writeFile(path.join(repo, 'tracked.txt'), 'other branch\n');
    await git(repo, ['commit', '-am', 'other change']);
    await git(repo, ['checkout', '-b', 'current', 'HEAD~1']);
    await writeFile(path.join(repo, 'tracked.txt'), 'current branch\n');
    await git(repo, ['commit', '-am', 'current change']);
    await expect(git(repo, ['merge', 'other'])).rejects.toThrow();
    const unmerged = await git(repo, ['ls-files', '--unmerged']);
    expect(unmerged).not.toBe('');

    await expect(createAndCheckoutReviewBranch(repo, 'feature/conflict', { stageUnstaged: true })).rejects.toThrow('合并冲突');
    await expect(git(repo, ['ls-files', '--unmerged'])).resolves.toBe(unmerged);
    await expect(git(repo, ['branch', '--show-current'])).resolves.toBe('current');
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('stages, unstages, and discards local git changes', async () => {
    const repo = await mkGitRepo();
    const trackedPath = path.join(repo, 'tracked.txt');
    const untrackedPath = path.join(repo, 'scratch.txt');
    await writeFile(trackedPath, 'changed\n');
    await writeFile(untrackedPath, 'scratch\n');

    const changed = await getDesktopReviewState(repo);
    expect(changed.unstagedSummary?.files.map((file) => file.path).sort()).toEqual(['scratch.txt', 'tracked.txt']);

    const staged = await stageReviewFiles(repo, ['tracked.txt']);
    expect(staged.state.stagedSummary?.files.map((file) => file.path)).toEqual(['tracked.txt']);

    const unstaged = await unstageReviewFiles(repo, ['tracked.txt']);
    expect(unstaged.state.stagedSummary?.files).toEqual([]);

    const discarded = await discardUnstagedReviewFiles(repo, ['tracked.txt', 'scratch.txt']);
    expect(discarded.state.unstagedSummary?.files).toEqual([]);
    await expect(readFile(trackedPath, 'utf8')).resolves.toBe('initial\n');
    await expect(readFile(untrackedPath, 'utf8')).rejects.toThrow();
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('treats a selected file path literally during stage, unstage, and discard', async () => {
    const repo = await mkGitRepo();
    const selected = ' [x].txt';
    const neighbour = ' x.txt';
    for (const name of [selected, neighbour]) await writeFile(path.join(repo, name), 'original\n');
    await git(repo, ['add', '--all']);
    await git(repo, ['commit', '-m', 'Add filenames containing pathspec characters']);
    for (const name of [selected, neighbour]) await writeFile(path.join(repo, name), 'changed\n');
    await stageReviewFiles(repo, [selected]);
    expect((await execFileAsync('git', ['diff', '--cached', '--name-only', '-z'], { cwd: repo })).stdout).toBe(selected + '\0');
    await unstageReviewFiles(repo, [selected]);
    expect(await git(repo, ['diff', '--cached', '--name-only'])).toBe('');
    await discardUnstagedReviewFiles(repo, [selected]);
    expect(await readFile(path.join(repo, selected), 'utf8')).toBe('original\n');
    expect(await readFile(path.join(repo, neighbour), 'utf8')).toBe('changed\n');
    const untracked = ' scratch.txt';
    await writeFile(path.join(repo, untracked), 'new\n');
    await discardUnstagedReviewFiles(repo, [untracked]);
    await expect(readFile(path.join(repo, untracked))).rejects.toThrow();
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);

  it('unstages a new file before the first commit without deleting working content', async () => {
    const repo = await mkdtemp(path.join(tmpdir(), 'setsuna-review-unborn-'));
    await git(repo, ['init']);
    await writeFile(path.join(repo, 'new.txt'), 'staged\n');
    await stageReviewFiles(repo, ['new.txt']);
    await writeFile(path.join(repo, 'new.txt'), 'edited after staging\n');
    await unstageReviewFiles(repo, ['new.txt']);
    expect(await git(repo, ['ls-files'])).toBe('');
    expect(await readFile(path.join(repo, 'new.txt'), 'utf8')).toBe('edited after staging\n');
  }, GIT_INTEGRATION_TEST_TIMEOUT_MS);
});

async function mkGitRepo(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'setsuna-review-state-test-'));
  await mkdir(root, { recursive: true });
  await git(root, ['init']);
  await git(root, ['config', 'core.autocrlf', 'false']);
  await git(root, ['config', 'core.eol', 'lf']);
  await git(root, ['config', 'user.email', 'setsuna@example.invalid']);
  await git(root, ['config', 'user.name', 'Setsuna Test']);
  await writeFile(path.join(root, 'tracked.txt'), 'initial\n');
  await git(root, ['add', 'tracked.txt']);
  await git(root, ['commit', '-m', 'initial']);
  await git(root, ['branch', '-M', 'main']);
  return root;
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-c', 'core.quotepath=false', ...args], { cwd });
  return stdout.trim();
}
