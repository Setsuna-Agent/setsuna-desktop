// @vitest-environment happy-dom
import { ConfirmationProvider } from '@setsuna-desktop/renderer-ui';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { DesktopReviewBridge, DesktopReviewCheckoutResult, DesktopReviewState } from '../../src/contracts/index.js';
import { ConversationGitControls } from '../../src/renderer/ConversationGitControls.js';
import { ReviewRendererTestHost } from './review-renderer-test-host.js';

afterEach(cleanup);

const state: DesktopReviewState = {
  workspaceRoot: '/repo', gitRoot: '/repo', isGitRepository: true, currentBranch: 'main',
  currentRemoteRef: null, baseRef: null, baseRefs: [], currentRemoteSummary: null,
  branchSummary: null, stagedSummary: null, unstagedSummary: null,
  branches: ['main', 'feature/search', 'fix/login'].map((name) => ({
    name, current: name === 'main', remote: false, uncommittedFiles: 0,
  })),
};
const checkedOut = (currentBranch = state.currentBranch): DesktopReviewCheckoutResult => ({
  status: 'checked-out', state: { ...state, currentBranch },
});
const checkoutSource = { branch: 'main', head: 'a'.repeat(40) };

function surface(checkoutBranch: DesktopReviewBridge['checkoutBranch'], onRefresh: () => void, options: {
  root?: string;
  isWorktree?: boolean;
  reviewState?: DesktopReviewState;
} = {}) {
  const { root = '/repo', isWorktree = false, reviewState = state } = options;
  return <ConfirmationProvider><ReviewRendererTestHost bridge={{ checkoutBranch } as DesktopReviewBridge}>
    <ConversationGitControls variant="compact"
      activeProject={{ id: root, name: 'Project', path: root, createdAt: '', updatedAt: '' }}
      reviewState={{ ...reviewState, workspaceRoot: root, gitRoot: root, isWorktree }} reviewError={null}
      reviewLoading={false} onReviewRefresh={onRefresh}
    />
  </ReviewRendererTestHost></ConfirmationProvider>;
}

it('closes the branch picker when entering a worktree and cannot issue a checkout there', async () => {
  const checkout = vi.fn();
  const refresh = vi.fn();
  const view = render(surface(checkout, refresh));
  fireEvent.click(screen.getByRole('button', { name: '分支: main' }));
  await screen.findByRole('textbox', { name: '搜索分支' });
  view.rerender(surface(checkout, refresh, { root: '/worktree', isWorktree: true }));
  fireEvent.click(screen.getByRole('button', { name: '分支: main' }));
  expect(screen.queryByRole('textbox', { name: '搜索分支' })).toBeNull();
  expect(checkout).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
});

it('searches branches and checks out the chosen branch, preserving Git errors for a retry', async () => {
  const checkout = vi.fn().mockRejectedValueOnce(new Error('Git could not lock HEAD'))
    .mockResolvedValueOnce(checkedOut('feature/search'));
  const refresh = vi.fn();
  render(surface(checkout, refresh));
  fireEvent.click(screen.getByRole('button', { name: '分支: main' }));
  fireEvent.change(await screen.findByRole('textbox', { name: '搜索分支' }), { target: { value: 'SEARCH' } });
  expect(screen.queryByRole('button', { name: 'fix/login' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'feature/search' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Git could not lock HEAD');
  expect(checkout).toHaveBeenCalledExactlyOnceWith('/repo', 'feature/search');
  expect(refresh).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'feature/search' }));
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(screen.queryByRole('textbox', { name: '搜索分支' })).toBeNull();
});

it('leaves local changes alone on cancel and sends the confirmed checkout source when stashing', async () => {
  const user = userEvent.setup();
  const checkout = vi.fn<DesktopReviewBridge['checkoutBranch']>()
    .mockResolvedValueOnce({ status: 'stash-required', source: checkoutSource })
    .mockResolvedValueOnce({ status: 'stash-required', source: checkoutSource })
    .mockResolvedValueOnce(checkedOut('feature/search'));
  const refresh = vi.fn();
  render(surface(checkout, refresh));
  const selectBranch = async () => {
    await user.click(screen.getByRole('button', { name: '分支: main' }));
    await user.click(await screen.findByRole('button', { name: 'feature/search' }));
    return screen.findByRole('dialog', { name: '本地有未提交的改动' });
  };
  const prompt = await selectBranch();
  expect(checkout).toHaveBeenCalledExactlyOnceWith('/repo', 'feature/search');
  await user.click(within(prompt).getByRole('button', { name: '取消' }));
  expect(checkout).toHaveBeenCalledOnce();
  expect(refresh).not.toHaveBeenCalled();

  await user.click(within(await selectBranch()).getByRole('button', { name: '暂存并切换' }));
  expect(checkout).toHaveBeenNthCalledWith(3, '/repo', 'feature/search', { stashFrom: checkoutSource });
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
});

it('cancels a pending stash confirmation when the workspace changes', async () => {
  const user = userEvent.setup();
  const checkout = vi.fn<DesktopReviewBridge['checkoutBranch']>()
    .mockResolvedValueOnce({ status: 'stash-required', source: checkoutSource });
  const refresh = vi.fn();
  const view = render(surface(checkout, refresh));
  await user.click(screen.getByRole('button', { name: '分支: main' }));
  await user.click(await screen.findByRole('button', { name: 'fix/login' }));
  await screen.findByRole('dialog', { name: '本地有未提交的改动' });
  view.rerender(surface(checkout, refresh, { root: '/other' }));
  expect(screen.queryByRole('dialog', { name: '本地有未提交的改动' })).toBeNull();
  expect(checkout).toHaveBeenCalledExactlyOnceWith('/repo', 'fix/login');
  expect(refresh).not.toHaveBeenCalled();
});

it('only dispatches checkout after a worktree releases the branch', async () => {
  const user = userEvent.setup();
  const checkout = vi.fn().mockResolvedValue(checkedOut());
  const refresh = vi.fn();
  const branch = { name: 'main', current: false, remote: false, uncommittedFiles: 0 };
  const detachedState = { ...state, currentBranch: null, detachedHead: '025e632', branches: [branch] };
  const occupiedState = { ...detachedState, branches: [{ ...branch, otherWorktreePath: '/other-worktree' }] };
  const view = render(surface(checkout, refresh, { reviewState: occupiedState }));

  await user.click(screen.getByRole('button', { name: /^分支:/u }));
  const occupiedBranch = await screen.findByRole('button', { name: 'main' });
  await user.click(occupiedBranch);
  await user.keyboard('{Enter}');
  expect(checkout).not.toHaveBeenCalled();

  view.rerender(surface(checkout, refresh, { reviewState: detachedState }));
  await user.click(screen.getByRole('button', { name: 'main' }));
  expect(checkout).toHaveBeenCalledExactlyOnceWith('/repo', 'main');
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
});

it('does not refresh the previous repository when checkout finishes after a project switch', async () => {
  let finish!: (value: DesktopReviewCheckoutResult) => void;
  const checkout = vi.fn(() => new Promise<DesktopReviewCheckoutResult>((resolve) => { finish = resolve; }));
  const refreshOld = vi.fn();
  const refreshNew = vi.fn();
  const view = render(surface(checkout, refreshOld));
  fireEvent.click(screen.getByRole('button', { name: '分支: main' }));
  fireEvent.click(await screen.findByRole('button', { name: 'fix/login' }));
  view.rerender(surface(checkout, refreshNew, { root: '/other' }));
  await act(async () => finish(checkedOut()));
  expect(refreshOld).not.toHaveBeenCalled();
  expect(refreshNew).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '分支: main' }));
  fireEvent.click(await screen.findByRole('button', { name: 'feature/search' }));
  expect(checkout).toHaveBeenLastCalledWith('/other', 'feature/search');
  await act(async () => finish(checkedOut()));
  expect(refreshNew).toHaveBeenCalledOnce();
});

it('keeps failed branch drafts for retry and blocks duplicate creation while auto-staging', async () => {
  const user = userEvent.setup();
  let finish!: (value: DesktopReviewState) => void;
  const createBranch = vi.fn().mockRejectedValueOnce(new Error('Git could not lock the new branch'))
    .mockImplementationOnce(() => new Promise<DesktopReviewState>((resolve) => { finish = resolve; }));
  const refresh = vi.fn();
  render(<ReviewRendererTestHost bridge={{ createBranch } as unknown as DesktopReviewBridge}>
    <ConversationGitControls variant="compact"
      activeProject={{ id: 'repo', name: 'Project', path: '/repo', createdAt: '', updatedAt: '' }}
      reviewState={{ ...state, unstagedSummary: { additions: 1, deletions: 0, files: [
        { path: 'tracked.txt', action: 'Modified', additions: 1, deletions: 0, truncated: false, lines: [] },
      ] } }}
      reviewLoading={false} reviewError={null} onReviewRefresh={refresh}
    />
  </ReviewRendererTestHost>);
  await user.click(screen.getByRole('button', { name: '分支: main' }));
  await user.click(await screen.findByRole('button', { name: '创建并检出新分支' }));
  const input = await screen.findByRole('textbox', { name: '分支名称' }) as HTMLInputElement;
  await waitFor(() => expect(document.activeElement).toBe(input));
  await user.keyboard(' feature/new {Enter}');
  expect((await screen.findByRole('alert')).textContent).toContain('Git could not lock the new branch');
  expect(createBranch).toHaveBeenCalledExactlyOnceWith('/repo', 'feature/new', { stageUnstaged: true });
  expect(input.value).toBe(' feature/new ');
  expect(refresh).not.toHaveBeenCalled();

  await user.click(screen.getByRole('button', { name: '创建并检出', exact: true }));
  expect(createBranch).toHaveBeenCalledTimes(2);
  fireEvent.submit(input.form!);
  expect(createBranch).toHaveBeenCalledTimes(2);
  await act(async () => finish({ ...state, currentBranch: 'feature/new' }));
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(screen.queryByRole('dialog', { name: '创建并检出新分支' })).toBeNull();
});
