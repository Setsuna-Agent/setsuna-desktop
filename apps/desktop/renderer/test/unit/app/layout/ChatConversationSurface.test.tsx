// @vitest-environment happy-dom
import type { DesktopRuntimeClient, RuntimeThread } from '@setsuna-desktop/contracts';
import type { RendererOwnedSlotRenderer } from '@setsuna-desktop/feature-core/renderer';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chatScreenshotShortcutHandlers } from '../../../../src/app/controller/chatScreenshotShortcuts.js';
import { ChatConversationSurface, type ChatConversationSurfaceModel } from '../../../../src/app/layout/ChatConversationSurface.js';
import { ChatStarterWorkspace } from '../../../../src/features/chat/conversation/ChatStarterWorkspace.js';
import { RendererPluginTestHost } from '../../support/RendererPluginTestHost.js';

beforeEach(() => {
  vi.stubGlobal('Highlight', Set);
  vi.stubGlobal('CSS', { highlights: new Map() });
});
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

it('keeps a dragged bubble closed and lets the next click resume and submit a new conversation draft', async () => {
  const user = userEvent.setup();
  const send = vi.fn<ChatConversationSurfaceModel['onSend']>().mockResolvedValue(false);
  const request = 'Keep the filters visible';
  render(<Harness floating send={send} currentThread={null} />);
  await user.click(screen.getByRole('button', { name: '展开当前对话' }));
  await user.paste(request);
  await user.click(screen.getByRole('button', { name: '收起对话小窗' }));

  const bubble = screen.getByRole('button', { name: '展开当前对话' });
  await user.pointer([
    { target: bubble, coords: { x: 220, y: 320 }, keys: '[MouseLeft>]' },
    { target: bubble, coords: { x: 220, y: 160 } },
    { target: bubble, keys: '[/MouseLeft]' },
  ]);
  expect(screen.queryByRole('textbox')).toBeNull();
  await user.click(bubble);
  expect(screen.getByRole('textbox').textContent).toBe(request);
  await user.keyboard('{Enter}');
  expect(send).toHaveBeenCalledExactlyOnceWith(request, expect.objectContaining({ clientId: expect.any(String) }));
  expect(screen.getByRole('textbox').textContent).toBe(request);
});

it('keeps a pending project change locked across minimizing and withdraws the controls during the first send', async () => {
  const user = userEvent.setup();
  let finishSelection!: () => void;
  const select = vi.fn(() => new Promise<void>(resolve => { finishSelection = resolve; }));
  const project = { id: 'docs', name: 'Docs', path: '/work/docs', createdAt: '', updatedAt: '' };
  const controls = <ChatStarterWorkspace projects={[project]} onSelectProject={select} onCreateProject={noop} />;
  let finish!: (sent: boolean) => void;
  const send = vi.fn<ChatConversationSurfaceModel['onSend']>(() => new Promise(resolve => { finish = resolve; }));
  render(<Harness floating send={send} currentThread={null} starterControls={controls} />);
  await user.click(screen.getByRole('button', { name: '展开当前对话' }));
  await user.click(screen.getByRole('button', { name: '项目与工作位置' }));
  await user.click(await screen.findByRole('button', { name: '切换项目' }));
  await user.click(await screen.findByRole('button', { name: 'Docs' }));
  expect(select).toHaveBeenCalledExactlyOnceWith('docs');
  await user.click(screen.getByRole('button', { name: '收起对话小窗' }));
  await user.click(screen.getByRole('button', { name: '展开当前对话' }));
  await user.click(screen.getByRole('button', { name: '项目与工作位置' }));
  const switchProject = screen.getByRole<HTMLButtonElement>('button', { name: '切换项目' });
  expect(switchProject.disabled).toBe(true);
  await act(async () => { finishSelection(); });
  expect(switchProject.disabled).toBe(false);

  const editor = screen.getByRole('textbox', { name: '发送消息' });
  await user.click(editor);
  await user.paste('Update the docs');
  await user.keyboard('{Enter}');
  expect(send).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: '项目与工作位置' })).toBeNull();
  await act(async () => { finish(false); });
  expect(screen.getByRole('textbox').textContent).toBe('Update the docs');
  expect(screen.getByRole('button', { name: '项目与工作位置' })).toBeTruthy();
});

it('retains an in-flight request across minimizing and restoring, then retries the failed draft', async () => {
  const user = userEvent.setup();
  let finish!: (accepted: boolean) => void;
  const send = vi.fn<ChatConversationSurfaceModel['onSend']>()
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValue(true);
  const chat = (floating: boolean) => <Harness floating={floating} send={send} />;
  const view = render(chat(false));
  const request = 'Enlarge the search field';
  await user.click(screen.getByRole('textbox'));
  await user.paste(request);
  view.rerender(chat(true));
  await user.click(screen.getByRole('button', { name: '展开当前对话' }));
  const input = screen.getByRole('textbox');
  expect(document.activeElement).toBe(input);
  await user.keyboard('{Enter}');
  expect(send).toHaveBeenCalledExactlyOnceWith(request, expect.objectContaining({ clientId: expect.any(String) }));

  await user.click(screen.getByRole('button', { name: '收起对话小窗' }));
  view.rerender(chat(false));
  const transcript = within(screen.getByLabelText('对话消息'));
  expect(transcript.getByText(request)).toBeTruthy();
  await user.click(screen.getByRole('textbox'));
  await user.keyboard('{Enter}');
  expect(send).toHaveBeenCalledOnce();

  await act(async () => { finish(false); });
  expect(transcript.queryByText(request)).toBeNull();
  expect(screen.getByRole('textbox').textContent).toBe(request);
  await user.keyboard('{Enter}');
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.lastCall?.[0]).toBe(request);
});

it('opens the minimized conversation for search and composer shortcuts and gives focus to the requested control', async () => {
  const user = userEvent.setup();
  render(<Harness floating send={vi.fn()} />);
  await user.click(screen.getByRole('button', { name: 'Find in chat' }));
  const search = screen.getByRole('textbox', { name: '搜索对话内容' });
  expect(document.activeElement).toBe(search);
  await user.click(screen.getByRole('button', { name: '收起对话小窗' }));
  // The hidden search must leave Escape available to the surrounding workspace.
  expect(fireEvent.keyDown(document.activeElement!, { key: 'Escape' })).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Find in chat' }));
  expect(document.activeElement).toBe(search);
  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('button', { name: '收起对话小窗' }));
  await user.click(screen.getByRole('button', { name: 'Focus composer' }));
  expect(document.activeElement).toBe(screen.getByRole('textbox'));
  await user.keyboard('{Escape}');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '展开当前对话' }));
});

it('opens a new find request during message selection, then dismisses find and selection before the dock', async () => {
  const user = userEvent.setup();
  render(<Harness floating send={vi.fn()} />);
  await user.click(screen.getByRole('button', { name: '展开当前对话' }));
  await user.click(screen.getByRole('button', { name: '导出' }));
  // Selection replaces the composer, so its focus request is still pending when find arrives.
  await user.click(screen.getByRole('button', { name: 'Focus composer' }));
  await user.click(screen.getByRole('button', { name: '收起对话小窗' }));
  await user.click(screen.getByRole('button', { name: 'Find in chat' }));
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '搜索对话内容' }));
  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('checkbox', { name: '选择这条消息' }));
  await user.keyboard('{Escape}');
  expect(document.activeElement).toBe(screen.getByRole('textbox'));
});

it('attaches a screenshot forwarded from the workspace to the minimized conversation', async () => {
  const user = userEvent.setup();
  const data = Uint8Array.of(137, 80, 78, 71);
  const captureScreenshot = vi.fn(async () => ({ ok: true, type: 'image/png', data }));
  vi.stubGlobal('setsunaDesktop', { desktop: { captureScreenshot } });
  const image = { id: 'shot', assetId: 'shot', source: 'runtime' as const, name: 'shot.png', type: 'image/png', size: data.length };
  const runtimeClient = { ...client, uploadAttachment: vi.fn(async () => image), linkAttachment: vi.fn(async () => null),
    deleteAttachment: vi.fn(async () => ({ deleted: true })) };
  const send = vi.fn<ChatConversationSurfaceModel['onSend']>().mockResolvedValue(true);
  render(<Harness floating send={send} runtimeClient={runtimeClient} />);
  await act(async () => { chatScreenshotShortcutHandlers(true)['chat.hideWindowScreenshot'].execute(); });
  expect(captureScreenshot).toHaveBeenCalledExactlyOnceWith(true);
  await user.click(screen.getByRole('button', { name: '展开当前对话' }));
  const submit = screen.getByRole('button', { name: '发送' });
  await waitFor(() => expect(submit.hasAttribute('disabled')).toBe(false));
  await user.click(submit);
  expect(send).toHaveBeenCalledExactlyOnceWith('', expect.objectContaining({ attachments: [image] }));
});

const createdAt = '2026-12-10T08:00:00Z';
const thread: RuntimeThread = {
  id: 'thread', title: 'Site preview', archived: false, createdAt, updatedAt: createdAt, lastMessagePreview: '', messageCount: 1, lastSeq: 1,
  messages: [{ id: 'last', content: 'Show the preview', role: 'user', status: 'complete', createdAt }],
};
const slots: RendererOwnedSlotRenderer = {
  chain: () => null as never, keyed: () => null, keyedEntries: () => [], list: () => null, listEntryIds: () => [],
  single: (_slot, props) => (props as { renderDefault?: () => ReactNode }).renderDefault?.() ?? null,
};
const noop = () => undefined;
const client = { listThreadMessages: vi.fn() } as unknown as DesktopRuntimeClient;

function Harness({ floating, send, runtimeClient = client, currentThread = thread, starterControls }: {
  floating: boolean; send: ChatConversationSurfaceModel['onSend']; runtimeClient?: DesktopRuntimeClient;
  currentThread?: RuntimeThread | null; starterControls?: ReactNode;
}) {
  const [draft, setDraft] = useState('');
  const [focus, setFocus] = useState(0);
  const [find, setFind] = useState(0);
  return <RendererPluginTestHost slots={slots}>
    <button onClick={() => setFind(id => id + 1)}>Find in chat</button>
    <button onClick={() => setFocus(id => id + 1)}>Focus composer</button>
    <ChatConversationSurface starterControls={starterControls} imageAttachmentRequest={null} workspaceMentionRequest={null} onImageAttachmentRequestConsumed={noop}
      onOpenWorkspaceFileContextMenu={noop} onWorkspaceMentionRequestConsumed={noop}
      model={{
        workspaceSinglePane: floating, currentThread, composerKey: currentThread?.id ?? 'new', activeTurnId: null,
        conversationOverviewVisibility: 'auto', config: null, contextCompacting: false, canClearContext: true,
        runtimeClient, draft, onDraftChange: setDraft, onSend: send,
        focusComposerRequest: focus, onFocusComposerRequestConsumed: () => setFocus(0),
        findInChatRequest: find, onFindInChatRequestConsumed: () => setFind(0),
        plugins: [], skills: [], reviewError: null, reviewState: null, capabilitySelectionRequest: null,
        starterProjectSelection: { projects: [], onSelectProject: vi.fn(), onCreateProject: noop },
        starterLocationSelection: { value: 'local', worktrees: [], canCreateWorktree: false, disabled: false, onOpen: noop, onChange: noop },
        queuedTurnActions: { deleteQueuedTurnInput: vi.fn(), retrieveQueuedTurnInput: vi.fn(), reorderQueuedTurnInputs: vi.fn(), sendQueuedTurnInputNow: vi.fn() },
        onAccessModeChange: noop, onAnswerApproval: noop, onCancelActiveTurn: noop, onClearContext: noop, onCompactContext: noop,
        onConversationOverviewRenderedChange: noop, onDeleteMessages: noop, onEditUserMessage: noop,
        onOpenBrowser: noop, onOpenMarkdownWebLink: noop, onOpenModelSettings: noop, onOpenProjectFile: noop,
        onOpenSideChat: noop, onOpenWorkspaceDirectory: noop, onSearchProjectEntries: vi.fn(), onSelectModel: noop,
        onCapabilitySelectionRequestConsumed: noop, onStartThreadReview: vi.fn(),
      }} />
  </RendererPluginTestHost>;
}
