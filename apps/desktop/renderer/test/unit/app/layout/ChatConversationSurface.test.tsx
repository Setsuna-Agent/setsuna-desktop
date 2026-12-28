// @vitest-environment happy-dom
import type { DesktopRuntimeClient, RuntimeThread } from '@setsuna-desktop/contracts';
import type { RendererOwnedSlotRenderer } from '@setsuna-desktop/feature-core/renderer';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chatScreenshotShortcutHandlers } from '../../../../src/app/controller/chatScreenshotShortcuts.js';
import { useDesktopNavigation } from '../../../../src/app/controller/useDesktopNavigation.js';
import { AppRouteSurface } from '../../../../src/app/layout/AppRouteSurface.js';
import { ChatConversationSurface, type ChatConversationSurfaceModel } from '../../../../src/app/layout/ChatConversationSurface.js';
import { ChatStarterWorkspace } from '../../../../src/features/chat/conversation/ChatStarterWorkspace.js';
import { chatComposerTargetIdentity, useChatComposerSession } from '../../../../src/features/chat/hooks/useChatComposerSession.js';
import { useChatStarterLocation } from '../../../../src/features/chat/hooks/useChatStarterLocation.js';
import { useChatSubmissionQueue } from '../../../../src/features/chat/hooks/useChatSubmissionQueue.js';
import { useChatTurnActions } from '../../../../src/features/chat/hooks/useChatTurnActions.js';
import { RendererPluginTestHost } from '../../support/RendererPluginTestHost.js';

beforeEach(() => {
  vi.stubGlobal('Highlight', Set);
  vi.stubGlobal('CSS', { highlights: new Map() });
});
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

it('keeps the composer usable when the first message appears before thread creation finishes', async () => {
  const user = userEvent.setup();
  let finishCreation!: (value: RuntimeThread) => void;
  const createThread = vi.fn<DesktopRuntimeClient['createThread']>(() => new Promise(resolve => { finishCreation = resolve; }));
  const sendTurn = vi.fn<DesktopRuntimeClient['sendTurn']>().mockResolvedValue({ accepted: true, turnId: 'turn' });
  render(<NewChatHarness client={{ createThread, sendTurn } as unknown as DesktopRuntimeClient} floating={false} />);

  await user.click(screen.getByRole('textbox'));
  await user.paste('第一条');
  await user.click(screen.getByRole('button', { name: '发送' }));
  await waitFor(() => expect(createThread).toHaveBeenCalledOnce());
  // The starter has handed the pending message to the transcript, but there is no thread yet.
  expect(within(await screen.findByLabelText('对话消息')).getByText('第一条')).toBeTruthy();
  expect(sendTurn).not.toHaveBeenCalled();
  await act(async () => { finishCreation({ ...thread, messages: [], messageCount: 0 }); });
  expect(sendTurn).toHaveBeenCalledExactlyOnceWith(thread.id, expect.objectContaining({ input: '第一条' }));

  await user.click(screen.getByRole('textbox'));
  await user.paste('继续');
  await user.keyboard('{Enter}');
  await waitFor(() => expect(sendTurn).toHaveBeenCalledTimes(2));
  expect(sendTurn).toHaveBeenLastCalledWith(thread.id, expect.objectContaining({ input: '继续' }));
  expect(createThread).toHaveBeenCalledOnce();
});

it('retries a rejected first turn with the original text and file in the created conversation', async () => {
  const user = userEvent.setup();
  const file = { id: 'file', assetId: 'file', source: 'runtime', name: 'draft.txt', size: 4, type: 'text/plain' };
  let finishCreation!: (value: RuntimeThread) => void;
  let rejectTurn!: (error: Error) => void;
  const createThread = vi.fn<DesktopRuntimeClient['createThread']>(() => new Promise(resolve => { finishCreation = resolve; }));
  const sendTurn = vi.fn<DesktopRuntimeClient['sendTurn']>()
    .mockImplementationOnce(() => new Promise((_, reject) => { rejectTurn = reject; }))
    .mockResolvedValueOnce({ accepted: true, turnId: 'retry' });
  const client = { createThread, sendTurn, linkAttachment: vi.fn(async () => file), deleteAttachment: vi.fn() };
  const view = render(<NewChatHarness client={client as unknown as DesktopRuntimeClient} floating={false} />);
  await user.click(screen.getByRole('textbox'));
  await user.paste('分析附件');
  await act(async () => fireEvent.change(view.container.querySelector('input[type="file"]')!, {
    target: { files: [new File(['data'], file.name, { type: file.type })] },
  }));
  const submit = () => user.click(screen.getByRole('button', { name: '发送' }));
  await submit();
  await waitFor(() => expect(createThread).toHaveBeenCalledOnce());
  await screen.findByLabelText('对话消息');
  await act(async () => { finishCreation({ ...thread, messages: [], messageCount: 0 }); });
  const payload = expect.objectContaining({ input: '分析附件', attachments: [file] });
  expect(sendTurn).toHaveBeenCalledExactlyOnceWith(thread.id, payload);
  await act(async () => { rejectTurn(new Error('Request rejected')); });
  expect(client.deleteAttachment).not.toHaveBeenCalled();
  await submit();
  await waitFor(() => expect(sendTurn).toHaveBeenCalledTimes(2));
  expect(sendTurn).toHaveBeenLastCalledWith(thread.id, payload);
  expect(createThread).toHaveBeenCalledOnce();
});

it.each([false, true])('starts another conversation while its first send is creating a thread (floating: %s)', async (floating) => {
  const user = userEvent.setup();
  const first = { ...thread, id: 'first', messages: [], messageCount: 0 };
  const second = { ...first, id: 'second' };
  let finishCreation!: (value: RuntimeThread) => void;
  const createThread = vi.fn<DesktopRuntimeClient['createThread']>()
    .mockImplementationOnce(() => new Promise(resolve => { finishCreation = resolve; })).mockResolvedValueOnce(second);
  const sendTurn = vi.fn<DesktopRuntimeClient['sendTurn']>().mockResolvedValue({ accepted: true, turnId: 'turn' });
  const runtimeClient = { createThread, sendTurn, getThread: vi.fn().mockResolvedValue(first) } as unknown as DesktopRuntimeClient;
  render(<NewChatHarness client={runtimeClient} floating={floating} />);
  if (floating) await user.click(screen.getByRole('button', { name: '展开当前对话' }));
  await user.click(screen.getByRole('textbox'));
  await user.paste('你好');
  await user.keyboard('{Enter}');
  await waitFor(() => expect(createThread).toHaveBeenCalledOnce());
  expect(within(await screen.findByLabelText('对话消息')).getByText('你好')).toBeTruthy();

  await user.click(screen.getByRole('button', { name: 'New chat' }));
  expect(screen.queryByText('你好')).toBeNull();
  await user.click(screen.getByRole('textbox'));
  await user.paste('123');
  await user.keyboard('{Enter}');
  await waitFor(() => expect(sendTurn).toHaveBeenCalledWith(second.id, expect.objectContaining({ input: '123' })));
  await act(async () => { finishCreation(first); });
  await waitFor(() => expect(sendTurn).toHaveBeenCalledWith(first.id, expect.objectContaining({ input: '你好' })));
  const transcript = within(await screen.findByLabelText('对话消息'));
  expect(transcript.getByText('123')).toBeTruthy();
  expect(transcript.queryByText('你好')).toBeNull();

  // The runtime can accept the first turn before its message reaches the reopened thread snapshot.
  await user.click(screen.getByRole('button', { name: 'Open first conversation' }));
  expect(await screen.findByText('你好')).toBeTruthy();
  expect(screen.queryByText('123')).toBeNull();
});

it('can submit an unfinished inline edit after a conversation switch is abandoned', async () => {
  const user = userEvent.setup();
  const edit = vi.fn();
  const routeSlots: RendererOwnedSlotRenderer = {
    ...slots, keyed: (_slot, _key, props) => (props as { renderDefault(): ReactNode }).renderDefault(),
  };
  const chat = (loadingChat: boolean) => <RendererPluginTestHost slots={routeSlots}>
    <AppRouteSurface activeView="chat" loadingChat={loadingChat}
      pluginProps={{ refreshRequests: {}, selectedViewKey: null, onBack: noop }}
      renderDefault={() => <Harness floating={false} send={vi.fn()} edit={edit} />} />
  </RendererPluginTestHost>;
  const view = render(chat(false));
  await user.click(screen.getByRole('button', { name: '编辑' }));
  await user.paste(' with changes');
  view.rerender(chat(true));
  view.rerender(chat(false));
  await act(async () => { fireEvent.keyDown(screen.getByRole('textbox', { name: '编辑' }), { key: 'Enter' }); });
  expect(edit).toHaveBeenCalledExactlyOnceWith('last', expect.objectContaining({ content: 'Show the preview with changes' }));
});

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

function NewChatHarness({ client, floating: initialFloating }: { client: DesktopRuntimeClient; floating: boolean }) {
  const [floating, setFloating] = useState(initialFloating);
  const [currentThread, setCurrentThread] = useState<RuntimeThread | null>(null);
  const [draftId, setNewThreadDraftId] = useState<string | null>(null);
  const composer = useChatComposerSession(chatComposerTargetIdentity(currentThread?.id, null, draftId), client);
  const navigation = useDesktopNavigation({
    activeProjectId: null, activeView: 'chat', currentThread, client, projects: [], threadsByProjectId: new Map(),
    resolveNewChatDraftId: composer.resolveNewChatDraftId, setNewThreadDraftId, setCurrentThread,
    confirmDiscardProjectFile: async () => true, reloadThreads: async () => [], onError: noop,
    setActiveView: noop, setActiveProjectId: noop, setProjects: noop, resetNewThreadWorkspacePanels: noop,
    resetProjectWorkspaceState: noop, resetThreadWorkspacePanels: noop,
  });
  const actions = useChatTurnActions({
    activeProjectId: null, activeTurnId: null, currentThread, client, composerKey: composer.composerKey,
    draft: composer.draft, setDraft: composer.setDraft, setCurrentThread, setActiveTurnId: noop, setError: noop,
    claimComposerForThread: (id) => { composer.claimForThread(id); setNewThreadDraftId(null); },
    reloadThreads: async () => [], terminalTurnIdsRef: { current: new Set() },
  });
  const starter = useChatStarterLocation({ identity: composer.composerKey, draftLocation: composer.starterLocation,
    canCreateWorktree: false, hasThread: Boolean(currentThread), onSend: actions.sendInput });
  const send = useChatSubmissionQueue({ identity: composer.composerKey, draft: composer.draft, sendInput: starter.sendInput });
  return <>
    <button onClick={() => { void navigation.startCurrentThread().then(() => setFloating(false)); }}>New chat</button>
    <button onClick={() => { void navigation.selectThread('first'); }}>Open first conversation</button>
    <Harness floating={floating} currentThread={currentThread} send={send} runtimeClient={client} composer={composer} />
  </>;
}

function Harness({ floating, send, edit = noop, runtimeClient = client, currentThread = thread, starterControls, composer }: {
  edit?: ChatConversationSurfaceModel['onEditUserMessage'];
  floating: boolean; send: ChatConversationSurfaceModel['onSend']; runtimeClient?: DesktopRuntimeClient;
  currentThread?: RuntimeThread | null; starterControls?: ReactNode; composer?: ReturnType<typeof useChatComposerSession>;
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
        workspaceSinglePane: floating, currentThread, composerKey: composer?.composerKey ?? currentThread?.id ?? 'new', activeTurnId: null,
        conversationOverviewVisibility: 'auto', config: null, contextCompacting: false, canClearContext: true,
        runtimeClient, draft: composer?.draft ?? draft, attachmentStore: composer?.attachmentStore, onDraftChange: composer?.setDraft ?? setDraft, onSend: send,
        focusComposerRequest: focus, onFocusComposerRequestConsumed: () => setFocus(0),
        findInChatRequest: find && currentThread ? { requestId: find, threadId: currentThread.id } : undefined,
        onFindInChatRequestConsumed: () => setFind(0),
        plugins: [], skills: [], reviewError: null, reviewState: null, capabilitySelectionRequest: null,
        starterProjectSelection: { projects: [], onSelectProject: vi.fn(), onCreateProject: noop },
        starterLocationSelection: { value: 'local', worktrees: [], canCreateWorktree: false, disabled: false, onOpen: noop, onChange: noop },
        queuedTurnActions: { deleteQueuedTurnInput: vi.fn(), retrieveQueuedTurnInput: vi.fn(), reorderQueuedTurnInputs: vi.fn(), sendQueuedTurnInputNow: vi.fn() },
        onAccessModeChange: noop, onAnswerApproval: noop, onCancelActiveTurn: noop, onClearContext: noop, onCompactContext: noop,
        onConversationOverviewRenderedChange: noop, onDeleteMessages: noop, onEditUserMessage: edit,
        onOpenBrowser: noop, onOpenMarkdownWebLink: noop, onOpenModelSettings: noop, onOpenProjectFile: noop,
        onOpenSideChat: noop, onOpenWorkspaceDirectory: noop, onSearchProjectEntries: vi.fn(), onSelectModel: noop,
        onCapabilitySelectionRequestConsumed: noop, onStartThreadReview: vi.fn(),
      }} />
  </RendererPluginTestHost>;
}
