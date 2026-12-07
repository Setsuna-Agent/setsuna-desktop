import type { GitHubCliInstallationHost } from '../../contracts/host.js';
import { git } from '../git.js';
import { repoPath, type GitHubTransport } from '../github-api.js';
import { githubRepository } from '../repositories.js';

const avatarById = (id: string | number) => `https://avatars.githubusercontent.com/u/${id}?s=64`;

function githubRemote(remotes: string) {
  let first: { name: string; repository: string } | undefined;
  for (const line of remotes.split('\n')) {
    const match = /^(\S+)\s+(.+) \(fetch\)$/u.exec(line.trim());
    const repository = match && githubRepository(match[2]);
    if (!match || !repository) continue;
    const remote = { name: match[1], repository };
    if (remote.name === 'origin') return remote;
    first ??= remote;
  }
  return first;
}

export function createRepositoryUserAvatarReader(github: Pick<GitHubTransport, 'request'>, fetch: GitHubCliInstallationHost['fetch']) {
  let lastCommit: { path: string; avatar: string } | undefined;
  return async (cwd: string, signal: AbortSignal): Promise<string | null> => {
    const lookup = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
    const identity = await repositoryIdentity(cwd, lookup);
    if (!identity || 'avatar' in identity) return identity?.avatar ?? null;
    const { repository, oid } = identity;
    // The list endpoint returns the author without downloading the commit's file patches.
    const path = `${repoPath(repository)}/commits?sha=${oid}&per_page=1`;
    if (lastCommit?.path === path) return lastCommit.avatar;
    const request = { signal: lookup, headers: { Accept: 'application/vnd.github+json' } };
    let response = await fetch(`https://api.github.com${path}`, { ...request, redirect: 'error', credentials: 'omit' });
    if ([401, 403, 404, 429].includes(response.status)) {
      // GitHub hides private repositories from anonymous callers. gh owns the signed-in credentials.
      await response.body?.cancel();
      response = await github.request(path, request);
    }
    if (!response.ok) return null;
    const [commit] = await response.json() as { sha: string; author: { id: number } | null }[];
    const id = commit?.author?.id;
    if (commit?.sha !== oid || typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return null;
    lastCommit = { path, avatar: avatarById(id) };
    return lastCommit.avatar;
  };
}

async function repositoryIdentity(cwd: string, signal: AbortSignal) {
  const [ident, remotes] = await Promise.all([
    git(cwd, ['var', 'GIT_AUTHOR_IDENT'], signal),
    git(cwd, ['remote', '-v'], signal, { LC_ALL: 'C' }),
  ]);
  const email = /<([^<>\r\n]+)> \d+ [+-]\d{4}$/u.exec(ident.trim())?.[1];
  if (!email) return null;
  const noreply = /^(?:(\d+)\+)?([a-z\d][a-z\d_-]*)@users\.noreply\.github\.com$/iu.exec(email);
  if (noreply) return { avatar: noreply[1] ? avatarById(noreply[1]) : `https://github.com/${noreply[2]}.png?size=64` };

  const remote = githubRemote(remotes);
  if (!remote) return null;
  // Only send a commit id to GitHub. Match the entire author email locally and prefer published history.
  const log = ['log', '-1', '--format=%H', '--no-show-signature', '--no-color', '--fixed-strings', '--regexp-ignore-case', `--author=<${email}>`];
  const published = (await git(cwd, [...log, `--remotes=${remote.name}`, '--'], signal)).trim();
  const oid = published || (await git(cwd, [...log, '--all', '--'], signal)).trim();
  return /^(?:[a-f\d]{40}|[a-f\d]{64})$/u.test(oid) ? { repository: remote.repository, oid } : null;
}
