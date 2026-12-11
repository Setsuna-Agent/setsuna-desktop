import { randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readGitEntries, runGit, runGitRaw } from './git-command.js';

export type SavedGitChanges = { oid: string; ref: string; subject: string };

export async function stashGitChanges(gitRoot: string, description: string, includeUntracked = false): Promise<SavedGitChanges | undefined> {
  const [hasAssumedFiles] = await Promise.all([protectAssumedFiles(gitRoot), protectReplacements(gitRoot, includeUntracked)]);
  if (hasAssumedFiles) {
    // Even a matching file can have a stale stat entry. Refresh after verification so stash's reset can proceed.
    await runGit(['-c', 'core.ignoreStat=false', 'update-index', '-q', '--really-refresh'], gitRoot);
  }
  const message = `${description} ${randomUUID()}`;
  const findSaved = async () => (await listGitStashes(gitRoot)).find((entry) => entry.subject.endsWith(message));
  try {
    await runGit(['stash', 'push', ...(includeUntracked ? ['--include-untracked'] : []), '--message', message], gitRoot);
  } catch (error) {
    // Git can write a stash before reporting a failure to clear the working tree.
    const saved = await findSaved().catch(() => undefined);
    if (saved) throw new Error(`${gitErrorMessage(error)}\n${savedGitChangesMessage(saved)}`, { cause: error });
    throw error;
  }
  // A clean worktree creates no entry. Identify this operation's stash even if another process adds one.
  return findSaved();
}

async function protectAssumedFiles(gitRoot: string): Promise<boolean> {
  const assumed = new Set<string>();
  await readGitEntries(['ls-files', '-v', '-z'], gitRoot, (entry) => {
    if (entry.startsWith('h ')) assumed.add(entry.slice(2));
  });
  if (!assumed.size) return false;

  // Stash trusts assume-unchanged when saving and ignores it during reset. Compare
  // against the staged versions with Git's filters and modes, preserving the real index.
  const source = await runGitRaw(['rev-parse', '--path-format=absolute', '--git-path', 'index'], gitRoot);
  const directory = await mkdtemp(path.join(tmpdir(), 'setsuna-stash-'));
  try {
    const indexFile = path.join(directory, 'index');
    await copyFile(source.replace(/\r?\n$/u, ''), indexFile);
    const config = ['-c', 'core.fsmonitor=false', '-c', 'core.ignoreStat=false', '-c', 'core.splitIndex=false'];
    await runGitRaw([...config, 'update-index', '--no-assume-unchanged', '-z', '--stdin'], gitRoot, {
      indexFile, input: [...assumed].join('\0') + '\0',
    });
    let hidden: string | undefined;
    await readGitEntries([...config, '--no-optional-locks', 'diff', '--no-ext-diff',
      '--name-only', '--no-renames', '--ignore-submodules=none', '-z', '--'], gitRoot, (file) => {
      if (!hidden && assumed.has(file)) hidden = file;
    }, indexFile);
    if (hidden) throw new Error(`请先取消本地改动文件的 assume-unchanged 标记再暂存：${hidden}`);
    return true;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function protectReplacements(gitRoot: string, includeUntracked: boolean): Promise<void> {
  // Stash resets to HEAD. Restoring a tracked file can erase an entire replacement
  // directory, and restoring a tracked directory can erase the file that replaced it.
  const removed = await runGitRaw(['--no-optional-locks', 'diff', '--name-only', '--diff-filter=DT', '--no-renames', '-z', 'HEAD', '--'], gitRoot);
  const replacements = new Map<string, string>();
  const root = await realpath(gitRoot);
  for (const file of removed.split('\0').filter(Boolean)) {
    const parts = file.split('/');
    let relative = '';
    for (const part of parts) {
      relative = relative ? `${relative}/${part}` : part;
      if (replacements.has(relative)) break;
      const filePath = path.join(root, relative);
      const entry = await lstatIfPresent(filePath);
      if (!entry) break;
      if (!entry.isDirectory() || relative === file) {
        // When the index still calls this directory a file, ls-files can omit the repository itself.
        if (entry.isDirectory() && await lstatIfPresent(path.join(filePath, '.git'))) {
          throw new Error(`暂存会覆盖内嵌 Git 仓库，请先移开：${relative}`);
        }
        // Git's literal pathspecs are case-sensitive even on a case-insensitive volume.
        const location = await physicalReplacementPath(filePath, entry.isSymbolicLink());
        replacements.set(relative, path.relative(root, location).split(path.sep).join('/'));
        break;
      }
    }
  }
  const list = ['--literal-pathspecs', 'ls-files', '--others', '--exclude-standard', '-z'];
  for (const [tracked, onDisk] of replacements) {
    const ignored = await runGitRaw([...list, '--ignored', '--', onDisk], root);
    if (ignored) throw new Error(`暂存会覆盖 Git 忽略的本地文件，请先移开：${ignored.split('\0')[0]}`);
    const entries = await runGitRaw([...list, '-t', '--stage', '--', onDisk, tracked], root);
    for (const entry of entries.split('\0')) {
      // Stash -u skips embedded repositories. Staging one records only its commit as a gitlink.
      if (entry.startsWith('? ') && (!includeUntracked || entry.endsWith('/'))) {
        throw new Error(`暂存会覆盖未纳入暂存的本地文件，请先移开：${entry.slice(2)}`);
      }
      if (/^[A-Z] 160000 /u.test(entry)) {
        const gitlink = entry.slice(entry.indexOf('\t') + 1);
        if (await lstatIfPresent(path.join(root, gitlink))) throw new Error(`暂存会覆盖内嵌 Git 仓库，请先移开：${gitlink}`);
      }
    }
  }
}

async function lstatIfPresent(file: string) {
  return lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
  });
}

async function physicalReplacementPath(file: string, symlink: boolean): Promise<string> {
  if (!symlink) return realpath(file);
  // Resolve the parent only. The link may be dangling or point outside the checkout.
  const parent = await realpath(path.dirname(file));
  const name = path.basename(file);
  const children = await readdir(parent, { withFileTypes: true });
  if (children.some((entry) => entry.name === name)) return path.join(parent, name);
  const link = await lstat(file, { bigint: true });
  for (const entry of children) {
    if (!entry.isSymbolicLink()) continue;
    const location = path.join(parent, entry.name);
    const candidate = await lstat(location, { bigint: true });
    if (link.dev === candidate.dev && link.ino === candidate.ino) return location;
  }
  throw new Error(`无法核对本地符号链接，暂存已停止：${file}`);
}

export async function listGitStashes(gitRoot: string): Promise<SavedGitChanges[]> {
  const output = await runGit(['stash', 'list', '--format=%H%x00%gd%x00%gs'], gitRoot);
  return output.split('\n').filter(Boolean).map((line) => {
    const [oid, ref, subject] = line.split('\0');
    return { oid, ref, subject };
  });
}

export function savedGitChangesMessage(saved: SavedGitChanges): string {
  return `原始暂存与未暂存改动已保留在 stash ${saved.oid}，可在处理完当前 Git 状态后使用 git stash apply --index ${saved.oid} 恢复。`;
}

export function gitErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
