import { execFile } from 'node:child_process';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { pathWithinRoot } from '../../security/workspace-path-policy.js';
import { isNodeErrorCode } from '../../shared/node-errors.js';
import { findGitRoot, isWorkspaceDirectoryUnavailable } from './workspace-project-roots.js';

const execFileAsync = promisify(execFile);

type GitCheckout = { gitRoot: string; head: string; branch?: string };
export type CheckoutRegistration = { gitDirectory: string; registrationId: string; registeredAtMs: number };
export type WorktreeLocation = GitCheckout & CheckoutRegistration & { path: string; prefix: string; canRemove: boolean };

export async function listGitWorktreeLocations(workspacePath: string): Promise<WorktreeLocation[]> {
  const source = await realpath(workspacePath).catch(unavailableDirectory);
  if (!source || !await findGitRoot(source)) return [];
  const repository = await gitTopLevel(source);
  const prefix = relativeWithin(repository, source);
  const commonDirectory = await gitCommonDirectory(source);
  const records = parseWorktreeList(await git(source, ['worktree', 'list', '--porcelain', '-z']));
  const locations: WorktreeLocation[] = [];
  for (const record of records) {
    const gitRoot = await realpath(record.gitRoot).catch(unavailableDirectory);
    if (!gitRoot || path.relative(repository, gitRoot) === '') continue;
    const registration = await checkoutRegistration(gitRoot);
    if (!registration || !await isRegisteredCheckout(gitRoot, registration.gitDirectory, commonDirectory)) continue;
    const workspace = await resolveWorktreePath(gitRoot, prefix);
    if (workspace) {
      locations.push({ ...record, gitRoot, ...registration, path: workspace, prefix,
        canRemove: path.relative(commonDirectory, registration.gitDirectory) !== '' });
    }
  }
  return locations;
}

function parseWorktreeList(output: string): GitCheckout[] {
  const checkouts: GitCheckout[] = [];
  for (const record of output.split('\0\0')) {
    const fields = record.split('\0');
    const gitRoot = fields.find((field) => field.startsWith('worktree '))?.slice('worktree '.length);
    const head = fields.find((field) => field.startsWith('HEAD '))?.slice('HEAD '.length);
    const branch = fields.find((field) => field.startsWith('branch refs/heads/'))?.slice('branch refs/heads/'.length);
    if (gitRoot && path.isAbsolute(gitRoot) && head && !fields.includes('bare')
      && !fields.some((field) => field === 'prunable' || field.startsWith('prunable '))) {
      checkouts.push({ gitRoot, head, branch });
    }
  }
  return checkouts;
}

async function isRegisteredCheckout(gitRoot: string, gitDirectory: string, commonDirectory: string): Promise<boolean> {
  if (path.relative(commonDirectory, gitDirectory) === '') return true;
  const registration = path.join(commonDirectory, 'worktrees');
  if (path.relative(registration, path.dirname(gitDirectory)) !== '') return false;
  // A stale Git registration must not grant access to a replacement directory.
  const backlink = await readGitPointer(path.join(gitDirectory, 'gitdir'));
  const gitFile = backlink && await realpath(path.resolve(gitDirectory, backlink)).catch(unavailableDirectory);
  return Boolean(gitFile && path.relative(gitFile, path.join(gitRoot, '.git')) === '');
}

export async function checkoutRegistration(gitRoot: string): Promise<CheckoutRegistration | undefined> {
  const entry = path.join(gitRoot, '.git');
  const info = await stat(entry, { bigint: true }).catch(unavailableDirectory);
  if (!info) return undefined;
  let directory = entry;
  if (info.isFile()) {
    const pointer = await readGitPointer(entry);
    if (!pointer?.startsWith('gitdir: ')) return undefined;
    directory = path.resolve(gitRoot, pointer.slice('gitdir: '.length));
  }
  const gitDirectory = await realpath(directory).catch(unavailableDirectory);
  if (!gitDirectory) return undefined;
  const identity = info.isDirectory() ? info : await stat(gitDirectory, { bigint: true }).catch(unavailableDirectory);
  if (!identity?.isDirectory()) return undefined;
  // Git reuses admin directory names. The file ID and creation time survive branch changes and volume remounts.
  return { gitDirectory, registrationId: `${identity.ino}:${identity.birthtimeNs}`, registeredAtMs: Number(identity.birthtimeMs) };
}

export function matchesCheckout(actual: CheckoutRegistration | undefined, gitDirectory?: string, registrationId?: string): boolean {
  return Boolean(actual && (!gitDirectory || path.relative(gitDirectory, actual.gitDirectory) === '')
    && (!registrationId || registrationId === actual.registrationId));
}

export async function requireCheckoutRegistration(gitRoot: string): Promise<CheckoutRegistration> {
  const registration = await checkoutRegistration(gitRoot);
  if (!registration) throw new Error('The worktree is no longer registered.');
  return registration;
}

async function readGitPointer(file: string): Promise<string | undefined> {
  try {
    // Git's pointer files contain a single path, including when stored relative.
    const info = await stat(file);
    if (!info.isFile() || info.size > 64 * 1024) return undefined;
    return trimGitLine(await readFile(file, 'utf8'));
  } catch (error) {
    if (isNodeErrorCode(error, 'EISDIR')) return undefined;
    return unavailableDirectory(error);
  }
}

export async function resolveWorktreePath(gitRoot: string, prefix: string): Promise<string | undefined> {
  const candidate = path.resolve(gitRoot, prefix);
  relativeWithin(gitRoot, candidate);
  const resolved = await realpath(candidate).catch(unavailableDirectory);
  if (!resolved || !pathWithinRoot(resolved, gitRoot)) return undefined;
  return (await stat(resolved).catch(unavailableDirectory))?.isDirectory() ? resolved : undefined;
}

function unavailableDirectory(error: unknown): undefined {
  if (!isWorkspaceDirectoryUnavailable(error)) throw error;
}

export function relativeWithin(root: string, target: string): string {
  if (!pathWithinRoot(target, root)) throw new Error('Worktree path must stay inside the repository.');
  return path.relative(root, target);
}

export async function gitTopLevel(cwd: string): Promise<string> {
  return realpath(trimGitLine(await git(cwd, ['rev-parse', '--show-toplevel'])));
}

export async function gitCommonDirectory(cwd: string): Promise<string> {
  return realpath(trimGitLine(await git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'])));
}

export async function fetchWorktreeRemotes(cwd: string, signal?: AbortSignal): Promise<void> {
  await execFileAsync('git', ['fetch', '--all'], {
    cwd, timeout: 60_000, signal, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
}

function trimGitLine(value: string): string {
  return value.replace(/\r?\n$/u, '');
}

export async function git(cwd: string, args: string[]): Promise<string> {
  return (await gitBytes(cwd, args)).toString('utf8');
}

export async function gitBytes(cwd: string, args: string[]): Promise<Buffer> {
  const { stdout } = await execFileAsync('git', args, {
    cwd, encoding: 'buffer', windowsHide: true, timeout: 60_000, maxBuffer: 128 * 1024 * 1024,
  });
  return stdout;
}
