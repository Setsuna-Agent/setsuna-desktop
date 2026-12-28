// @vitest-environment happy-dom
import type { DesktopRuntimeClient, RuntimeReviewFinding, RuntimeStoredMessageAttachment, RuntimeThread } from '@setsuna-desktop/contracts';
import type { DesktopDiffSummary, DesktopReviewState } from '@setsuna-desktop/feature-review/contracts';
import { DesktopReviewPanel } from '@setsuna-desktop/feature-review/renderer/panel';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppTextContextMenu } from '../../../../src/app/layout/AppTextContextMenu.js';
import { ReviewCommentChatContext } from '../../../../src/composition/review/ReviewCommentChatContext.js';
import { ReviewCommentPatch } from '../../../../src/composition/review/ReviewCommentPatch.js';
import { ReviewFeatureHostBoundary } from '../../../../src/composition/review-feature-adapter.js';
import { useChatSubmissionQueue } from '../../../../src/features/chat/hooks/useChatSubmissionQueue.js';
import { useChatTurnActions } from '../../../../src/features/chat/hooks/useChatTurnActions.js';
import { RendererPluginTestHost } from '../../support/RendererPluginTestHost.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.removeItem(`setsuna-desktop:review-diff-layout:${project.id}`);
});

const patch = [
  'diff --git a/old.ts b/new.ts', '--- a/old.ts', '+++ b/new.ts', '@@ -1,4 +1,5 @@',
  '-intro', '+first', '+second', ' shared', '-old', '+new', ' tail', '',
].join('\n');
const paths = { workspaceRoot: '/project with spaces', before: '/project with spaces/#review/old.ts', after: '/project with spaces/#review/new.ts' };
const stored: RuntimeStoredMessageAttachment = { source: 'runtime', id: 'note', assetId: 'note', name: 'trace.txt', type: 'text/plain', size: 4 };
const project = { id: 'review-comments', name: 'Project', path: paths.workspaceRoot, createdAt: '', updatedAt: '' };
const summary: DesktopDiffSummary = { additions: 3, deletions: 2, files: [{
  path: '#review/new.ts', previousPath: '#review/old.ts', action: 'Renamed', truncated: false, additions: 3, deletions: 2, patch,
  lines: [{ type: 'added', lineNumber: 1, newLine: 1, content: 'first' }, { type: 'added', lineNumber: 4, newLine: 4, content: 'new' }],
}] };
const reviewState: DesktopReviewState = {
  isGitRepository: true, workspaceRoot: project.path, gitRoot: project.path, currentBranch: 'main', currentRemoteRef: null,
  baseRef: null, baseRefs: [], branches: [], currentRemoteSummary: null, branchSummary: null, stagedSummary: null, unstagedSummary: summary,
};

it.each([
  { layout: 'split', type: 'deletion', line: 3, location: 'L3', path: paths.before, busy: false },
  { layout: 'unified', type: 'addition', line: 4, location: 'R4', path: paths.after, busy: true },
] as const)('preserves a comment on $location across a diff refresh and submits its original location and upload (busy=$busy)', async ({ layout, type, line, location, path, busy }) => {
  const sendTurn = vi.fn(async () => ({ turnId: 'new-turn' }));
  const queueTurnInput = vi.fn(async () => ({ accepted: true }));
  const client = {
    sendTurn, queueTurnInput, linkAttachment: vi.fn(async () => null),
    uploadAttachment: vi.fn(async () => stored), deleteAttachment: vi.fn(async () => ({ deleted: true })),
  };
  const beforeSend = vi.fn<() => Promise<boolean>>().mockResolvedValueOnce(false).mockResolvedValue(true);
  const setDraft = vi.fn();
  const executeTextEdit = vi.fn(async () => true);
  vi.stubGlobal('setsunaDesktop', { desktop: { platform: 'darwin' }, runtime: { request: vi.fn() }, windowControls: { executeTextEdit } });
  window.localStorage.setItem(`setsuna-desktop:review-diff-layout:${project.id}`, layout);
  function Chat({ state, findings }: { state: DesktopReviewState; findings?: RuntimeReviewFinding[] }) {
    const draft = 'unfinished conversation draft';
    const actions = useChatTurnActions({
      activeProjectId: null, activeTurnId: busy ? 'running' : null, beforeSend, client: client as unknown as DesktopRuntimeClient,
      composerKey: 'thread', currentThread: { id: 'thread' } as RuntimeThread, draft, claimComposerForThread: vi.fn(),
      reloadThreads: vi.fn(), setActiveTurnId: vi.fn(), setCurrentThread: vi.fn(), setDraft, setError: vi.fn(), terminalTurnIdsRef: { current: new Set() },
    });
    const sendInput = useChatSubmissionQueue({ identity: 'thread', draft, sendInput: actions.sendInput });
    return <ReviewCommentChatContext.Provider value={{ identity: 'thread', threadId: 'thread', sendInput, editor: {
      client, plugins: [], skills: [{ id: 'trace', name: 'Trace', kind: 'builtin', enabled: true }], onSearchProjectEntries: vi.fn(),
    } }}>
      <ReviewFeatureHostBoundary><DesktopReviewPanel activeProject={project} error={null} latestSummary={null} findings={findings}
        loading={false} reviewState={state} onExternalOpenFile={vi.fn()} onOpenProjectFile={vi.fn()}
        onRefresh={vi.fn()} onSelectBaseRef={vi.fn()} /></ReviewFeatureHostBoundary>
      <AppTextContextMenu />
    </ReviewCommentChatContext.Provider>;
  }
  const view = render(<RendererPluginTestHost><Chat state={reviewState} /></RendererPluginTestHost>);
  const add = await hoverChangedLine(view.container, type, line);
  fireEvent.pointerOver(add, { pointerType: 'mouse' });
  expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.click(add);
  const input = await screen.findByRole('textbox', { name: `第 ${location} 行的本地评论` });
  if (!busy) {
    fireEvent.contextMenu(input);
    fireEvent.click(await screen.findByRole('menuitem', { name: '粘贴' }));
    await waitFor(() => expect(executeTextEdit).toHaveBeenCalledExactlyOnceWith('paste'));
  }
  fireEvent.paste(input, { clipboardData: { files: [], getData: (format: string) => format === 'text/plain' ? '请看 $Trace' : '' } });
  fireEvent.mouseDown(await screen.findByRole('option', { name: /Trace/ }));
  fireEvent.paste(input, { clipboardData: { files: [new File(['text'], stored.name, { type: stored.type })], getData: () => '' } });
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: '评论' });
  await waitFor(() => { expect(client.uploadAttachment).toHaveBeenCalledOnce(); expect(submit.disabled).toBe(false); });

  const updatedPatch = patch.replace('@@ -1,4 +1,5 @@', '@@ -1,5 +1,6 @@\n inserted by another edit');
  const refreshedState = busy
    ? { ...reviewState, stagedSummary: summary, unstagedSummary: { files: [], additions: 0, deletions: 0 } }
    : { ...reviewState, unstagedSummary: { ...summary, files: summary.files.map((file) => ({ ...file, patch: updatedPatch })) } };
  const finding: RuntimeReviewFinding = { priority: 'P2', path: '#review/new.ts', startLine: 1, title: 'Concurrent review', body: 'Check the first line.' };
  view.rerender(<RendererPluginTestHost><Chat state={refreshedState} findings={[finding]} /></RendererPluginTestHost>);
  expect(screen.getByRole('textbox').textContent).toContain('请看');
  fireEvent.click(submit);
  await waitFor(() => { expect(beforeSend).toHaveBeenCalledOnce(); expect(submit.disabled).toBe(false); });
  fireEvent.click(submit);
  await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  const expected = `@"${path}"#${location} 请看 Trace`;
  expect(busy ? queueTurnInput : sendTurn).toHaveBeenCalledExactlyOnceWith('thread', expect.objectContaining({
    input: expected, attachments: [stored],
    skillIds: ['trace'], skillReferences: [{ skillId: 'trace', start: expected.indexOf('Trace'), end: expected.length }],
  }));
  expect(busy ? sendTurn : queueTurnInput).not.toHaveBeenCalled();
  expect(setDraft).not.toHaveBeenCalled();
  expect(client.deleteAttachment).not.toHaveBeenCalled();
  // Closing the editor releases the retained snapshot in effect cleanup, so the refreshed diff commits separately.
  await waitFor(() => {
    const diff = view.container.querySelector('diffs-container');
    if (busy) expect(diff).toBeNull();
    else expect(diff?.shadowRoot?.textContent).toContain('inserted by another edit');
  });
});

it('cancels a focused comment and releases its upload only after Escape dismisses the command menu', async () => {
  const sendInput = vi.fn(async () => true);
  const client = { linkAttachment: vi.fn(), uploadAttachment: vi.fn(async () => stored), deleteAttachment: vi.fn(async () => ({ deleted: true })) };
  const view = render(<RendererPluginTestHost>
    <ReviewCommentChatContext.Provider value={{ identity: 'thread', threadId: 'thread', sendInput,
      editor: { client, plugins: [], skills: [], onSearchProjectEntries: vi.fn() } }}>
      <ReviewCommentPatch patch={patch} layout="unified" commentPaths={paths} />
    </ReviewCommentChatContext.Provider>
  </RendererPluginTestHost>);
  fireEvent.click(await hoverChangedLine(view.container, 'addition', 4));
  const input = await screen.findByRole('textbox');
  fireEvent.paste(input, { clipboardData: { files: [new File(['text'], stored.name, { type: stored.type })], getData: () => '' } });
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: '评论' }).disabled).toBe(false));

  act(() => input.blur());
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  act(() => input.focus());
  fireEvent.compositionStart(input);
  fireEvent.keyDown(input, { key: 'Escape' });
  fireEvent.compositionEnd(input);
  for (const text of ['请看 /', ' $', ' @']) {
    fireEvent.paste(input, { clipboardData: { files: [], getData: (type: string) => type === 'text/plain' ? text : '' } });
    await screen.findByRole('listbox');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
  }
  fireEvent.keyDown(input, { key: 'Escape', repeat: true });
  expect(screen.getByRole('textbox').textContent).toBe('请看 / $ @');
  expect(client.deleteAttachment).not.toHaveBeenCalled();

  fireEvent.keyDown(input, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  expect(client.deleteAttachment).toHaveBeenCalledExactlyOnceWith(stored.assetId);
  expect(sendInput).not.toHaveBeenCalled();
});

async function hoverChangedLine(container: HTMLElement, type: 'addition' | 'deletion', line: number) {
  const root = container.querySelector('diffs-container')!.shadowRoot!;
  const number = await waitFor(() => {
    const target = root.querySelector(`[data-column-number="${line}"][data-line-type="change-${type}"]`);
    expect(target).toBeTruthy();
    return target!;
  });
  fireEvent.pointerMove(number, { pointerType: 'mouse', composed: true });
  return screen.getByRole('button', { name: '添加行评论' });
}
