import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRepositoryUserAvatarReader } from '../../../../src/runtime/account/repository-avatar.js';
import { git } from '../../../../src/runtime/git.js';

let cwd: string;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'setsuna-repository-avatar-'));
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(cwd, 'no-global-config'));
  vi.stubEnv('GIT_AUTHOR_EMAIL', undefined);
  vi.stubEnv('GIT_AUTHOR_NAME', undefined);
  await git(cwd, ['init', '-b', 'main']);
  await git(cwd, ['config', 'user.name', 'Review User']);
  await git(cwd, ['config', 'user.email', 'me+work@example.test']);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(cwd, { recursive: true, force: true });
});

it('links the configured user through their published commit, including in a private repository', async () => {
  await git(cwd, ['remote', 'add', 'origin', 'git@github.com:team/private.git']);
  await git(cwd, ['commit', '--allow-empty', '-m', 'my published change']);
  const published = (await git(cwd, ['rev-parse', 'HEAD'])).trim();
  await git(cwd, ['commit', '--allow-empty', '--author=Teammate <not-me+work@example.test>', '-m', 'another author']);
  await git(cwd, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  await git(cwd, ['commit', '--allow-empty', '-m', 'my unpublished change']);

  const endpoint = `/repos/team/private/commits?sha=${published}&per_page=1`;
  const anonymous = vi.fn(async (url: string) => {
    expect(url).toBe(`https://api.github.com${endpoint}`);
    return new Response(null, { status: 404 });
  });
  const github = { request: vi.fn(async (path: string) => {
    expect(path).toBe(endpoint);
    return Response.json([{ sha: published, author: { id: 42 }, committer: { id: 99 } }]);
  }) };
  const signal = new AbortController().signal;
  const readAvatar = createRepositoryUserAvatarReader(github, anonymous);
  expect(await readAvatar(cwd, signal)).toBe('https://avatars.githubusercontent.com/u/42?s=64');
  expect(await readAvatar(cwd, signal)).toBe('https://avatars.githubusercontent.com/u/42?s=64');

  await git(cwd, ['config', 'user.email', 'new-user@example.test']);
  expect(await readAvatar(cwd, signal)).toBeNull();
  expect(anonymous).toHaveBeenCalledOnce();
  expect(github.request).toHaveBeenCalledOnce();
});

it('resolves a new repository directly from its GitHub noreply identity before any commit or account lookup', async () => {
  const request = vi.fn();
  const readAvatar = createRepositoryUserAvatarReader({ request }, request);
  await git(cwd, ['config', 'user.email', '8472+work-user@users.noreply.github.com']);
  expect(await readAvatar(cwd, new AbortController().signal))
    .toBe('https://avatars.githubusercontent.com/u/8472?s=64');
  expect(request).not.toHaveBeenCalled();
});
