// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { pullRequestCards } from '../../../src/contracts/index.js';
import { PullRequestCard } from '../../../src/renderer/threads/PullRequestCard.js';
import { ThreadPullRequestNavigationProvider } from '../../../src/renderer/threads/ThreadPullRequests.js';
import { rendererHost } from '../../support/renderer-host.js';

afterEach(cleanup);

it('opens the selected result in its own thread and ignores text selection and detached views', () => {
  const open = vi.fn();
  const payload = pullRequestCards.parse({ repository: 'org/repo', rows: [
    { number: 5, title: 'Fix', state: 'OPEN', checks: 'passed', ref: 'pr_a' },
    { number: 8, title: 'Review', state: 'OPEN', checks: 'unknown', ref: 'pr_b' },
  ] });
  const card = (threadId: string | null) => <ThreadPullRequestNavigationProvider onOpen={open}>
    <PullRequestCard threadId={threadId} translate={rendererHost.translate} payload={payload} />
  </ThreadPullRequestNavigationProvider>;
  const view = render(card('A'));
  const title = screen.getByText('Fix');
  const selection = document.getSelection()!;
  selection.selectAllChildren(title);
  fireEvent.click(title, { detail: 1 });
  selection.removeAllRanges();
  fireEvent.click(screen.getByText('Review'));
  view.rerender(card('B'));
  fireEvent.click(screen.getByText('Fix'));
  view.rerender(card(null));
  fireEvent.click(screen.getByText('Review'));
  expect(open.mock.calls).toEqual([
    ['A', { repository: 'org/repo', number: 8 }],
    ['B', { repository: 'org/repo', number: 5 }],
  ]);
});
