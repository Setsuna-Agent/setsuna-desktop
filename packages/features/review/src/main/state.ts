import {
  detectWorkspacePreviewImageMimeType,
  isProbablyBinaryFileContent,
} from '@setsuna-desktop/contracts';
import type {
  DesktopCommitMessageGenerationSource,
  DesktopDiffFile,
  DesktopDiffSummary,
  DesktopReviewActionResult,
  DesktopReviewBranch,
  DesktopReviewCheckoutOptions,
  DesktopReviewCheckoutResult,
  DesktopReviewCheckoutSource,
  DesktopReviewCommitInput,
  DesktopReviewCommitMessage,
  DesktopReviewCommitResult,
  DesktopReviewCreateBranchOptions,
  DesktopReviewPushResult,
  DesktopReviewPullResult,
  DesktopReviewPullOptions,
  DesktopReviewState,
  DesktopReviewStateOptions,
} from '../contracts/index.js';
import { COMMIT_MESSAGE_HISTORY_LIMIT, MAX_COMMIT_MESSAGE_EXAMPLE_CHARS } from '../contracts/index.js';
import { realpath, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  classifyReviewImages,
  readResolvedReviewFile,
  resolveReviewWorkspaceFile,
  type ReviewDiffVersionContext,
} from './image-classification.js';
import { runGit, runGitRaw } from './git-command.js';
import { pullGitChanges } from './git-pull.js';
import { gitErrorMessage, savedGitChangesMessage, stashGitChanges, type SavedGitChanges } from './git-stash.js';
import { MAX_DIFF_LINES_PER_FILE, parseUnifiedDiff } from './diff-parser.js';
import { readCommitMessageContext } from './commit-message-context.js';

const MAX_UNTRACKED_FILE_BYTES = 512 * 1024;
const MAX_COMMIT_MESSAGE_SOURCE_CHARS = 24_000;
const REVIEW_DIFF_CONTEXT_LINES = 6;
const REVIEW_FILE_KIND_SAMPLE_BYTES = 64 * 1024;
const pendingBranchChanges = new Set<string>();

export type DesktopReviewRepositoryLocation = {
  workspaceRoot: string;
  gitRoot: string | null;
  gitDirectory: string | null;
  gitCommonDirectory: string | null;
};

export async function getDesktopReviewState(workspaceRoot: string, options: DesktopReviewStateOptions = {}): Promise<DesktopReviewState> {
  const repository = await resolveDesktopReviewRepository(workspaceRoot);
  const root = repository.workspaceRoot;
  const gitRoot = repository.gitRoot;
  if (!gitRoot) {
    return {
      isGitRepository: false,
      workspaceRoot: root,
      gitRoot: null,
      currentBranch: null,
      currentRemoteRef: null,
      baseRef: null,
      baseRefs: [],
      branches: [],
      currentRemoteSummary: null,
      branchSummary: null,
      stagedSummary: null,
      unstagedSummary: null,
    };
  }

  const currentBranch = await currentGitBranchName(gitRoot);
  const [baseRefs, detachedHead] = await Promise.all([
    listBaseRefs(gitRoot),
    currentBranch === null ? shortGitHead(gitRoot) : undefined,
  ]);
  const currentRemoteRef = await resolveCurrentRemoteRef(gitRoot, baseRefs, currentBranch);
  const baseRef = resolveBaseRef(options.baseRef, baseRefs, currentBranch, currentRemoteRef);
  const includeBranchSummary = options.includeBranchSummary !== false;
  const status = await gitStatusPorcelain(gitRoot);
  const branches = await listBranches(gitRoot, currentBranch, dirtyFileCountFromStatus(status));
  const [branchSummary, fallbackCurrentRemoteSummary, stagedSummary, unstagedSummary] = await Promise.all([
    includeBranchSummary && baseRef ? branchDiffSummary(gitRoot, baseRef) : Promise.resolve(null),
    includeBranchSummary && currentRemoteRef && currentRemoteRef !== baseRef
      ? branchDiffSummary(gitRoot, currentRemoteRef)
      : Promise.resolve(null),
    diffSummary(gitRoot, ['--cached', '--'], {
      before: { kind: 'git', revision: 'HEAD' },
      after: { kind: 'index' },
    }),
    unstagedDiffSummary(gitRoot),
  ]);
  const currentRemoteSummary = currentRemoteRef === baseRef ? branchSummary : fallbackCurrentRemoteSummary;

  return {
    isGitRepository: true,
    isWorktree: isLinkedWorktree(repository),
    workspaceRoot: root,
    gitRoot,
    currentBranch,
    detachedHead,
    currentRemoteRef,
    baseRef,
    baseRefs,
    branches,
    currentRemoteSummary,
    branchSummary,
    stagedSummary,
    unstagedSummary,
  };
}

export async function resolveDesktopReviewRepository(value: string): Promise<DesktopReviewRepositoryLocation> {
  const workspaceRoot = await resolveWorkspaceDirectory(value);
  const gitRoot = await gitRootFor(workspaceRoot);
  if (!gitRoot) return {
    workspaceRoot,
    gitRoot: null,
    gitDirectory: null,
    gitCommonDirectory: null,
  };
  const gitDirectory = await runGit(['rev-parse', '--absolute-git-dir'], gitRoot)
    .then((result) => path.resolve(result))
    .catch(() => path.join(gitRoot, '.git'));
  const gitCommonDirectory = await runGit(['rev-parse', '--path-format=absolute', '--git-common-dir'], gitRoot)
    .then((result) => path.resolve(result))
    .catch(() => gitDirectory);
  return { workspaceRoot, gitRoot, gitDirectory, gitCommonDirectory };
}

export async function stageReviewFiles(workspaceRoot: string, filePaths: string[]): Promise<DesktopReviewActionResult> {
  const { root, gitRoot, files } = await resolveReviewAction(workspaceRoot, filePaths);
  await runGit(['--literal-pathspecs', 'add', '--', ...files], gitRoot);
  return {
    ok: true,
    files,
    state: await getDesktopReviewState(root),
  };
}

export async function unstageReviewFiles(workspaceRoot: string, filePaths: string[]): Promise<DesktopReviewActionResult> {
  const { root, gitRoot, files } = await resolveReviewAction(workspaceRoot, filePaths);
  const hasHead = await runGit(['rev-parse', '--verify', 'HEAD'], gitRoot).then(() => true).catch(() => false);
  // An unborn branch has no tree to reset against; remove only the index entries.
  await runGit(hasHead
    ? ['--literal-pathspecs', 'reset', '--', ...files]
    : ['--literal-pathspecs', 'rm', '--cached', '--force', '--ignore-unmatch', '--', ...files], gitRoot);
  return {
    ok: true,
    files,
    state: await getDesktopReviewState(root),
  };
}

export async function discardUnstagedReviewFiles(workspaceRoot: string, filePaths: string[]): Promise<DesktopReviewActionResult> {
  const { root, gitRoot, files } = await resolveReviewAction(workspaceRoot, filePaths);
  const untracked = new Set(
    (
      await runGitRaw(['--literal-pathspecs', 'ls-files', '-z', '--others', '--exclude-standard', '--', ...files], gitRoot)
    )
      .split('\0')
      .filter(Boolean),
  );

  const tracked = files.filter((filePath) => !untracked.has(filePath));
  if (tracked.length) await runGit(['--literal-pathspecs', 'restore', '--worktree', '--', ...tracked], gitRoot);
  await Promise.all(
    files
      .filter((filePath) => untracked.has(filePath))
      .map((filePath) => rm(path.resolve(gitRoot, filePath), { force: true, recursive: false })),
  );

  return {
    ok: true,
    files,
    state: await getDesktopReviewState(root),
  };
}

export async function checkoutReviewBranch(
  workspaceRoot: string,
  branchName: string,
  { stashFrom }: DesktopReviewCheckoutOptions = {},
): Promise<DesktopReviewCheckoutResult> {
  const root = await resolveWorkspaceDirectory(workspaceRoot);
  const gitRoot = await requireBranchSwitchableGitRoot(root);
  const normalized = normalizeBranchName(branchName);
  return withBranchChange(gitRoot, async () => {
    const currentBranch = await currentGitBranchName(gitRoot);
    const branches = await listBranches(gitRoot, currentBranch, 0);
    const branch = branches.find((candidate) => candidate.name === normalized && !candidate.remote);
    if (!branch) throw new Error('分支不存在。');
    if (branch.otherWorktreePath) throw new Error(`分支已被其他工作树占用：${branch.otherWorktreePath}`);
    if (branch.current) return { status: 'checked-out', state: await getDesktopReviewState(root) };

    if (stashFrom) await assertCheckoutSource(gitRoot, stashFrom);
    let saved: SavedGitChanges | undefined;
    try {
      if (await hasCheckoutChanges(gitRoot)) {
        const head = await runGit(['rev-parse', '--verify', 'HEAD'], gitRoot).catch(() => {
          throw new Error('当前分支还没有提交，无法暂存本地改动。');
        });
        await assertStashCanSwitch(gitRoot);
        if (!stashFrom) return { status: 'stash-required', source: { branch: currentBranch, head } };

        // The decision was made for one checkout. Recheck before changing it and before switching.
        await assertCheckoutSource(gitRoot, stashFrom);
        saved = await stashGitChanges(gitRoot, `Setsuna before switching to ${normalized}`, true);
        if (await hasCheckoutChanges(gitRoot)) throw new Error('工作区还有本地改动未能暂存，切换已停止。');
        await assertCheckoutSource(gitRoot, stashFrom);
      }
      // Git must protect ignored files too, since they are outside the stash.
      await runGit(['switch', '--no-guess', '--no-overwrite-ignore', normalized], gitRoot);
      return { status: 'checked-out', state: await getDesktopReviewState(root) };
    } catch (error) {
      // Keep the saved entry available regardless of which checkout Git left behind.
      if (saved) throw new Error(`${gitErrorMessage(error)}\n${savedGitChangesMessage(saved)}`, { cause: error });
      throw error;
    }
  });
}

function hasCheckoutChanges(gitRoot: string): Promise<boolean> {
  return runGit(['--no-optional-locks', 'status', '--porcelain=v1', '--untracked-files=normal', '--ignore-submodules=none'], gitRoot)
    .then(Boolean);
}

async function assertCheckoutSource(gitRoot: string, source: DesktopReviewCheckoutSource): Promise<void> {
  const [branch, head] = await Promise.all([
    currentGitBranchName(gitRoot),
    runGit(['rev-parse', '--verify', 'HEAD'], gitRoot).catch(() => null),
  ]);
  if (branch !== source.branch || head !== source.head) {
    throw new Error('当前检出已变化，请重新选择要切换的分支。');
  }
}

async function assertStashCanSwitch(gitRoot: string): Promise<void> {
  const gitDirectory = await runGit(['rev-parse', '--absolute-git-dir'], gitRoot);
  const operations = await Promise.all(
    ['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'sequencer', 'BISECT_START'].map((name) =>
      stat(path.join(gitDirectory, name)).then(() => true).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return false;
        throw error;
      }),
    ),
  );
  if (operations.some(Boolean)) throw new Error('请先完成当前 Git 操作，再切换分支。');
}

async function withBranchChange<T>(gitRoot: string, operation: () => Promise<T>): Promise<T> {
  if (pendingBranchChanges.has(gitRoot)) throw new Error('该工作区正在切换分支。');
  pendingBranchChanges.add(gitRoot);
  try {
    return await operation();
  } finally {
    pendingBranchChanges.delete(gitRoot);
  }
}

export async function createAndCheckoutReviewBranch(
  workspaceRoot: string,
  branchName: string,
  options: DesktopReviewCreateBranchOptions = {},
): Promise<DesktopReviewState> {
  const root = await resolveWorkspaceDirectory(workspaceRoot);
  const gitRoot = await requireBranchSwitchableGitRoot(root);
  const normalized = normalizeBranchName(branchName);
  return withBranchChange(gitRoot, async () => {
    await assertValidBranchName(gitRoot, normalized);
    if (options.stageUnstaged === true) {
      // Validate before touching the index; auto-staging must not mark merge conflicts resolved.
      const exists = await runGit(['show-ref', '--verify', '--quiet', `refs/heads/${normalized}`], gitRoot)
        .then(() => true, () => false);
      if (exists) throw new Error('分支已存在。');
      if (await runGit(['ls-files', '--unmerged'], gitRoot)) throw new Error('请先解决当前工作区的合并冲突。');
    } else if (!options.allowUnstaged && await hasUnstagedChanges(gitRoot)) {
      throw new Error('请先暂存或丢弃当前工作区的未暂存更改。');
    }
    await runGit(['checkout', '-b', normalized], gitRoot);
    // Git must accept the new ref before auto-staging can replace a partial index.
    if (options.stageUnstaged === true) await runGit(['add', '--all'], gitRoot);
    return getDesktopReviewState(root);
  });
}

export async function getReviewCommitMessage(workspaceRoot: string): Promise<DesktopReviewCommitMessage> {
  const gitRoot = await requireGitRoot(await resolveWorkspaceDirectory(workspaceRoot));
  const oid = await runGit(['rev-parse', '--verify', 'HEAD'], gitRoot).catch(() => {
    throw new Error('当前分支还没有可修改的提交。');
  });
  const [branch, message, context] = await Promise.all([
    currentGitBranchName(gitRoot),
    runGit(['log', '-1', '--format=%B', oid], gitRoot),
    readCommitMessageContext(gitRoot, oid),
  ]);
  return { oid, branch, message, context };
}

async function assertAmendTarget(gitRoot: string, target: DesktopReviewCommitInput['amend']) {
  if (!target) return;
  const [oid, branch] = await Promise.all([
    runGit(['rev-parse', '--verify', 'HEAD'], gitRoot).catch(() => ''),
    currentGitBranchName(gitRoot),
  ]);
  if (oid !== target.oid || branch !== target.branch) throw new Error('编辑期间分支或最新提交已变化，请重新打开“提交（修改）”。');
}

export async function commitReviewChanges(
  workspaceRoot: string,
  input: DesktopReviewCommitInput,
): Promise<DesktopReviewCommitResult> {
  const root = await resolveWorkspaceDirectory(workspaceRoot);
  const gitRoot = await requireGitRoot(root);
  const message = normalizeCommitMessage(input.message);
  await assertAmendTarget(gitRoot, input.amend);
  if (input.includeUnstaged === true) await runGit(['add', '--all'], gitRoot);

  const stagedFiles = await runGit(['diff', '--cached', '--name-only', '--'], gitRoot)
    .then((output) => output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))
    .catch(() => []);
  if (!stagedFiles.length && !input.amend) throw new Error('没有可提交的暂存更改。');

  await assertAmendTarget(gitRoot, input.amend);
  // Amending a message must also preserve commits intentionally created empty.
  await runGit(['commit', ...(input.amend ? ['--amend', '--allow-empty'] : []), '-m', message], gitRoot);
  let commitHash = await runGit(['rev-parse', '--short', 'HEAD'], gitRoot).catch(() => '');
  let pushed = false;
  let pushError: string | undefined;
  let syncError: string | undefined;
  if (input.push || input.sync) {
    try {
      if (input.sync) {
        const upstream = await runGit(['rev-parse', '--verify', '@{upstream}'], gitRoot).catch(() => '');
        if (upstream) await pullGitChanges(gitRoot, true);
      }
      await pushCurrentBranch(gitRoot);
      pushed = true;
      if (input.sync) commitHash = await runGit(['rev-parse', '--short', 'HEAD'], gitRoot);
    } catch (error) {
      // 此时提交已经持久化，因此将推送失败报告为部分失败。
      const message = error instanceof Error ? error.message : String(error);
      if (input.sync) syncError = message; else pushError = message;
    }
  }
  return {
    ok: true,
    commitHash,
    pushed,
    ...(pushError ? { pushError } : {}),
    ...(input.sync ? { synced: pushed, ...(syncError ? { syncError } : {}) } : {}),
    state: await getDesktopReviewState(root),
  };
}

export async function pushReviewBranch(workspaceRoot: string): Promise<DesktopReviewPushResult> {
  const root = await resolveWorkspaceDirectory(workspaceRoot);
  const gitRoot = await requireGitRoot(root);
  await pushCurrentBranch(gitRoot);
  return {
    ok: true,
    pushed: true,
    state: await getDesktopReviewState(root),
  };
}

export async function pullReviewBranch(workspaceRoot: string, options: DesktopReviewPullOptions = {}): Promise<DesktopReviewPullResult> {
  const root = await resolveWorkspaceDirectory(workspaceRoot);
  const gitRoot = await requireGitRoot(root);
  await pullGitChanges(gitRoot, options.rebase === true);
  return { ok: true, pulled: true, state: await getDesktopReviewState(root) };
}

export async function getCommitMessageGenerationSource(
  workspaceRoot: string,
  includeUnstaged = false,
): Promise<DesktopCommitMessageGenerationSource> {
  const root = await resolveWorkspaceDirectory(workspaceRoot);
  const gitRoot = await requireGitRoot(root);
  const [status, stagedDiff, unstagedDiff, untrackedFiles, recentMessages] = await Promise.all([
    // The status must describe the same scope as the diff, including partially staged files.
    includeUnstaged ? gitStatusPorcelain(gitRoot) : runGit(['diff', '--cached', '--name-status', '--no-renames', '--'], gitRoot),
    runGit(['diff', '--no-ext-diff', '--cached', '--unified=3', '--'], gitRoot).catch(() => ''),
    includeUnstaged ? runGit(['diff', '--no-ext-diff', '--unified=3', '--'], gitRoot).catch(() => '') : Promise.resolve(''),
    includeUnstaged
      ? runGit(['ls-files', '--others', '--exclude-standard'], gitRoot)
        .then((output) => output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))
        .catch(() => [])
      : Promise.resolve([]),
    // Full messages retain body conventions; unborn repositories have no examples yet.
    runGit(['log', '--date-order', '--no-merges', `--max-count=${COMMIT_MESSAGE_HISTORY_LIMIT}`, '--format=%B%x00', 'HEAD', '--'], gitRoot)
      .then((output) => output.split('\0').map((message) => message.trim().slice(0, MAX_COMMIT_MESSAGE_EXAMPLE_CHARS)).filter(Boolean))
      .catch(() => []),
  ]);
  const untrackedSummary = untrackedFiles.length ? `Untracked files:\n${untrackedFiles.map((file) => `- ${file}`).join('\n')}` : '';
  const diff = truncateCommitMessageSource(
    [
      stagedDiff ? `Staged diff:\n${stagedDiff}` : '',
      unstagedDiff ? `Unstaged diff:\n${unstagedDiff}` : '',
      untrackedSummary,
    ].filter(Boolean).join('\n\n'),
  );
  if (!status.trim() && !diff.trim()) throw new Error('没有可生成提交信息的更改。');
  return {
    branch: await currentGitBranch(gitRoot),
    status,
    diff,
    recentMessages,
  };
}

async function resolveWorkspaceDirectory(value: string): Promise<string> {
  const trimmed = value.trim();
  if (!trimmed) throw new Error('请先选择项目目录。');
  const resolved = await realpath(path.resolve(trimmed));
  const workspaceStat = await stat(resolved);
  if (!workspaceStat.isDirectory()) throw new Error('项目目录不存在。');
  return resolved;
}

async function gitRootFor(workspaceRoot: string): Promise<string | null> {
  return runGit(['rev-parse', '--show-toplevel'], workspaceRoot).catch(() => null);
}

async function requireGitRoot(workspaceRoot: string): Promise<string> {
  const gitRoot = await gitRootFor(workspaceRoot);
  if (!gitRoot) throw new Error('不是 Git 仓库。');
  return gitRoot;
}

function isLinkedWorktree(repository: DesktopReviewRepositoryLocation): boolean {
  return Boolean(repository.gitDirectory && repository.gitCommonDirectory
    && path.relative(repository.gitCommonDirectory, repository.gitDirectory));
}

async function requireBranchSwitchableGitRoot(workspaceRoot: string): Promise<string> {
  const repository = await resolveDesktopReviewRepository(workspaceRoot);
  if (!repository.gitRoot) throw new Error('不是 Git 仓库。');
  // Enforce this at the native operation too, before checkout or auto-staging.
  if (isLinkedWorktree(repository)) throw new Error('工作树已绑定 HEAD，不能切换或创建并检出分支。');
  return repository.gitRoot;
}

async function resolveReviewAction(workspaceRoot: string, filePaths: string[]): Promise<{ root: string; gitRoot: string; files: string[] }> {
  const root = await resolveWorkspaceDirectory(workspaceRoot);
  const gitRoot = await requireGitRoot(root);
  const files = normalizeReviewFilePaths(gitRoot, filePaths);
  if (!files.length) throw new Error('没有选择文件。');
  return { root, gitRoot, files };
}

function normalizeReviewFilePaths(gitRoot: string, filePaths: string[]): string[] {
  const seen = new Set<string>();
  const files: string[] = [];
  for (const rawPath of filePaths) {
    const normalized = normalizeReviewFilePath(gitRoot, rawPath);
    if (!seen.has(normalized)) {
      seen.add(normalized);
      files.push(normalized);
    }
  }
  return files;
}

function normalizeReviewFilePath(gitRoot: string, filePath: string): string {
  if (!filePath || filePath.includes('\0')) throw new Error('文件路径为空或无效。');
  if (path.isAbsolute(filePath)) throw new Error('文件路径必须在项目内。');
  const absolutePath = path.resolve(gitRoot, filePath);
  const relative = path.relative(gitRoot, absolutePath);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new Error('文件路径必须在项目内。');
  return relative.split(path.sep).join('/');
}

async function currentGitBranch(gitRoot: string): Promise<string | null> {
  const branch = await currentGitBranchName(gitRoot);
  if (branch) return branch;
  return (await shortGitHead(gitRoot)) ?? null;
}

async function currentGitBranchName(gitRoot: string): Promise<string | null> {
  const branch = await runGit(['branch', '--show-current'], gitRoot).catch(() => '');
  return branch || null;
}

function shortGitHead(gitRoot: string): Promise<string | undefined> {
  return runGit(['rev-parse', '--short', 'HEAD'], gitRoot).catch(() => undefined);
}

async function listBaseRefs(gitRoot: string): Promise<string[]> {
  const [localRefs, remoteRefs] = await Promise.all([
    runGit(['for-each-ref', '--format=%(refname:short)', 'refs/heads'], gitRoot).catch(() => ''),
    runGit(['for-each-ref', '--format=%(refname:short)', 'refs/remotes'], gitRoot).catch(() => ''),
  ]);
  const locals = localRefs.split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const remotes = remoteRefs.split(/\r?\n/)
    .map((line) => line.trim())
    .filter((ref) => ref && !isRemoteHeadRef(ref));
  return sortBaseRefs([...new Set([...locals, ...remotes])]);
}

function isRemoteHeadRef(ref: string): boolean {
  return ref.endsWith('/HEAD') || !ref.includes('/');
}

async function listBranches(gitRoot: string, currentBranch: string | null, uncommittedFiles: number): Promise<DesktopReviewBranch[]> {
  const localRefs = await runGitRaw([
    'for-each-ref', '--format=%(refname:lstrip=2)%00%(worktreepath)%00', 'refs/heads',
  ], gitRoot).catch(() => '');
  const refs = new Map<string, string>();
  // Only the newline after the final NUL ends a ref; a path can contain newlines.
  for (const record of localRefs.split(/\0\r?\n/u)) {
    const [name, worktreePath = ''] = record.split('\0');
    if (name) refs.set(name, worktreePath);
  }
  // A current branch can exist before it has its first commit and appears in refs/heads.
  if (currentBranch) refs.set(currentBranch, '');
  return Array.from(refs, ([name, worktreePath]) => ({
    name,
    current: name === currentBranch,
    remote: false,
    uncommittedFiles: name === currentBranch ? uncommittedFiles : 0,
    ...(worktreePath ? { otherWorktreePath: path.normalize(worktreePath) } : {}),
  })).sort((left, right) => {
    if (left.current) return -1;
    if (right.current) return 1;
    return left.name.localeCompare(right.name);
  });
}

function sortBaseRefs(refs: string[]): string[] {
  const priority = new Map(['origin/main', 'origin/master', 'upstream/main', 'upstream/master', 'main', 'master'].map((ref, index) => [ref, index]));
  return [...refs].sort((left, right) => {
    const leftPriority = priority.get(left);
    const rightPriority = priority.get(right);
    if (leftPriority !== undefined || rightPriority !== undefined) return (leftPriority ?? Number.MAX_SAFE_INTEGER) - (rightPriority ?? Number.MAX_SAFE_INTEGER);
    return left.localeCompare(right);
  });
}

function resolveBaseRef(
  requestedBaseRef: string | null | undefined,
  baseRefs: string[],
  currentBranch: string | null,
  currentRemoteRef: string | null,
): string | null {
  const requested = requestedBaseRef?.trim();
  if (requested && baseRefs.includes(requested)) return requested;
  if (currentRemoteRef && baseRefs.includes(currentRemoteRef)) return currentRemoteRef;
  for (const candidate of defaultBaseRefCandidates(currentBranch)) {
    if (baseRefs.includes(candidate)) return candidate;
  }
  return baseRefs[0] ?? null;
}

async function resolveCurrentRemoteRef(gitRoot: string, baseRefs: string[], currentBranch: string | null): Promise<string | null> {
  const upstream = await runGit(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'], gitRoot).catch(() => '');
  if (upstream && baseRefs.includes(upstream)) return upstream;
  if (!currentBranch) return null;
  for (const candidate of [`origin/${currentBranch}`, `upstream/${currentBranch}`]) {
    if (baseRefs.includes(candidate)) return candidate;
  }
  return null;
}

function defaultBaseRefCandidates(currentBranch: string | null): string[] {
  if (currentBranch === 'master') return ['origin/master', 'upstream/master', 'master', 'origin/main', 'upstream/main', 'main'];
  if (currentBranch === 'main') return ['origin/main', 'upstream/main', 'main', 'origin/master', 'upstream/master', 'master'];
  return ['origin/main', 'origin/master', 'upstream/main', 'upstream/master', 'main', 'master'];
}

async function branchDiffSummary(gitRoot: string, baseRef: string): Promise<DesktopDiffSummary> {
  const mergeBase = await runGit(['merge-base', baseRef, 'HEAD'], gitRoot).catch(() => baseRef);
  const [tracked, untracked] = await Promise.all([
    diffSummary(gitRoot, [mergeBase, '--'], {
      before: { kind: 'git', revision: mergeBase },
      after: { kind: 'workspace' },
    }),
    untrackedDiffSummary(gitRoot),
  ]);
  return mergeDiffSummaries(tracked, untracked);
}

async function gitStatusPorcelain(gitRoot: string): Promise<string> {
  return runGit(['--no-optional-locks', 'status', '--short', '--untracked-files=all'], gitRoot).catch(() => '');
}

async function hasUnstagedChanges(gitRoot: string): Promise<boolean> {
  const [trackedHasChanges, untrackedFiles] = await Promise.all([
    runGit(['diff', '--quiet', '--'], gitRoot)
      .then(() => false)
      .catch(() => true),
    runGit(['ls-files', '--others', '--exclude-standard'], gitRoot).catch(() => ''),
  ]);
  return trackedHasChanges || Boolean(untrackedFiles.trim());
}

function dirtyFileCountFromStatus(status: string): number {
  const paths = new Set<string>();
  for (const line of status.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const rawPath = line.slice(3).trim();
    if (!rawPath) continue;
    paths.add(normalizeStatusPath(rawPath));
  }
  return paths.size;
}

function normalizeStatusPath(value: string): string {
  const renameArrow = ' -> ';
  return value.includes(renameArrow) ? value.slice(value.lastIndexOf(renameArrow) + renameArrow.length).trim() : value;
}

function normalizeBranchName(value: string): string {
  const branchName = value.trim();
  if (!branchName) throw new Error('分支名称不能为空。');
  if (branchName.startsWith('-')) throw new Error('分支名称无效。');
  return branchName;
}

async function assertValidBranchName(gitRoot: string, branchName: string): Promise<void> {
  await runGit(['check-ref-format', '--branch', branchName], gitRoot).catch(() => {
    throw new Error('分支名称无效。');
  });
}

function normalizeCommitMessage(value: string | null | undefined): string {
  const message = stripInvisibleCommitMessageChars(String(value ?? '')).replace(/\r\n?/g, '\n').trim();
  if (!message) throw new Error('提交信息不能为空。');
  return message;
}

function stripInvisibleCommitMessageChars(value: string): string {
  // eslint-disable-next-line no-control-regex -- 提交消息可能包含从模型输出复制的隐藏控制字符。
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/gu, '');
}

async function pushCurrentBranch(gitRoot: string): Promise<void> {
  const branch = await currentGitBranchName(gitRoot);
  if (!branch) throw new Error('当前不是可推送的本地分支。');
  const upstream = await runGit(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'], gitRoot).catch(() => '');
  if (upstream) {
    await runGit(['push'], gitRoot);
    return;
  }
  const remotes = await runGit(['remote'], gitRoot)
    .then((output) => output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))
    .catch((): string[] => []);
  const remote = remotes.includes('origin') ? 'origin' : remotes[0];
  if (!remote) throw new Error('没有可推送的远端。');
  await runGit(['push', '-u', remote, branch], gitRoot);
}

function truncateCommitMessageSource(value: string): string {
  if (value.length <= MAX_COMMIT_MESSAGE_SOURCE_CHARS) return value;
  return `${value.slice(0, MAX_COMMIT_MESSAGE_SOURCE_CHARS)}\n\n[diff truncated]`;
}

async function unstagedDiffSummary(gitRoot: string): Promise<DesktopDiffSummary> {
  const [tracked, untrackedFiles] = await Promise.all([
    diffSummary(gitRoot, ['--'], {
      before: { kind: 'index' },
      after: { kind: 'workspace' },
    }),
    runGit(['ls-files', '--others', '--exclude-standard'], gitRoot)
      .then((output) => output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))
      .catch(() => []),
  ]);
  const untracked = await Promise.all(untrackedFiles.map((filePath) => summarizeUntrackedFile(gitRoot, filePath)));
  return mergeDiffSummaries(tracked, untrackedSummary(untracked));
}

async function untrackedDiffSummary(gitRoot: string): Promise<DesktopDiffSummary> {
  const untrackedFiles = await runGit(['ls-files', '--others', '--exclude-standard'], gitRoot)
    .then((output) => output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))
    .catch(() => []);
  const untracked = await Promise.all(untrackedFiles.map((filePath) => summarizeUntrackedFile(gitRoot, filePath)));
  return untrackedSummary(untracked);
}

function untrackedSummary(files: Array<DesktopDiffFile | null>): DesktopDiffSummary {
  return {
    files: files.filter((file): file is DesktopDiffFile => Boolean(file)),
    additions: files.reduce((total, file) => total + (file?.additions ?? 0), 0),
    deletions: 0,
  };
}

async function diffSummary(
  gitRoot: string,
  diffArgs: string[],
  versions: ReviewDiffVersionContext,
): Promise<DesktopDiffSummary> {
  const output = await runGit([
    'diff',
    '--no-ext-diff',
    '--find-renames',
    `--unified=${REVIEW_DIFF_CONTEXT_LINES}`,
    ...diffArgs,
  ], gitRoot).catch(() => '');
  const summary = parseUnifiedDiff(output);
  await classifyReviewImages(gitRoot, summary, versions);
  return summary;
}

async function summarizeUntrackedFile(gitRoot: string, relativePath: string): Promise<DesktopDiffFile | null> {
  const resolved = await resolveReviewWorkspaceFile(gitRoot, relativePath);
  if (!resolved) return null;
  if (resolved.size > MAX_UNTRACKED_FILE_BYTES) {
    const sample = await readResolvedReviewFile(resolved.targetPath, REVIEW_FILE_KIND_SAMPLE_BYTES);
    const contentKind = sample && detectWorkspacePreviewImageMimeType(sample)
      ? 'image'
      : sample && isProbablyBinaryFileContent(sample)
        ? 'binary'
        : undefined;
    return {
      path: relativePath,
      action: 'Created',
      additions: 0,
      deletions: 0,
      ...(contentKind ? { contentKind } : {}),
      truncated: !contentKind,
      lines: [],
    };
  }
  const buffer = await readResolvedReviewFile(resolved.targetPath, MAX_UNTRACKED_FILE_BYTES);
  if (!buffer) return null;
  if (detectWorkspacePreviewImageMimeType(buffer)) {
    return {
      path: relativePath,
      action: 'Created',
      additions: 0,
      deletions: 0,
      contentKind: 'image',
      truncated: false,
      lines: [],
    };
  }
  if (isProbablyBinaryFileContent(buffer)) {
    return {
      path: relativePath,
      action: 'Created',
      additions: 0,
      deletions: 0,
      contentKind: 'binary',
      truncated: false,
      lines: [],
    };
  }
  const content = buffer.toString('utf8');
  const lines = content.split(/\r?\n/);
  const truncated = lines.length > MAX_DIFF_LINES_PER_FILE;
  return {
    path: relativePath,
    action: 'Created',
    additions: content ? lines.length : 0,
    deletions: 0,
    truncated,
    lines: lines.slice(0, MAX_DIFF_LINES_PER_FILE).map((line, index) => ({
      type: 'added',
      lineNumber: index + 1,
      newLine: index + 1,
      content: line,
    })),
    ...(truncated ? {} : { patch: untrackedFilePatch(relativePath, content) }),
  };
}

function untrackedFilePatch(relativePath: string, content: string): string {
  const safePath = relativePath.replace(/[\r\n]/gu, '');
  const normalized = content.replace(/\r\n/gu, '\n');
  const lines = normalized
    ? normalized.replace(/\n$/u, '').split('\n')
    : [];
  return [
    `diff --git a/${safePath} b/${safePath}`,
    'new file mode 100644',
    '--- /dev/null',
    `+++ b/${safePath}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((line) => `+${line}`),
  ].join('\n');
}

function mergeDiffSummaries(left: DesktopDiffSummary, right: DesktopDiffSummary): DesktopDiffSummary {
  return {
    files: [...left.files, ...right.files],
    additions: left.additions + right.additions,
    deletions: left.deletions + right.deletions,
  };
}
