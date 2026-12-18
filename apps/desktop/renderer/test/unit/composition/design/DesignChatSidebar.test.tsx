// @vitest-environment happy-dom
import { parsePluginMentions, type DesktopRuntimeClient, type RuntimeConfigState, type RuntimeThread, type SendTurnInput, type WorkspaceProject } from '@setsuna-desktop/contracts';
import { collaborationSpawnResultEnvelope, createNoopCollaborationRendererStateService, parseCollaborationAgentMentions,
  type CollaborationRendererStateService, type CollaborationTask } from '@setsuna-desktop/feature-collaboration/contracts';
import { designSelectionMentionText, parseDesignSelectionMentions, type DesignSelectionReference } from '@setsuna-desktop/feature-design/contracts/design-selection-mention';
import { DesignChatFullscreenContext, DesignChatPanelContext, type DesignChatBinding, type DesignFeedback } from '@setsuna-desktop/feature-design/renderer';
import { createNoopUsageRendererStateService } from '@setsuna-desktop/feature-usage/contracts';
import { appReadySlot } from '@setsuna-desktop/renderer-contracts/shell';
import { workspacePanelSlot } from '@setsuna-desktop/renderer-contracts/workspace';
import { ToastProvider } from '@setsuna-desktop/renderer-ui';
import { I18nProvider } from '../../../../src/shared/i18n/I18nProvider.js';
import { activateBuiltinRendererFeatures } from '../../../../src/composition/renderer-feature-composition.js';
import { RendererKernelProvider, RendererOwnedKeyedSlot, RendererRootSingleSlot } from '../../../../src/kernel/renderer-plugins/RendererKernelProvider.js';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { AppRouteSurface } from '../../../../src/app/layout/AppRouteSurface.js';
import { CollaborationFeatureServiceBoundary } from '../../../../src/composition/CollaborationFeatureBoundary.js';
import { UsageFeatureServiceBoundary } from '../../../../src/composition/UsageFeatureBoundary.js';
import { DesignRouteBusyContext } from '../../../../src/composition/design/DesignChatHost.js';
import DesignChatSidebar from '../../../../src/composition/design/DesignChatSidebar.js';

vi.mock('../../../../src/composition/SkillsFeatureBoundary.js', () => ({
  useSkillsFeatureSnapshot: () => ({ skills: [{ id: 'layout', name: 'Layout', kind: 'builtin', enabled: true }] }),
}));
vi.mock('../../../../src/composition/PluginManagementFeatureBoundary.js', () => ({
  usePluginManagementFeatureSnapshot: () => ({ plugins: [{ id: 'tables', name: 'Tables', skills: [], mcpServers: [], hooks: [], resources: [] }] }),
}));
vi.mock('../../../../src/composition/ReviewFeatureBoundary.js', () => ({ useReviewFeatureService: () => ({}) }));
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

async function designHarness(collaboration: CollaborationRendererStateService) {
  vi.stubGlobal('setsunaDesktop', {
    desktop: { platform: 'darwin' },
    runtime: { request: vi.fn().mockResolvedValue({ ok: true, value: { plugins: [] } }), startSse: () => () => undefined },
  });
  const features = await activateBuiltinRendererFeatures();
  onTestFinished(() => features.composition.dispose());
  const usage = createNoopUsageRendererStateService();
  return (content: ReactNode) => (
    <I18nProvider initialLocale="zh-CN" messageCatalog={features.messages}>
      <ToastProvider>
        <CollaborationFeatureServiceBoundary service={collaboration}>
          <UsageFeatureServiceBoundary service={usage}>
            <RendererKernelProvider runtime={features.rendererPlugins}>
              <RendererRootSingleSlot slot={appReadySlot} props={{ renderDefault: () => content }} />
            </RendererKernelProvider>
          </UsageFeatureServiceBoundary>
        </CollaborationFeatureServiceBoundary>
      </ToastProvider>
    </I18nProvider>
  );
}

const project = { id: 'project', path: '/project', name: 'Design',
  createdAt: '2026-01-05T00:00:00.000Z', updatedAt: '2026-01-05T00:00:00.000Z' } satisfies WorkspaceProject;
const searchEntries: DesktopRuntimeClient['searchProjectEntries'] = async (_target, query = '') => ({
  entries: [{ name: 'README.md', kind: 'file', path: 'docs/README.md', parent: 'docs' }],
  query, workspaceRoot: project.path, scanned: 1, truncated: true,
});
const config: RuntimeConfigState = {
  configPath: '', dataPath: '', storagePath: '', globalPrompt: '', setsunaStyle: 'developer',
  approvalPolicy: 'on-request', permissionProfile: 'workspace-write', activeProviderId: 'provider',
  providers: [{
    id: 'provider', name: 'Provider', provider: 'openai-compatible', baseUrl: 'https://example.test', enabled: true, apiKeySet: true, apiKeyPreview: '',
    models: [
      { id: 'default', code: 'default', name: 'Default', enabled: true, supportsImages: true, maxOutputTokens: 4096, thinkingEnabled: false, thinkingEfforts: [] },
      { id: 'designer', code: 'designer', name: 'Designer', enabled: false, maxOutputTokens: 4096, thinkingEnabled: true, thinkingEfforts: ['high', 'medium'] },
    ],
  }],
};

it('finishes a design turn across main-page navigation and reopens the conversation in the file panel', async () => {
  const designer = { name: 'design-reviewer', displayName: '资深设计师' };
  const roles = [designer];
  const emptyCollaboration = createNoopCollaborationRendererStateService();
  const collaboration = { ...emptyCollaboration, available: true, agentRoles: { ...emptyCollaboration.agentRoles, snapshot: () => roles } };
  const harness = await designHarness(collaboration);
  let beginPick: (() => ((reference: DesignSelectionReference) => void) | undefined) | undefined;
  const reference = { documentId: 'canvas', boards: ['sidebar'], ids: ['active:rail', 'line/2'], label: '菜单短线 +1' };
  let sendFeedback: ((input: string) => Promise<boolean>) | undefined;
  const binding = { subscribeFeedback(send: NonNullable<typeof sendFeedback>) { sendFeedback = send; return () => { sendFeedback = undefined; }; },
    subscribePicks(listener: NonNullable<typeof beginPick>) { beginPick = listener; return () => { beginPick = undefined; }; }, reveal: vi.fn(),
    ref: { projectId: project.id, path: 'file.design.json' }, documentId: 'canvas',
    bind: vi.fn(async (): Promise<void> => {}), release: vi.fn(async () => undefined) };
  const chat = { id: 'design-chat', title: 'Layout' };
  const thread = { ...chat, lastSeq: 0, turns: [], messages: [], createdAt: '2026-01-05T00:00:00.000Z', updatedAt: '2026-01-05T00:00:00.000Z' } as unknown as RuntimeThread;
  const earlier = { id: 'earlier-chat', title: 'Earlier design', legacy: true };
  const earlierThread: RuntimeThread = { ...thread, id: earlier.id, title: earlier.title, messages: [
    { id: 'reference', role: 'user', content: 'Earlier design reference', createdAt: thread.createdAt },
  ] };
  const feedbackThread: RuntimeThread = { ...thread, id: 'feedback-chat', title: 'Review', messages: [] };
  const created: (typeof chat)[] = [];
  let finishCreate!: () => void;
  const creation = new Promise<void>((resolve) => { finishCreate = resolve; });
  const conversations = { list: vi.fn(async () => [
    ...created, ...(earlierThread.archived ? [] : [earlier]),
  ]), create: vi.fn(async () => {
    await creation;
    const next = created.length ? feedbackThread : chat;
    created.push(next);
    return next;
  }) };
  const image = new File(['png'], 'card.png', { type: 'image/png' });
  const attachment = { id: 'card', assetId: 'card', source: 'runtime', type: image.type, name: image.name, size: image.size };
  const sendTurn = vi.fn(async (id: string, input: SendTurnInput) => {
    if (id === feedbackThread.id) {
      feedbackThread.activeTurnId = 'feedback';
      return { turnId: 'feedback' };
    }
    if (!thread.messages.length) {
      thread.activeTurnId = 'turn';
      thread.lastSeq = 2;
    }
    thread.messages.push({ id: 'message-' + thread.messages.length, turnId: 'turn', role: 'user', content: input.input,
      clientId: input.clientId, createdAt: thread.createdAt, attachments: input.attachments, skillReferences: input.skillReferences });
    return { turnId: thread.activeTurnId ?? 'followup' };
  });
  const sendQueuedTurnInputNow = vi.fn(async () => ({ disposition: 'started', turnId: 'resumed' }));
  let onBatch!: Parameters<DesktopRuntimeClient['subscribeEvents']>[2];
  const unsubscribe = vi.fn();
  const subscribeEvents = vi.fn((id: string, _seq: number, listener: typeof onBatch) => {
    onBatch = listener;
    return () => { unsubscribe(id); };
  });
  const updateThread = vi.fn<DesktopRuntimeClient['updateThread']>(async (id, patch) => {
    const target = id === earlier.id ? earlierThread : thread;
    return Object.assign(target, patch);
  });
  const searchProjectEntries = vi.fn(searchEntries);
  const client = { sendTurn, sendQueuedTurnInputNow, updateThread, linkAttachment: vi.fn(async () => attachment),
    getThread: async (id: string) => structuredClone(id === earlier.id ? earlierThread : id === feedbackThread.id ? feedbackThread : thread),
    subscribeEvents,
    deleteAttachment: vi.fn(), getThreadIfChanged: async () => null,
    searchProjectEntries } as unknown as DesktopRuntimeClient;
  const renderChat = (onBusyChange?: (busy: boolean) => void) => <DesignChatSidebar binding={{ ...binding, onBusyChange }} project={project} conversations={conversations}
    runtime={{ client, config, selectConversationModel: vi.fn(), saveRuntimePreferences: vi.fn() }} />;
  const renderFile = () => <RendererOwnedKeyedSlot slot={workspacePanelSlot} entryKey="file" instanceKey="file" props={{
    panelId: 'file', panelType: 'file', placement: 'side', projectId: project.id, threadId: null,
    surfaceInstanceId: 'file', translate: (key) => key, visible: true, renderDefault: renderChat,
  }} />;
  type Route = 'design' | 'chat' | 'settings';
  const tree = (activeView: Route) => harness(
    <AppRouteSurface activeView={activeView} pluginProps={{ selectedViewKey: null, onBack: () => {} }}
      renderDefault={(routeId) => routeId === 'design'
        ? <DesignChatFullscreenContext.Provider value><DesignRouteBusyContext.Consumer>
          {(onBusyChange) => renderChat(onBusyChange)}
        </DesignRouteBusyContext.Consumer></DesignChatFullscreenContext.Provider>
        : routeId === 'chat' ? renderFile() : null} />,
  );
  const mount = (routeId: Route) => render(tree(routeId));
  const sidebar = mount('design');
  const earlierChat = await screen.findByRole<HTMLButtonElement>('button', { name: earlier.title });
  await waitFor(() => expect(earlierChat.disabled).toBe(false));
  fireEvent.click(earlierChat);
  await screen.findByText('Earlier design reference');
  expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '新建设计对话' }));
  const input = await screen.findByRole('textbox');
  const paste = (text: string) => fireEvent.paste(input, { clipboardData: { files: [], getData: (type: string) => type === 'text/plain' ? text : '' } });
  paste('/');
  fireEvent.mouseDown(await screen.findByRole('option', { name: /Layout/ }));
  paste('/');
  fireEvent.mouseDown(await screen.findByRole('option', { name: /Tables/ }));
  paste('@');
  await screen.findByRole('option', { name: /README\.md/ });
  const searchCount = searchProjectEntries.mock.calls.length;
  await act(async () => { sidebar.rerender(tree('design')); });
  expect(searchProjectEntries).toHaveBeenCalledTimes(searchCount);
  fireEvent.mouseDown(await screen.findByRole('option', { name: designer.displayName }));
  paste('Use this card');
  const canvasFocus = screen.getByRole('button', { name: '新建设计对话' });
  canvasFocus.focus();
  act(() => { beginPick!()!(reference); beginPick!()!(reference); });
  expect(document.activeElement).toBe(canvasFocus);
  const chip = await screen.findByRole('button', { name: reference.label });
  expect(input.contains(chip)).toBe(true);
  fireEvent.click(chip);
  expect(binding.reveal).toHaveBeenCalledWith(reference);
  const data = new DataTransfer();
  data.items.add(image);
  await act(async () => { fireEvent.drop(input, { dataTransfer: data }); });
  const quickPrompt = '这份设计稿哪里最值得先改？';
  fireEvent.click(await screen.findByRole('button', { name: quickPrompt }));
  expect(document.activeElement).toBe(input);
  expect(input.textContent).toContain('Use this card');
  expect(input.textContent).toContain(quickPrompt);
  expect(conversations.create).not.toHaveBeenCalled();
  expect(sendTurn).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(conversations.create).toHaveBeenCalledOnce());
  sidebar.rerender(tree('settings'));
  await act(async () => { finishCreate(); });
  await waitFor(() => expect(sendTurn).toHaveBeenCalledOnce());
  const [id, sent] = sendTurn.mock.calls[0]!;
  expect(id).toBe(chat.id);
  expect(sent.input).toContain(quickPrompt);
  expect(binding.bind).toHaveBeenLastCalledWith(id, reference.ids, sent.clientId, expect.any(Number));
  expect(parseDesignSelectionMentions(sent.input).map((mention) => mention.reference)).toEqual([reference]);
  expect(parsePluginMentions(sent.input)).toMatchObject([{ pluginId: 'tables' }]);
  expect(parseCollaborationAgentMentions(sent.input)).toMatchObject([{ role: designer.name, displayName: designer.displayName }]);
  expect(sent).toMatchObject({ attachments: [attachment], skillReferences: [{ skillId: 'layout' }] });
  await waitFor(() => expect(subscribeEvents).toHaveBeenCalledWith(chat.id, expect.any(Number), expect.any(Function)));
  const firstTurnEvent = { threadId: chat.id, turnId: 'turn', createdAt: thread.createdAt };
  act(() => onBatch({ events: [
    { ...firstTurnEvent, seq: 1, id: 'started', type: 'turn.started', payload: { input: sent.input } },
    { ...firstTurnEvent, seq: 2, id: 'sent', type: 'message.created', payload: { message: thread.messages[0]! } },
  ] }));
  sidebar.rerender(tree('design'));
  await screen.findByText(/Use this card/u);
  sidebar.rerender(tree('settings'));
  expect(unsubscribe).not.toHaveBeenCalledWith(chat.id);
  expect(binding.release).not.toHaveBeenCalled();
  const answer = { id: 'answer', role: 'assistant', status: 'complete', phase: 'final_answer', turnId: 'turn',
    createdAt: thread.createdAt, content: 'The layout has been updated.' } satisfies RuntimeThread['messages'][number];
  thread.messages.push(answer);
  delete thread.activeTurnId;
  thread.lastSeq = 4;
  act(() => onBatch({ events: [
    { ...firstTurnEvent, seq: 3, id: 'answer-created', type: 'message.created', payload: { message: answer } },
    { ...firstTurnEvent, seq: thread.lastSeq, id: 'completed', type: 'turn.completed', payload: {} },
  ] }));
  await waitFor(() => expect(unsubscribe).toHaveBeenCalledWith(chat.id));
  expect(binding.release).toHaveBeenCalledOnce();
  sidebar.rerender(tree('design'));
  await screen.findByText(answer.content);
  sidebar.unmount();
  type History = Awaited<ReturnType<typeof conversations.list>>;
  let rejectStaleHistory!: (error: Error) => void;
  let resolveRefreshedHistory!: (items: History) => void;
  const staleHistory = new Promise<never>((_, reject) => { rejectStaleHistory = reject; });
  const refreshedHistory = new Promise<History>((resolve) => { resolveRefreshedHistory = resolve; });
  conversations.list.mockReturnValueOnce(staleHistory).mockReturnValueOnce(refreshedHistory);
  const reopened = mount('chat');
  await waitFor(() => expect(conversations.list.mock.results.at(-1)?.value).toBe(staleHistory));
  fireEvent(window, new Event('focus'));
  expect(conversations.list.mock.results.at(-1)?.value).toBe(refreshedHistory);
  await act(async () => rejectStaleHistory(new Error('Previous history request failed.')));
  await act(async () => resolveRefreshedHistory([chat, earlier]));
  await screen.findByText(/Use this card/u);
  fireEvent.click(await screen.findByRole('button', { name: reference.label }));
  expect(binding.reveal).toHaveBeenCalledTimes(2);
  const followup = screen.getByRole('textbox');
  fireEvent.paste(followup, { clipboardData: { files: [], getData: (type: string) => type === 'text/plain' ? 'Tighten the gap' : '' } });
  // Canvas actions must pick up the selection even before the updated thread binding arrives.
  const user = userEvent.setup({ skipHover: true });
  await user.click(screen.getByRole('button', { name: 'Default' }));
  await user.click(screen.getByRole('menuitem', { name: /^模型/ }));
  await user.click(await screen.findByRole('menuitem', { name: 'Designer' }));
  await user.click(screen.getByRole('menuitem', { name: 'Medium' }));
  const modelOptions = { modelSelection: { providerId: 'provider', modelId: 'designer' }, thinking: true, thinkingEffort: 'medium' };
  const feedback = '请按以下批注修改设计稿。\n#1 ' + designSelectionMentionText({ ...reference, ref: binding.ref }) + ' (5, 13) Move the rail';
  await act(async () => { expect(await sendFeedback!(feedback)).toBe(true); });
  expect(binding.bind).toHaveBeenLastCalledWith(feedbackThread.id, reference.ids, sendTurn.mock.calls.at(-1)![1].clientId, expect.any(Number));
  expect(sendTurn).toHaveBeenLastCalledWith(feedbackThread.id, expect.objectContaining({ input: feedback, ...modelOptions }));
  const feedbackTurn = { ...firstTurnEvent, threadId: feedbackThread.id, turnId: 'feedback' };
  delete feedbackThread.activeTurnId;
  act(() => onBatch({ events: [
    { ...feedbackTurn, seq: 1, id: 'feedback-start', type: 'turn.started', payload: { input: feedback } },
    { ...feedbackTurn, seq: 2, id: 'feedback-end', type: 'turn.completed', payload: {} },
  ] }));
  fireEvent.click(screen.getByRole('button', { name: '返回对话列表' }));
  fireEvent.click(screen.getByRole('button', { name: chat.title }));
  await waitFor(() => expect(screen.getByRole('textbox').textContent).toContain('Tighten the gap'));
  await act(async () => { fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' }); });
  expect(sendTurn).toHaveBeenLastCalledWith(chat.id, expect.objectContaining({ input: 'Tighten the gap' }));
  expect(binding.bind).toHaveBeenLastCalledWith(chat.id, undefined, sendTurn.mock.calls.at(-1)![1].clientId, expect.any(Number));
  expect(conversations.create).toHaveBeenCalledTimes(2);

  reopened.unmount();
  thread.queuedTurnInputs = [{ id: 'paused', clientId: 'original-input', input: 'Update the card', createdAt: thread.createdAt,
    editorSelection: { documentId: binding.documentId, ids: ['card-b'] } },
    { id: 'old', input: 'Edit the selection', createdAt: thread.createdAt }];
  let finishBinding!: () => void;
  binding.bind.mockImplementationOnce(() => new Promise<void>((resolve) => { finishBinding = resolve; }));
  mount('design');
  const [resume, legacy] = await screen.findAllByRole('button', { name: '立即发送' });
  await act(async () => { fireEvent.click(legacy); });
  expect(sendQueuedTurnInputNow).not.toHaveBeenCalled();
  fireEvent.click(resume);
  await waitFor(() => expect(binding.bind).toHaveBeenLastCalledWith(chat.id, ['card-b'], 'original-input', expect.any(Number)));
  expect(sendQueuedTurnInputNow).not.toHaveBeenCalled();
  await act(async () => finishBinding());
  await waitFor(() => expect(sendQueuedTurnInputNow).toHaveBeenCalledExactlyOnceWith(chat.id, 'paused'));
  const newChat = screen.getByRole<HTMLButtonElement>('button', { name: '新建设计对话' });
  expect(newChat.disabled).toBe(true);
  binding.release.mockClear();
  const event = { threadId: chat.id, turnId: 'resumed', createdAt: thread.createdAt };
  act(() => onBatch({ events: [
    { ...event, seq: thread.lastSeq + 1, id: 'error', type: 'runtime.error', payload: { message: 'Model unavailable' } },
    { ...event, seq: thread.lastSeq + 2, id: 'end', type: 'turn.completed', payload: {} },
  ] }));
  await waitFor(() => expect(newChat.disabled).toBe(false));
  expect(binding.release).toHaveBeenCalledOnce();
  expect(screen.getAllByRole('button', { name: '立即发送' })).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: earlier.title }));
  await screen.findByText('Earlier design reference');
  fireEvent.click(screen.getByRole('button', { name: '归档对话' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: earlier.title })).toBeNull());
  await screen.findByText('Tighten the gap');
  expect(earlierThread.archived).toBe(true);
});

it.each([false, true])('opens and archives a distant conversation without prefetching other transcripts (fullscreen: %s)', async (fullscreen) => {
  const harness = await designHarness(createNoopCollaborationRendererStateService());
  const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  onTestFinished(() => { height.mockRestore(); });
  const chats = Array.from({ length: 200 }, (_, index) => ({ id: String(index), title: 'Design ' + index }));
  const earlier = { id: 'legacy', title: 'Earlier project', legacy: true };
  const last = chats.at(-1)!;
  const archived = new Set<string>();
  const conversations = { list: async () => [earlier, ...chats.filter(chat => !archived.has(chat.id))], create: vi.fn() };
  const getThread = vi.fn(async (id: string) => ({
    id, messages: [], lastSeq: 0, turns: [], createdAt: '2026-01-05T00:00:00.000Z',
  }));
  const updateThread = vi.fn(async (id: string) => { archived.add(id); });
  const client = { getThread, updateThread, getThreadIfChanged: async () => null, subscribeEvents: () => () => {} } as unknown as DesktopRuntimeClient;
  const binding = { documentId: 'canvas', ref: { projectId: 'project', path: 'file.design.json' }, bind: vi.fn(), release: vi.fn() };
  render(harness(<AppRouteSurface activeView="design" pluginProps={{ selectedViewKey: null, onBack: () => {} }}
    renderDefault={() => <DesignChatFullscreenContext.Provider value={fullscreen}>
      <DesignChatSidebar binding={binding} conversations={conversations}
        runtime={{ client, config: null, selectConversationModel: vi.fn(), saveRuntimePreferences: vi.fn() }} />
    </DesignChatFullscreenContext.Provider>} />));
  await screen.findByRole('textbox');
  if (!fullscreen) fireEvent.click(screen.getByRole('button', { name: '返回对话列表' }));
  const viewport = screen.getByRole('navigation', { name: '设计对话记录' }).querySelector<HTMLElement>('.design-chat-sidebar__conversations')!;
  // happy-dom doesn't lay out the scroll container. Use the extent computed by the real virtualizer.
  Object.defineProperty(viewport, 'scrollHeight', { get: () => parseFloat((viewport.firstElementChild as HTMLElement).style.height) });
  viewport.scrollTop = viewport.scrollHeight - viewport.clientHeight;
  fireEvent.scroll(viewport);
  fireEvent.click(await screen.findByRole('button', { name: last.title }));
  await screen.findByRole('textbox');
  expect(getThread.mock.calls.map(([id]) => id)).toEqual([chats[0].id, last.id]);
  fireEvent.click(screen.getByRole('button', { name: '归档对话' }));
  await waitFor(() => expect(updateThread).toHaveBeenCalledExactlyOnceWith(last.id, { archived: true }));
  await waitFor(() => expect(getThread).toHaveBeenLastCalledWith(chats[0].id));
});

it('sends the selected model and inline references to a separate design chat, keeping the original draft and model', async () => {
  const harness = await designHarness(createNoopCollaborationRendererStateService());
  const createdAt = '2026-01-05T00:00:00.000Z';
  const selectConversationModel = vi.fn();
  const source: RuntimeThread = {
    id: 'source', title: 'Original', createdAt, updatedAt: createdAt, archived: false, messageCount: 0, lastMessagePreview: '',
    lastSeq: 0, messages: [], turns: [], modelBinding: { providerId: 'provider', modelId: 'default', modelCode: 'default' },
  };
  const fresh: RuntimeThread = { ...source, id: 'fresh', title: 'Refinement', modelBinding: undefined };
  const conversations = {
    list: async () => [source, fresh].filter(thread => thread === source || fresh.messageCount > 0),
    create: vi.fn(async () => fresh),
  };
  let feedback!: DesignFeedback;
  let pick!: Parameters<NonNullable<DesignChatBinding['subscribePicks']>>[0];
  const binding: DesignChatBinding = {
    ref: { projectId: 'project', path: 'card.design.json' }, documentId: 'card',
    bind: vi.fn(), release: vi.fn(async () => undefined), reveal: vi.fn(),
    subscribeFeedback(send, renderRefinement) { feedback = { send, renderRefinement }; return () => {}; },
    subscribePicks(begin) { pick = begin; return () => {}; },
  };
  let batch!: Parameters<DesktopRuntimeClient['subscribeEvents']>[2];
  const sendTurn = vi.fn(async (_id: string, input: SendTurnInput) => {
    fresh.activeTurnId = 'refine';
    fresh.messageCount = 1;
    if (input.modelSelection) fresh.modelBinding = { ...input.modelSelection, modelCode: 'designer' };
    return { turnId: 'refine' };
  });
  const regenerateFromMessage = vi.fn(async () => ({ turnId: 'retry' }));
  const attachment = { id: 'brief', assetId: 'brief', source: 'runtime', type: 'text/plain', name: 'brief.txt', size: 3 };
  const client = {
    searchProjectEntries: searchEntries, linkAttachment: async () => attachment,
    sendTurn, regenerateFromMessage, getThread: async (id: string) => structuredClone(id === source.id ? source : fresh),
    listThreadMessages: async () => ({ messages: [originalMessage], total: 2, nextBefore: null }),
    getThreadIfChanged: async () => null,
    subscribeEvents(id: string, _seq: number, listen: typeof batch) {
      if (id === fresh.id) batch = listen;
      return () => {};
    },
  } as unknown as DesktopRuntimeClient;
  const view = (editor?: ReactNode) => harness(<AppRouteSurface activeView="design" pluginProps={{ selectedViewKey: null, onBack: () => {} }}
    renderDefault={() => <>
      <DesignChatSidebar binding={binding} conversations={conversations} project={project}
        runtime={{ client, config, selectConversationModel, saveRuntimePreferences: vi.fn() }} />
      {editor}
    </>} />);
  const sidebar = render(view());
  fireEvent.paste(await screen.findByRole('textbox'), { clipboardData: { files: [], getData: () => 'Keep this draft' } });
  const layer = { ref: binding.ref, documentId: 'card', boards: ['board'], ids: ['title', 'subtitle'], label: 'Title +1' };
  const reference = designSelectionMentionText(layer);
  sidebar.rerender(view(<div role="dialog">{feedback.renderRefinement!({
    busy: false, allowVariants: true, onCancel: vi.fn(),
    onSubmit: ({ content, ...options }) => feedback.send(content, { targets: layer.ids, editorContext: { reference }, options }),
  })}</div>));
  const panel = within(screen.getByRole('dialog'));
  const field = panel.getByRole('textbox');
  const paste = (text: string) => fireEvent.paste(field, { clipboardData: { files: [], getData: (type: string) => type === 'text/plain' ? text : '' } });
  paste('  $Layout');
  await screen.findByRole('option', { name: /Layout/ });
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(conversations.create).not.toHaveBeenCalled();
  paste('/Tables');
  fireEvent.mouseDown(await screen.findByRole('option', { name: /Tables/ }));
  paste('@read');
  await screen.findByTitle('docs/README.md');
  fireEvent.keyDown(field, { key: 'Enter' });
  paste('这里名字没改\n改成张三  ');
  fireEvent.paste(field, { clipboardData: { files: [new File(['abc'], attachment.name, { type: attachment.type })], getData: () => '' } });
  await panel.findByRole('button', { name: '移除 brief.txt' });
  const user = userEvent.setup({ skipHover: true });
  await user.click(panel.getByRole('button', { name: 'Default' }));
  await user.click(screen.getByRole('menuitem', { name: /^模型/ }));
  await user.click(await screen.findByRole('menuitem', { name: 'Designer' }));
  await user.click(screen.getByRole('menuitem', { name: 'Medium' }));
  await user.click(panel.getByRole('button', { name: '修改选区' }));
  await waitFor(() => expect(sendTurn).toHaveBeenCalledOnce());
  sidebar.rerender(view());
  expect(conversations.create).toHaveBeenCalledOnce();
  expect(selectConversationModel).not.toHaveBeenCalled();
  expect(sendTurn).toHaveBeenCalledExactlyOnceWith(fresh.id, expect.objectContaining({
    input: '  Layout [$Tables](plugin://tables) @docs/README.md 这里名字没改\n改成张三  ',
    editorContext: { reference }, attachments: [attachment],
    modelSelection: { providerId: 'provider', modelId: 'designer' }, thinking: true, thinkingEffort: 'medium',
    skillIds: ['layout'], skillReferences: [{ skillId: 'layout', start: 2, end: 8 }],
  }));
  const sent = sendTurn.mock.calls[0][1];
  expect(binding.bind).toHaveBeenCalledExactlyOnceWith(fresh.id, layer.ids, sent.clientId, expect.any(Number));
  expect(screen.getByRole('textbox').textContent).not.toContain('Keep this draft');
  const turn = { threadId: fresh.id, turnId: 'refine', createdAt };
  const originalMessage = {
    id: 'input', turnId: turn.turnId, role: 'user' as const, content: sent.input, editorContext: sent.editorContext, createdAt,
  };
  act(() => batch({ events: [
    { ...turn, seq: 1, id: 'start', type: 'turn.started', payload: { input: sent.input } },
    { ...turn, seq: 2, id: 'sent', type: 'message.created', payload: { message: originalMessage } },
  ] }));
  fireEvent.click(await screen.findByRole('button', { name: layer.label }));
  expect(binding.reveal).toHaveBeenCalledExactlyOnceWith(layer);
  const back = () => fireEvent.click(screen.getByRole('button', { name: '返回对话列表' }));
  back();
  const original = screen.getByRole<HTMLButtonElement>('button', { name: source.title });
  expect(original.disabled).toBe(true);
  act(() => batch({ events: [{ ...turn, seq: 3, id: 'done', type: 'turn.completed', payload: {} }] }));
  await waitFor(() => expect(original.disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: '新建对话' }));
  const draft = await screen.findByRole('textbox');
  fireEvent.paste(draft, { clipboardData: { files: [], getData: () => 'New draft' } });
  back();
  act(() => {
    pick('select')?.({ ...layer, ids: ['other'], label: 'Other layer' });
    pick('append')?.(layer);
  });
  const resumed = screen.getByRole('textbox').textContent;
  expect(resumed).toContain('New draft');
  expect(resumed).toContain(layer.label);
  expect(resumed).not.toContain('Other layer');
  expect(conversations.create).toHaveBeenCalledOnce();
  back();
  fireEvent.click(screen.getByRole('button', { name: source.title }));
  await waitFor(() => expect(screen.getByRole('textbox').textContent).toContain('Keep this draft'));

  // Reopen with only the latest page. The original edit target is on the older page.
  fresh.activeTurnId = null;
  fresh.lastSeq = 3;
  fresh.messagePage = { total: 2, nextBefore: 1 };
  fresh.messageCount = 2;
  fresh.messages = [{ id: 'reply', turnId: turn.turnId, role: 'assistant', content: 'Title updated', phase: 'final_answer', createdAt }];
  back();
  fireEvent.click(screen.getByRole('button', { name: fresh.title }));
  await screen.findByText('Title updated');
  fireEvent.wheel(screen.getByLabelText('对话消息'), { deltaY: -100 });
  await screen.findByRole('button', { name: layer.label });
  act(() => pick('select')?.({ ...layer, ids: ['other'], label: 'Other layer' }));
  fireEvent.click(await screen.findByRole('button', { name: '编辑' }));
  const edit = await screen.findByRole('textbox', { name: '编辑' });
  fireEvent.paste(edit, { clipboardData: { files: [], getData: () => '，加粗' } });
  fireEvent.keyDown(edit, { key: 'Enter' });
  await waitFor(() => expect(regenerateFromMessage).toHaveBeenCalledOnce());
  expect(binding.bind).toHaveBeenLastCalledWith(fresh.id, layer.ids, undefined, expect.any(Number));
  expect(regenerateFromMessage).toHaveBeenCalledWith(fresh.id, 'input', expect.objectContaining({
    content: expect.stringContaining('加粗'), thinking: true, thinkingEffort: 'medium',
  }));
});

it('answers a live design question from the canvas without losing edits or resubmitting across panel switches', async () => {
  const harness = await designHarness(createNoopCollaborationRendererStateService());
  const createdAt = '2026-01-05T00:00:00.000Z';
  const turn = { threadId: 'card-chat', turnId: 'refine', createdAt };
  const thread: RuntimeThread = {
    id: turn.threadId, title: 'Refinement', createdAt, updatedAt: createdAt, archived: false, messageCount: 2, lastMessagePreview: '',
    activeTurnId: turn.turnId, lastSeq: 3, turns: [{ id: turn.turnId, status: 'in_progress', items: [] }],
    messages: [
      { id: 'input', turnId: turn.turnId, role: 'user', content: '调整标题', createdAt },
      { id: 'reply', turnId: turn.turnId, role: 'assistant', content: '', phase: 'commentary', status: 'complete', createdAt },
    ],
  };
  let batch!: Parameters<DesktopRuntimeClient['subscribeEvents']>[2];
  let finishAnswer!: () => void;
  const answerApproval = vi.fn(() => new Promise<void>((resolve) => { finishAnswer = resolve; }));
  const client = {
    answerApproval, getThread: async () => thread, getThreadIfChanged: async () => null,
    subscribeEvents(_id: string, _seq: number, listen: typeof batch) { batch = listen; return () => {}; },
  } as unknown as DesktopRuntimeClient;
  const binding = { ref: { projectId: 'project', path: 'card.design.json' }, documentId: 'card', bind: vi.fn(), release: vi.fn() };
  const conversations = { list: async () => [thread], create: vi.fn() };
  const questionHost = document.body.appendChild(document.createElement('div'));
  onTestFinished(() => questionHost.remove());
  const canvas = within(questionHost);
  const view = (visible: boolean) => harness(<AppRouteSurface activeView="design" pluginProps={{ selectedViewKey: null, onBack: () => {} }}
    renderDefault={() => <DesignChatPanelContext.Provider value={{ visible, questionHost }}>
      <div hidden={!visible}><DesignChatSidebar binding={binding} conversations={conversations}
        runtime={{ client, config: null, selectConversationModel: vi.fn(), saveRuntimePreferences: vi.fn() }} /></div>
    </DesignChatPanelContext.Provider>} />);
  const page = render(view(false));
  await screen.findByText('调整标题');
  act(() => batch({ events: [{ ...turn, seq: 4, id: 'ask', type: 'approval.requested', payload: { approval: {
    ...turn, id: 'ask-title', toolCallId: 'question', toolName: 'request_user_input', reason: '标题', argumentsPreview: '{}', status: 'pending',
    userInput: { message: '使用哪个标题？', requestedSchema: { type: 'object', properties: { title: { type: 'string', title: '新标题' } } } },
  } } }] }));
  fireEvent.change(await canvas.findByRole('textbox', { name: '新标题' }), { target: { value: '我的订单' } });
  page.rerender(view(true));
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: '新标题' }).value).toBe('我的订单');
  fireEvent.click(screen.getByRole('button', { name: '返回对话列表' }));
  fireEvent.change(canvas.getByRole('textbox', { name: '新标题' }), { target: { value: '订单详情' } });
  fireEvent.click(screen.getByRole('button', { name: thread.title }));
  page.rerender(view(false));
  fireEvent.click(canvas.getByRole('button', { name: '提交' }));
  page.rerender(view(true));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /提交/ }).disabled).toBe(true);
  await act(async () => finishAnswer());
  expect(answerApproval).toHaveBeenCalledExactlyOnceWith('ask-title', {
    threadId: thread.id, decision: 'approve', userInputResponse: { action: 'submit', values: { title: '订单详情' } },
  });
  expect(screen.queryByRole('textbox', { name: '新标题' })).toBeNull();
});

it('follows a design agent live and returns to the same draft and parent undo target', async () => {
  const createdAt = '2026-01-05T00:00:00.000Z';
  const task: CollaborationTask = {
    id: 'task', childThreadId: 'child', identity: { displayName: 'Mika', avatarSeed: 'mika' },
    objective: 'Polish typography', title: 'Typography', status: 'running', createdAt, updatedAt: createdAt,
  };
  const base = createNoopCollaborationRendererStateService();
  const controller = base.controller('parent');
  const snapshot = { ...controller.snapshot(), state: { tasks: [task], executions: [] } };
  const harness = await designHarness({ ...base, controller: () => ({ ...controller, snapshot: () => snapshot }) });
  const turnId = 'layout';
  const parent: RuntimeThread = {
    id: 'parent', title: 'Layout', createdAt, updatedAt: createdAt, archived: false, messageCount: 3, lastMessagePreview: '', lastSeq: 4,
    turns: [{ id: turnId, status: 'completed', items: [], tokenCounts: [{ createdAt, usage: { inputTokens: 90, outputTokens: 10, totalTokens: 100 } }] }],
    messages: [
      { id: 'input', turnId, role: 'user', content: 'Update the layout', createdAt },
      { id: 'work', turnId, role: 'assistant', content: '', phase: 'commentary', status: 'complete', createdAt, toolRuns: [
        { id: 'spawn', name: 'spawn_agent', status: 'success', argumentsPreview: '{}',
          data: collaborationSpawnResultEnvelope({ ...task, parentThreadId: 'parent', taskId: task.id, turnId: 'typography' }) },
      ] },
      { id: 'done', turnId, role: 'assistant', content: 'Updated the layout', phase: 'final_answer', status: 'complete', createdAt },
    ],
  };
  const child: RuntimeThread = { ...parent, id: task.childThreadId, title: task.title, lastSeq: 1, messages: [],
    activeTurnId: 'typography', turns: [{ id: 'typography', status: 'in_progress', items: [] }] };
  let onParent!: Parameters<DesktopRuntimeClient['subscribeEvents']>[2];
  let onChild!: Parameters<DesktopRuntimeClient['subscribeEvents']>[2];
  const answerApproval = vi.fn(async () => undefined);
  const unsubscribe = vi.fn();
  const client = {
    answerApproval,
    getThread: async (id: string) => id === child.id ? child : parent,
    getThreadIfChanged: async () => null,
    subscribeEvents: (id: string, _seq: number, listen: typeof onChild) => {
      if (id === child.id) onChild = listen;
      if (id === parent.id) onParent = listen;
      return () => unsubscribe(id);
    },
  } as unknown as DesktopRuntimeClient;
  const change = { threadId: parent.id, turnId, added: 0, updated: 2, removed: 0, other: 0, direction: 'undo' as const, available: true };
  const navigateTurn = vi.fn(async () => true);
  const binding = { documentId: 'canvas', ref: { projectId: 'project', path: 'file.design.json' },
    turnHistory: [change], navigateTurn, bind: vi.fn(), release: vi.fn() };
  const questionHost = document.body.appendChild(document.createElement('div'));
  onTestFinished(() => questionHost.remove());
  render(harness(
    <AppRouteSurface activeView="design" pluginProps={{ selectedViewKey: null, onBack: () => {} }}
      renderDefault={() => <DesignChatPanelContext.Provider value={{ visible: true, questionHost }}>
        <DesignChatSidebar binding={binding} conversations={{ list: async () => [parent], create: vi.fn() }}
          runtime={{ client, config: null, selectConversationModel: vi.fn(), saveRuntimePreferences: vi.fn() }} />
      </DesignChatPanelContext.Provider>} />,
  ));
  const draft = await screen.findByRole('textbox');
  fireEvent.paste(draft, { clipboardData: { files: [], getData: () => 'Make the title smaller' } });
  const turn = { threadId: parent.id, turnId: 'next', createdAt };
  act(() => onParent({ events: [
    { ...turn, seq: 5, id: 'next', type: 'turn.started', payload: { input: 'Update title' } },
    { ...turn, seq: 6, id: 'sent', type: 'message.created', payload: { message: {
      id: 'followup', turnId: turn.turnId, role: 'user', content: 'Update title', createdAt,
    } } },
    { ...turn, seq: 7, id: 'work', type: 'message.created', payload: { message: {
      id: 'reply', turnId: turn.turnId, role: 'assistant', content: '', phase: 'commentary', status: 'complete', createdAt,
    } } },
  ] }));
  fireEvent.click(await screen.findByRole('button', { name: /子代理任务.*Mika/ }));
  await waitFor(() => expect(onChild).toBeTypeOf('function'));
  const output = { id: 'result', turnId: 'typography', role: 'assistant' as const, content: 'Adjusted the line height', createdAt,
    phase: 'final_answer' as const, status: 'complete' as const };
  act(() => onChild({ events: [{ id: 'child-event', seq: 2, threadId: child.id, turnId: output.turnId, createdAt,
    type: 'message.created', payload: { message: output } }] }));
  await screen.findByText(output.content);
  // The parent can still require a decision while a worker covers its transcript.
  act(() => onParent({ events: [
    { ...turn, seq: 8, id: 'ask', type: 'approval.requested', payload: { approval: {
      ...turn, id: 'ask', toolCallId: 'question', toolName: 'request_user_input', reason: 'Title', argumentsPreview: '{}', status: 'pending',
      userInput: { message: 'Title?', requestedSchema: { type: 'object', properties: { title: { type: 'string', title: 'Title' } } } },
    } } },
  ] }));
  fireEvent.click(await within(questionHost).findByRole('button', { name: '跳过' }));
  await waitFor(() => expect(answerApproval).toHaveBeenCalledExactlyOnceWith('ask', expect.objectContaining({ threadId: parent.id })));
  act(() => onParent({ events: [{ ...turn, seq: 9, id: 'done', type: 'turn.completed', payload: {} }] }));
  fireEvent.click(screen.getByRole('button', { name: '返回协作任务列表' }));
  fireEvent.click(screen.getByRole('button', { name: '关闭子代理面板' }));
  expect(unsubscribe).toHaveBeenCalledExactlyOnceWith(child.id);
  expect(screen.getByRole('textbox').textContent).toContain('Make the title smaller');
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '撤销' })));
  expect(navigateTurn).toHaveBeenCalledExactlyOnceWith(change);
});
