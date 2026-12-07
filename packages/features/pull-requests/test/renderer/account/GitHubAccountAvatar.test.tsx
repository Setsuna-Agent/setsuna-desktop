// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GitHubAccountAvatar } from '../../../src/renderer/account/GitHubAccountAvatar.js';
import { PullRequestConnectionState } from '../../../src/renderer/account/connection-state.js';
import type { PullRequestsClient } from '../../../src/renderer/client.js';

afterEach(cleanup);

it('keeps the selected root’s identity across late responses and uses the connected account if its image fails', async () => {
  let finishFirst!: (url: string) => void;
  const firstRequest = new Promise<string>((resolve) => { finishFirst = resolve; });
  const repositoryAvatar = 'https://avatars.githubusercontent.com/u/22?s=64';
  const accountAvatar = 'https://avatars.githubusercontent.com/u/33';
  const readAvatar = vi.fn<PullRequestsClient['repositoryUserAvatar']>()
    .mockReturnValueOnce(firstRequest).mockResolvedValueOnce(repositoryAvatar);
  const connection = vi.fn<PullRequestsClient['connection']>().mockResolvedValue({
    state: 'connected', login: 'personal', avatarUrl: accountAvatar, error: null, loginCommand: '',
  });
  const state = new PullRequestConnectionState({ connection });
  const avatar = (rootId: string) => <GitHubAccountAvatar workspace={{ projectId: 'project', rootId }}
    state={state} readRepositoryAvatar={readAvatar} renderDefault={() => null} />;
  const view = render(avatar('first'));
  const first = readAvatar.mock.calls[0];
  expect(first[0].rootId).toBe('first');

  view.rerender(avatar('second'));
  expect(first[1]?.aborted).toBe(true);
  const displayed = () => view.container.querySelector('img')?.getAttribute('src');
  await waitFor(() => expect(displayed()).toBe(repositoryAvatar));
  await act(async () => { finishFirst('https://avatars.githubusercontent.com/u/11'); await firstRequest; });
  expect(displayed()).toBe(repositoryAvatar);
  expect(connection).not.toHaveBeenCalled();

  fireEvent.error(view.container.querySelector('img')!);
  await waitFor(() => expect(displayed()).toBe(accountAvatar));
});
