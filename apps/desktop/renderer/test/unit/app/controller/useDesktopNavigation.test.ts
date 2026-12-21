// @vitest-environment happy-dom
import { parsePluginMentions, pluginMentionText, type DesktopRuntimeClient, type RuntimeThread, type WorkspaceProject, type WorkspaceWorktree } from '@setsuna-desktop/contracts';
import { browserTabMentionText } from '@setsuna-desktop/feature-browser/contracts';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { useDesktopNavigation } from '../../../../src/app/controller/useDesktopNavigation.js';
import { SIDEBAR_SORT_MODE_STORAGE_KEY } from '../../../../src/app/sidebar/sidebarOrder.js';
import { RuntimeClientError } from '../../../../src/services/runtime-client/runtimeClientErrors.js';
import type { MainView } from '../../../../src/app/types.js';
import { chatComposerTargetIdentity, useChatComposerSession } from '../../../../src/features/chat/hooks/useChatComposerSession.js';
import { useChatStarterLocation } from '../../../../src/features/chat/hooks/useChatStarterLocation.js';
import { useChatTurnActions } from '../../../../src/features/chat/hooks/useChatTurnActions.js';
import { desktopWorkspaceBrowserPanelInstances, useDesktopWorkspacePanelSession } from '../../../../src/features/workspace/hooks/useDesktopWorkspacePanelSession.js';
import { addPanelToSlotState, createBrowserPanel } from '../../../../src/features/workspace/model.js';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const automationThread: RuntimeThread = {
  id: 'automation', featureId: 'automation', title: 'New automation', archived: false,
  createdAt: '', updatedAt: '', messageCount: 0, lastMessagePreview: '', messages: [], lastSeq: 0,
};

function setupAutomationNavigation(initialThread: RuntimeThread | null, projectId: string | null = null,
  sidebar: Pick<Parameters<typeof useDesktopNavigation>[0], 'projects' | 'threadsByProjectId'> = {
    projects: [{ id: 'project', name: 'Project', createdAt: '', updatedAt: '' }], threadsByProjectId: new Map(),
  },
) {
  const getThread = vi.fn(async (id: string): Promise<RuntimeThread> => id === initialThread?.id ? initialThread : automationThread);
  const onError = vi.fn();
  const confirmDiscardProjectFile = vi.fn(async () => true);
  const createThread = vi.fn(async (): Promise<RuntimeThread> => ({ ...automationThread, id: 'created', featureId: undefined }));
  const sendTurn = vi.fn(async () => ({ turnId: 'turn-1' }));
  const reloadThreads = vi.fn(async () => []);
  const client = { getThread, createThread, sendTurn } as unknown as DesktopRuntimeClient;
  const hook = renderHook(() => {
    const [activeView, setActiveView] = useState<MainView>('chat');
    const [activeProjectId, setActiveProjectId] = useState(projectId);
    const [currentThread, setCurrentThread] = useState(initialThread);
    const [newThreadDraftId, setNewThreadDraftId] = useState<string | null>(null);
    const composer = useChatComposerSession(chatComposerTargetIdentity(currentThread?.id, activeProjectId, newThreadDraftId), client);
    const [activeTurnId, setActiveTurnId] = useState<string | null>(null);
    const terminalTurnIdsRef = useRef(new Set<string>());
    const navigation = useDesktopNavigation({
      activeView, setActiveView, activeProjectId, setActiveProjectId, currentThread, setCurrentThread, client,
      ...sidebar, confirmDiscardProjectFile, setProjects: vi.fn(), onError,
      onNewThreadProjectChange: composer.claimForProject,
      resolveNewChatDraftId: composer.resolveNewChatDraftId,
      setNewThreadDraftId,
      reloadThreads, resetProjectWorkspaceState: vi.fn(),
      resetNewThreadWorkspacePanels: vi.fn(), resetThreadWorkspacePanels: vi.fn(),
    });
    const actions = useChatTurnActions({
      activeProjectId, activeTurnId, client, composerKey: composer.composerKey, currentThread,
      draft: composer.draft, claimComposerForThread: (threadId) => {
        composer.claimForThread(threadId);
        setNewThreadDraftId(null);
      }, reloadThreads,
      setActiveTurnId, setCurrentThread, setDraft: composer.setDraft, setError: vi.fn(), terminalTurnIdsRef,
    });
    const starter = useChatStarterLocation({
      identity: composer.composerKey, draftLocation: composer.starterLocation, canCreateWorktree: Boolean(activeProjectId),
      hasThread: Boolean(currentThread), onSend: actions.sendInput,
    });
    return { navigation, activeView, currentThread, activeProjectId, newThreadDraftId, composer, actions, starter, setCurrentThread };
  });
  return { ...hook, getThread, createThread, sendTurn, reloadThreads, confirmDiscardProjectFile, onError };
}

it('starts a recent-mode chat in the last active project and keeps the previous project draft', async ({ onTestFinished }) => {
  localStorage.setItem(SIDEBAR_SORT_MODE_STORAGE_KEY, 'recent');
  onTestFinished(() => localStorage.removeItem(SIDEBAR_SORT_MODE_STORAGE_KEY));
  const current = { ...automationThread, featureId: undefined, id: 'newer', projectId: 'a', createdAt: '2026-12-05', updatedAt: '2026-12-05' };
  const resumed = { ...current, id: 'resumed', projectId: 'b', createdAt: '2026-10-01', updatedAt: '2026-12-08' };
  const archived = { ...current, id: 'archived', archived: true, updatedAt: '2026-12-09' };
  const { result } = setupAutomationNavigation(null, 'a', {
    projects: ['a', 'b'].map((id) => ({ id, name: id, createdAt: '', updatedAt: '' })),
    threadsByProjectId: new Map([['a', [current, archived]], ['b', [resumed]]]),
  });
  act(() => result.current.composer.setDraft('Keep this in project A'));
  await act(() => result.current.navigation.startCurrentThread());
  expect(result.current.activeProjectId).toBe('b');
  expect(result.current.composer.draft).toBe('');
  await act(() => result.current.navigation.startProjectThread('a'));
  expect(result.current.composer.draft).toBe('Keep this in project A');
});

it.each(['global', 'project', 'thread'])('opens an unsent app draft while retaining the source input (%s)', async (source) => {
  const projectId = source === 'project' ? 'project' : null;
  const original = source === 'thread' ? { ...automationThread, id: 'ordinary', featureId: undefined } : null;
  const { result, createThread, sendTurn, reloadThreads } = setupAutomationNavigation(original, projectId);
  act(() => result.current.composer.setDraft('Keep my unsent message'));
  const oldComposerKey = result.current.composer.composerKey;
  const oldAttachments = result.current.composer.attachmentStore;
  const plugin = { id: 'app-builder', name: '应用构建器' };
  const prompt = '创建一个对话汇总应用';
  await act(async () => {
    expect(await result.current.navigation.startGlobalThread(() => {
      return result.current.composer.initializeNewThreadDraft(null, `${pluginMentionText(plugin)} ${prompt}`);
    })).toBe(true);
  });
  expect(createThread).not.toHaveBeenCalled();
  expect(reloadThreads).not.toHaveBeenCalled();
  expect(result.current.activeView).toBe('chat');
  expect(result.current.activeProjectId).toBeNull();
  expect(result.current.currentThread).toBeNull();
  expect(result.current.composer.composerKey).not.toBe(oldComposerKey);
  expect(result.current.composer.draft).toBe(`${pluginMentionText(plugin)} ${prompt}`);
  expect(parsePluginMentions(result.current.composer.draft)).toEqual([expect.objectContaining({ pluginId: 'app-builder' })]);
  expect(sendTurn).not.toHaveBeenCalled();
  const appDraftId = result.current.newThreadDraftId;
  await act(async () => {
    if (original) await result.current.navigation.selectThread(original.id);
    else if (projectId) await result.current.navigation.startProjectThread(projectId);
    else await result.current.navigation.startGlobalThread();
  });
  expect(result.current.composer.draft).toBe('Keep my unsent message');
  expect(result.current.composer.attachmentStore).toBe(oldAttachments);
  // History can return to the unsent app without replacing the original draft.
  await act(() => result.current.navigation.startGlobalThread(() => appDraftId));
  expect(result.current.composer.draft).toBe(`${pluginMentionText(plugin)} ${prompt}`);
  expect(createThread).not.toHaveBeenCalled();
});

it('does not cycle through app templates after clearing the ordinary new chat', async () => {
  const { result } = setupAutomationNavigation(null);
  act(() => result.current.composer.setDraft('My own draft'));
  const openTemplate = (text: string) => result.current.navigation.startGlobalThread(() =>
    result.current.composer.initializeNewThreadDraft(null, text));
  await act(() => openTemplate('First template'));
  const first = result.current.newThreadDraftId;
  await act(() => openTemplate('Second template'));
  await act(() => result.current.navigation.startGlobalThread());
  expect(result.current.composer.draft).toBe('My own draft');
  act(() => result.current.composer.setDraft(''));
  await act(() => result.current.navigation.startGlobalThread());
  expect(result.current.composer.draft).toBe('');
  await act(() => result.current.navigation.startGlobalThread(() => first));
  expect(result.current.composer.draft).toBe('First template');
});

it('does not create or prefill an app chat when the workspace transition is cancelled', async () => {
  const { result, createThread, confirmDiscardProjectFile } = setupAutomationNavigation(null, 'project');
  confirmDiscardProjectFile.mockResolvedValueOnce(false);
  const prefill = vi.fn();
  await act(async () => expect(await result.current.navigation.startGlobalThread(prefill)).toBe(false));
  expect(createThread).not.toHaveBeenCalled();
  expect(prefill).not.toHaveBeenCalled();
  expect(result.current.activeProjectId).toBe('project');
});

it('creates the app conversation only on send, using the project and location selected after prefilling', async () => {
  const { result, createThread, sendTurn } = setupAutomationNavigation(null);
  act(() => result.current.composer.setDraft('Original projectless input'));
  await act(() => result.current.navigation.startProjectThread('project'));
  act(() => result.current.composer.setDraft('Original project input'));
  const draft = `${pluginMentionText({ id: 'app-builder', name: '应用构建器' })} 创建表格`;
  await act(() => result.current.navigation.startGlobalThread(() => {
    return result.current.composer.initializeNewThreadDraft(null, draft);
  }));
  const composerKey = result.current.composer.composerKey;
  await act(() => result.current.navigation.selectNewThreadProject('project'));
  expect(result.current.currentThread).toBeNull();
  expect(result.current.composer.draft).toBe(draft);
  expect(result.current.composer.composerKey).toBe(composerKey);
  expect(createThread).not.toHaveBeenCalled();
  expect(sendTurn).not.toHaveBeenCalled();

  await act(async () => expect(await result.current.actions.sendInput(undefined, { workspaceMode: 'worktree' })).toBe(true));
  expect(createThread).toHaveBeenCalledExactlyOnceWith({ projectId: 'project', workspaceMode: 'worktree' });
  expect(sendTurn).toHaveBeenCalledExactlyOnceWith('created', expect.objectContaining({ input: draft }));
  expect(result.current.currentThread?.id).toBe('created');
  expect(result.current.composer.composerKey).toBe(composerKey);
  expect(result.current.composer.draft).toBe('');
  await act(() => result.current.navigation.startProjectThread('project'));
  expect(result.current.composer.draft).toBe('Original project input');
  await act(() => result.current.navigation.startGlobalThread());
  expect(result.current.composer.draft).toBe('Original projectless input');
});

it('opens an isolated home draft for a worktree and binds the conversation when the first message is sent', async () => {
  const { result, createThread, sendTurn } = setupAutomationNavigation(null, 'project');
  const worktree: WorkspaceWorktree = {
    id: 'worktree_checkout', branch: 'feature', gitRoot: '/checkouts/feature', path: '/checkouts/feature', head: 'abc123', canRemove: true,
  };
  act(() => result.current.composer.setDraft('Keep the original project draft'));
  await act(() => result.current.navigation.changeView('settings'));
  await act(() => result.current.navigation.startProjectThread('project', () =>
    result.current.composer.initializeNewThreadDraft('project', '', worktree)));
  const worktreeDraftId = result.current.newThreadDraftId;
  expect(result.current.activeView).toBe('chat');
  expect(result.current.currentThread).toBeNull();
  expect(result.current.composer.draft).toBe('');
  expect(result.current.starter.selection.value).toBe(worktree);
  expect(createThread).not.toHaveBeenCalled();

  act(() => result.current.composer.setDraft('Use the selected checkout'));
  await act(() => result.current.navigation.startProjectThread('project'));
  expect(result.current.composer.draft).toBe('Keep the original project draft');
  expect(result.current.starter.selection.value).toBe('local');
  await act(() => result.current.navigation.startProjectThread('project', worktreeDraftId));
  await act(async () => expect(await result.current.starter.sendInput()).toBe(true));

  expect(createThread).toHaveBeenCalledExactlyOnceWith({ projectId: 'project', existingWorktreeId: worktree.id });
  expect(sendTurn).toHaveBeenCalledExactlyOnceWith('created', expect.objectContaining({ input: 'Use the selected checkout' }));
});

it('ignores a pending app draft navigation after another conversation is selected', async () => {
  const original = { ...automationThread, id: 'ordinary', featureId: undefined };
  const { result, createThread, confirmDiscardProjectFile } = setupAutomationNavigation(original);
  let finish!: (confirmed: boolean) => void;
  confirmDiscardProjectFile.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const prefill = vi.fn();
  let pending!: Promise<boolean>;
  act(() => { pending = result.current.navigation.startGlobalThread(prefill); });
  await act(() => result.current.navigation.selectThread(original.id));
  await act(async () => { finish(true); expect(await pending).toBe(false); });
  expect(prefill).not.toHaveBeenCalled();
  expect(createThread).not.toHaveBeenCalled();
  expect(result.current.currentThread?.id).toBe(original.id);
});

it.each(['loaded', 'failed'] as const)('commits the chat route only with its requested conversation: %s', async (outcome) => {
  const original = { ...automationThread, id: 'ordinary', featureId: undefined };
  const target = { ...original, id: 'another-chat' };
  const { result, getThread } = setupAutomationNavigation(original);
  await act(() => result.current.navigation.changeView('settings'));
  let finish!: (thread: RuntimeThread) => void;
  let fail!: (error: Error) => void;
  getThread.mockImplementationOnce(() => new Promise<RuntimeThread>((resolve, reject) => { finish = resolve; fail = reject; }));
  let pending!: Promise<boolean>;
  await act(async () => { pending = result.current.navigation.selectThreadInView(target.id, 'chat'); });
  expect(result.current.activeView).toBe('settings');
  expect(result.current.currentThread).toEqual(original);
  await act(async () => {
    if (outcome === 'loaded') {
      finish(target);
      expect(await pending).toBe(true);
    } else {
      fail(new Error('Unavailable'));
      await expect(pending).rejects.toThrow('Unavailable');
    }
  });
  expect(result.current.activeView).toBe(outcome === 'loaded' ? 'chat' : 'settings');
  expect(result.current.currentThread).toEqual(outcome === 'loaded' ? target : original);
});

it('moves the sidebar selection before loading and keeps drafts and failures with their owning chats', async () => {
  const original = { ...automationThread, id: 'original', featureId: undefined };
  const target = { ...original, id: 'target', projectId: 'project' };
  const { result, getThread, onError } = setupAutomationNavigation(original);
  act(() => result.current.composer.setDraft('unsent in original'));
  let rejectSlow!: (error: Error) => void;
  let finishTarget!: (thread: RuntimeThread) => void;
  getThread
    .mockImplementationOnce(() => new Promise((_, reject) => { rejectSlow = reject; }))
    .mockImplementationOnce(() => new Promise((resolve) => { finishTarget = resolve; }));
  let slow!: Promise<void>;
  let latest!: Promise<void>;
  await act(async () => { slow = result.current.navigation.selectThread('slow'); });
  expect(getThread).toHaveBeenCalledWith('slow');
  expect(result.current.navigation.pendingChatThreadId).toBe('slow');
  await act(async () => { latest = result.current.navigation.selectThread(target.id); });
  expect(getThread).toHaveBeenLastCalledWith(target.id);
  expect(result.current.navigation.pendingChatThreadId).toBe(target.id);
  await act(async () => { rejectSlow(new Error('Failed to open slow chat')); await slow; });
  expect(onError).not.toHaveBeenCalled();
  expect(result.current.navigation.pendingChatThreadId).toBe(target.id);
  expect(result.current.currentThread).toEqual(original);
  expect(result.current.composer.draft).toBe('unsent in original');

  await act(async () => { finishTarget(target); await latest; });
  expect(result.current.navigation.pendingChatThreadId).toBeNull();
  expect(result.current.currentThread).toEqual(target);
  expect(result.current.activeProjectId).toBe(target.projectId);
  expect(result.current.composer.draft).toBe('');
  getThread.mockRejectedValueOnce(new Error('Unavailable'));
  await act(() => result.current.navigation.selectThread(original.id));
  expect(onError).toHaveBeenCalledExactlyOnceWith('Unavailable');
  expect(result.current.navigation.pendingChatThreadId).toBeNull();
  expect(result.current.currentThread).toEqual(target);
  await act(() => result.current.navigation.selectThread(original.id));
  expect(result.current.composer.draft).toBe('unsent in original');
});

it('lets a search hit in the current chat supersede a slow result without reloading the workspace', async () => {
  const visible = { ...automationThread, id: 'visible', featureId: undefined };
  const { result, getThread, confirmDiscardProjectFile } = setupAutomationNavigation(visible);
  let finish!: (thread: RuntimeThread) => void;
  getThread.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  let pending!: Promise<void>;
  await act(async () => { pending = result.current.navigation.selectSearchThread('slow', { query: 'old' }); });
  const match = { query: 'selected', messageId: 'target' };
  await act(() => result.current.navigation.selectSearchThread(visible.id, match));
  expect(result.current.navigation.pendingChatThreadId).toBeNull();
  await act(async () => { finish({ ...visible, id: 'slow' }); await pending; });
  expect(getThread).toHaveBeenCalledExactlyOnceWith('slow');
  expect(confirmDiscardProjectFile).toHaveBeenCalledOnce();
  expect(result.current.currentThread?.id).toBe(visible.id);
  expect(result.current.navigation.findInChatRequest).toMatchObject({ threadId: visible.id, match });
});

it('打开助理的请求迟到时，不覆盖后来选中的普通对话', async () => {
  const original = { ...automationThread, id: 'ordinary', featureId: undefined };
  const other = { ...original, id: 'other' };
  const { result, getThread } = setupAutomationNavigation(original);
  let resolveDestination!: (id: string) => void;
  const destination = new Promise<string>((resolve) => { resolveDestination = resolve; });
  const openAssistant = vi.fn(() => destination);
  let pending!: Promise<boolean>;
  act(() => { pending = result.current.navigation.selectThreadInView(openAssistant, 'chat'); });
  await waitFor(() => expect(openAssistant).toHaveBeenCalledOnce());
  getThread.mockResolvedValueOnce(other);
  await act(() => result.current.navigation.selectThreadInView('other', 'chat'));
  await act(async () => { resolveDestination('assistant-thread'); expect(await pending).toBe(false); });
  expect(result.current.currentThread).toEqual(other);
  expect(getThread).toHaveBeenCalledExactlyOnceWith('other');
});

it('从自动化返回首页时恢复助理对话及其未发送草稿', async () => {
  const assistant = { ...automationThread, id: 'assistant', featureId: 'assistants' };
  const { result } = setupAutomationNavigation(assistant);
  act(() => result.current.composer.setDraft('未发送的助理消息'));
  await act(() => result.current.navigation.changeView('automation'));
  await act(() => result.current.navigation.selectThreadInView(automationThread.id, 'automation'));
  await act(() => result.current.navigation.changeView('chat'));
  expect(result.current.currentThread).toEqual(assistant);
  expect(result.current.composer.draft).toBe('未发送的助理消息');
});

it.each([
  { existing: false, projectId: null, viaSettings: false },
  { existing: false, projectId: 'project', viaSettings: false },
  { existing: true, projectId: null, viaSettings: false },
  { existing: true, projectId: 'project', viaSettings: true },
])('离开功能会话后恢复原聊天与草稿：%j', async ({ existing, projectId, viaSettings }) => {
  const original = existing
    ? { ...automationThread, id: 'ordinary', featureId: undefined, projectId: projectId ?? undefined }
    : null;
  const { result } = setupAutomationNavigation(original, projectId);
  act(() => result.current.composer.setDraft('Unsent chat draft'));
  const composerKey = result.current.composer.composerKey;

  // Re-entering must preserve the destination, rather than adopting the last
  // setup conversation or its draft on the second visit.
  for (let visit = 0; visit < 2; visit += 1) {
    await act(() => result.current.navigation.changeView('automation'));
    await act(() => result.current.navigation.selectThreadInView(automationThread.id, 'automation'));
    expect(result.current.currentThread?.id).toBe(automationThread.id);
    expect(result.current.activeProjectId).toBeNull();
    act(() => result.current.composer.setDraft('Automation draft'));
    if (viaSettings) {
      await act(() => result.current.navigation.changeView('settings'));
      await act(() => result.current.navigation.returnFromSettings());
      expect(result.current.activeView).toBe('automation');
    }
    await act(() => result.current.navigation.changeView('chat'));

    expect(result.current.activeView).toBe('chat');
    expect(result.current.currentThread).toEqual(original);
    expect(result.current.activeProjectId).toBe(projectId);
    expect(result.current.composer.draft).toBe('Unsent chat draft');
    expect(result.current.composer.composerKey).toBe(composerKey);
  }
});

it.each(['confirmation', 'fetch', 'unmounted'] as const)(
  'ignores an automation selection that finishes after leaving during %s', async (stage) => {
    const original = { ...automationThread, id: 'ordinary', featureId: undefined };
    const { result, getThread, confirmDiscardProjectFile } = setupAutomationNavigation(original);
    await act(() => result.current.navigation.changeView('automation'));
    const openConversation = result.current.navigation.selectThreadInView;
    let finish!: () => void;
    if (stage === 'confirmation') {
      confirmDiscardProjectFile.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(true); }));
    } else if (stage === 'fetch') {
      getThread.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(automationThread); }));
    }
    let pending!: Promise<boolean>;
    if (stage !== 'unmounted') {
      await act(async () => {
        pending = openConversation(automationThread.id, 'automation');
        await Promise.resolve();
      });
    }
    // SSE updates can still arrive before the setup conversation takes over.
    const updated = { ...original, title: 'Latest title', lastSeq: 2 };
    act(() => result.current.setCurrentThread(updated));
    await act(() => result.current.navigation.changeView('chat'));
    await act(async () => {
      if (stage === 'unmounted') pending = openConversation(automationThread.id, 'automation');
      else finish();
      expect(await pending).toBe(false);
    });
    expect(result.current.activeView).toBe('chat');
    expect(result.current.currentThread).toEqual(updated);
  },
);

it('keeps the automation workspace when discarding its file changes is cancelled', async () => {
  const { result, confirmDiscardProjectFile } = setupAutomationNavigation(null);
  await act(() => result.current.navigation.changeView('automation'));
  await act(() => result.current.navigation.selectThreadInView(automationThread.id, 'automation'));
  confirmDiscardProjectFile.mockResolvedValueOnce(false);
  await act(() => result.current.navigation.changeView('chat'));
  expect(result.current.activeView).toBe('automation');
  expect(result.current.currentThread?.id).toBe(automationThread.id);
  await act(() => result.current.navigation.changeView('chat'));
  expect(result.current.activeView).toBe('chat');
  expect(result.current.currentThread).toBeNull();
});

it.each(['updated', 'deleted', 'unavailable'] as const)('revalidates the original chat after automation: %s', async (state) => {
  const original = { ...automationThread, id: 'ordinary', featureId: undefined };
  const { result, getThread } = setupAutomationNavigation(original);
  await act(() => result.current.navigation.changeView('automation'));
  await act(() => result.current.navigation.selectThreadInView(automationThread.id, 'automation'));
  const updated = { ...original, lastSeq: 20, title: 'Updated while away' };
  if (state === 'updated') getThread.mockResolvedValueOnce(updated);
  else getThread.mockRejectedValueOnce(new RuntimeClientError(state === 'deleted' ? 'thread_not_found' : 'INTERNAL', 'Lookup failed'));
  await act(async () => {
    const returning = result.current.navigation.changeView('chat');
    if (state === 'unavailable') await expect(returning).rejects.toThrow('Lookup failed');
    else await returning;
  });
  expect(getThread).toHaveBeenLastCalledWith(original.id);
  expect(result.current.activeView).toBe(state === 'unavailable' ? 'automation' : 'chat');
  expect(result.current.currentThread).toEqual(state === 'updated' ? updated : state === 'deleted' ? null : automationThread);
});

it('does not let a late chat restoration replace a newer navigation', async () => {
  const original = { ...automationThread, id: 'ordinary', featureId: undefined };
  const { result, getThread } = setupAutomationNavigation(original);
  await act(() => result.current.navigation.changeView('automation'));
  await act(() => result.current.navigation.selectThreadInView(automationThread.id, 'automation'));
  let finish!: (thread: RuntimeThread) => void;
  getThread.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  let returning!: Promise<void>;
  await act(async () => {
    returning = result.current.navigation.changeView('chat');
    await Promise.resolve();
  });
  await act(() => result.current.navigation.startGlobalThread());
  await act(async () => { finish(original); await returning; });
  expect(result.current.currentThread).toBeNull();
  expect(result.current.activeView).toBe('chat');
});

it.each([
  { navigateAway: false, fromSidebar: false },
  { navigateAway: true, fromSidebar: false },
  { navigateAway: false, fromSidebar: true },
  { navigateAway: true, fromSidebar: true },
])('opens a fork in its original project; navigateAway=$navigateAway, fromSidebar=$fromSidebar', async ({ navigateAway, fromSidebar }) => {
  const source: RuntimeThread = { id: 'source', projectId: 'original', title: 'Source', createdAt: '', updatedAt: '',
    archived: false, messageCount: 0, lastMessagePreview: '', messages: [], lastSeq: 0 };
  const forked = { ...source, id: 'forked', workspaceId: 'worktree' };
  const other = { ...source, id: 'other' };
  const project: WorkspaceProject = { id: 'original', name: 'Original', createdAt: '', updatedAt: '' };
  const resetProjectWorkspaceState = vi.fn();
  const listProjects = vi.fn();
  let finish!: (thread: RuntimeThread) => void;
  const forkThread = vi.fn(() => new Promise<RuntimeThread>((resolve) => { finish = resolve; }));
  const reloadThreads = vi.fn(async () => [source, forked]);
  const { result } = renderHook(() => {
    const [currentThread, setCurrentThread] = useState<RuntimeThread | null>(source);
    const [activeProjectId, setActiveProjectId] = useState<string | null>(source.projectId!);
    const [projects, setProjects] = useState<WorkspaceProject[]>([project]);
    const navigation = useDesktopNavigation({
      activeProjectId, setActiveProjectId, currentThread, setCurrentThread, projects, setProjects, activeView: 'chat', setActiveView: vi.fn(),
      client: { forkThread, getThread: async () => other, listProjects } as unknown as DesktopRuntimeClient,
      confirmDiscardProjectFile: async () => true, onError: vi.fn(), threadsByProjectId: new Map(), reloadThreads,
      resetProjectWorkspaceState, resetNewThreadWorkspacePanels: vi.fn(), resetThreadWorkspacePanels: vi.fn(),
    });
    return { navigation, currentThread, activeProjectId, projects };
  });
  let pending!: Promise<void>;
  await act(async () => {
    pending = fromSidebar
      ? result.current.navigation.forkThreadFromId('unselected-thread', { messageId: 'answer', target: 'worktree' })
      : result.current.navigation.forkThread({ messageId: 'answer', target: 'worktree' });
    await Promise.resolve();
  });
  if (navigateAway) await act(() => result.current.navigation.selectThread(other.id));
  await act(async () => { finish(forked); await pending; });
  expect(forkThread).toHaveBeenCalledWith(fromSidebar ? 'unselected-thread' : source.id, { messageId: 'answer', target: 'worktree' });
  expect(reloadThreads).toHaveBeenCalledTimes(1);
  expect(result.current.projects).toEqual([project]);
  expect(listProjects).not.toHaveBeenCalled();
  expect(resetProjectWorkspaceState).toHaveBeenCalledTimes(navigateAway ? 0 : 1);
  expect(result.current.currentThread?.id).toBe(navigateAway ? other.id : forked.id);
  expect(result.current.activeProjectId).toBe(project.id);
  if (!navigateAway) {
    await act(() => result.current.navigation.selectThread(other.id));
    expect(resetProjectWorkspaceState).toHaveBeenCalledTimes(2);
    expect(result.current.currentThread?.workspaceId).toBeUndefined();
  }
});

it('changes a new chat project without opening a conversation or losing its draft and composer session', async () => {
  const getThread = vi.fn();
  const resetProjectWorkspaceState = vi.fn();
  const confirmDiscardProjectFile = vi.fn().mockResolvedValue(true);
  const projects: WorkspaceProject[] = ['project_a', 'project_b'].map((id) => ({
    id, name: id, path: `/work/${id}`, createdAt: '', updatedAt: '',
  }));
  const { result } = renderHook(() => {
    const [activeProjectId, setActiveProjectId] = useState<string | null>('project_a');
    const composer = useChatComposerSession(chatComposerTargetIdentity(null, activeProjectId), {} as DesktopRuntimeClient);
    const navigation = useDesktopNavigation({
      activeProjectId, setActiveProjectId, currentThread: null, setCurrentThread: vi.fn(),
      projects, setProjects: vi.fn(), activeView: 'chat', setActiveView: vi.fn(),
      client: { getThread } as unknown as DesktopRuntimeClient,
      confirmDiscardProjectFile, onError: vi.fn(), threadsByProjectId: new Map(),
      reloadThreads: async () => [], resetProjectWorkspaceState,
      resetNewThreadWorkspacePanels: vi.fn(), resetThreadWorkspacePanels: vi.fn(),
      onNewThreadProjectChange: composer.claimForProject,
    });
    return { activeProjectId, composer, navigation };
  });
  act(() => result.current.composer.setDraft('Keep this unsent message'));
  const composerKey = result.current.composer.composerKey;

  // Cancelling an unsaved-file prompt must leave both the workspace and draft intact.
  confirmDiscardProjectFile.mockResolvedValueOnce(false);
  await act(() => result.current.navigation.selectNewThreadProject('project_b'));
  expect(result.current.activeProjectId).toBe('project_a');
  expect(resetProjectWorkspaceState).not.toHaveBeenCalled();

  for (const projectId of ['project_b', null, 'project_a']) {
    await act(() => result.current.navigation.selectNewThreadProject(projectId));
    expect(result.current.activeProjectId).toBe(projectId);
    expect(result.current.composer.draft).toBe('Keep this unsent message');
    expect(result.current.composer.composerKey).toBe(composerKey);
  }
  expect(getThread).not.toHaveBeenCalled();
  expect(resetProjectWorkspaceState).toHaveBeenCalledTimes(3);
  await act(() => result.current.navigation.selectNewThreadProject('removed-project'));
  expect(result.current.activeProjectId).toBe('project_a');
  expect(confirmDiscardProjectFile).toHaveBeenCalledTimes(4);
});

it('restores independent project folds after reload without navigating away from the current workspace', () => {
  const currentThread: RuntimeThread = {
    id: 'thread_a', projectId: 'project_a', title: 'Current conversation',
    createdAt: '', updatedAt: '', archived: false, messageCount: 0,
    lastMessagePreview: '', messages: [], lastSeq: 0,
  };
  const otherThread = { ...currentThread, id: 'thread_b', projectId: 'project_b' };
  const projects: WorkspaceProject[] = ['project_a', 'project_b'].map((id) => ({
    id, name: id, createdAt: '', updatedAt: '',
  }));
  const getThread = vi.fn(async () => otherThread);
  const confirmDiscardProjectFile = vi.fn(async () => true);
  const resetProjectWorkspaceState = vi.fn();
  const mountNavigation = (initialProjects = projects) => renderHook((availableProjects) => {
    const [activeProjectId, setActiveProjectId] = useState<string | null>('project_a');
    const [thread, setCurrentThread] = useState<RuntimeThread | null>(currentThread);
    const navigation = useDesktopNavigation({
      activeProjectId, setActiveProjectId, currentThread: thread, setCurrentThread,
      projects: availableProjects, setProjects: vi.fn(), activeView: 'chat', setActiveView: vi.fn(),
      client: { getThread } as unknown as DesktopRuntimeClient,
      confirmDiscardProjectFile, onError: vi.fn(),
      threadsByProjectId: new Map([['project_a', [currentThread]], ['project_b', [otherThread]]]),
      reloadThreads: async () => [], resetProjectWorkspaceState,
      resetNewThreadWorkspacePanels: vi.fn(), resetThreadWorkspacePanels: vi.fn(),
    });
    return { navigation, activeProjectId, thread };
  }, { initialProps: initialProjects });
  const { result, unmount } = mountNavigation();

  act(() => result.current.navigation.expandProject('project_a'));
  for (const project of projects) {
    act(() => result.current.navigation.toggleProjectCollapsed(project.id));
    expect(result.current.navigation.collapsedProjectIds.has(project.id)).toBe(true);
    expect(result.current.navigation.forceExpandedProjectIds.has(project.id)).toBe(false);
  }
  act(() => result.current.navigation.toggleProjectCollapsed('project_b'));
  expect(result.current.navigation.collapsedProjectIds).toEqual(new Set(['project_a']));
  expect(result.current.activeProjectId).toBe('project_a');
  expect(result.current.thread).toBe(currentThread);
  expect(getThread).not.toHaveBeenCalled();
  expect(confirmDiscardProjectFile).not.toHaveBeenCalled();
  expect(resetProjectWorkspaceState).not.toHaveBeenCalled();

  unmount();
  const restored = mountNavigation([]);
  restored.rerender(projects);
  expect(restored.result.current.navigation.collapsedProjectIds).toEqual(new Set(['project_a']));
  expect(restored.result.current.thread).toBe(currentThread);

  act(() => restored.result.current.navigation.expandProject('project_a'));
  restored.unmount();
  expect(mountNavigation().result.current.navigation.collapsedProjectIds.size).toBe(0);
});

it.each([false, true])('starts a new chat from a restored thread when its project exists: %s', async (projectExists) => {
  const oldThread: RuntimeThread = {
    id: 'thread_old', projectId: 'project_old', title: 'Old conversation',
    createdAt: '2026-07-01T00:00:00.000Z', updatedAt: '2026-07-01T00:00:00.000Z',
    archived: false, messageCount: 0, lastMessagePreview: '', messages: [], lastSeq: 0,
  };
  const project: WorkspaceProject = {
    id: 'project_old', name: 'Project', createdAt: oldThread.createdAt, updatedAt: oldThread.updatedAt,
  };
  const resetPanels = vi.fn();
  const resetProject = vi.fn();
  const { result } = renderHook(() => {
    const [activeProjectId, setActiveProjectId] = useState<string | null>(oldThread.projectId!);
    const [currentThread, setCurrentThread] = useState<RuntimeThread | null>(oldThread);
    const [activeView, setActiveView] = useState<MainView>('settings');
    const [projects, setProjects] = useState(projectExists ? [project] : []);
    const navigation = useDesktopNavigation({
      activeProjectId, setActiveProjectId, currentThread, setCurrentThread, projects, setProjects, activeView, setActiveView,
      client: {} as DesktopRuntimeClient,
      confirmDiscardProjectFile: async () => true,
      onError: vi.fn(), threadsByProjectId: new Map(), reloadThreads: async () => [],
      resetNewThreadWorkspacePanels: resetPanels,
      resetProjectWorkspaceState: resetProject,
      resetThreadWorkspacePanels: vi.fn(),
    });
    return { navigation, activeProjectId, currentThread, activeView };
  });

  await act(() => result.current.navigation.startCurrentThread());

  const newProjectId = projectExists ? project.id : null;
  expect(result.current.activeProjectId).toBe(newProjectId);
  expect(result.current.currentThread).toBeNull();
  expect(result.current.activeView).toBe('chat');
  expect(resetPanels).not.toHaveBeenCalled();
  expect(resetProject).toHaveBeenCalledTimes(projectExists ? 0 : 1);
  expect(oldThread.projectId).toBe('project_old');
});

it.each([
  { entry: 'global', projectId: null },
  { entry: 'project', projectId: 'project_a' },
  { entry: 'current', projectId: null },
  { entry: 'current', projectId: 'project_a' },
] as const)('restores the draft and its browser sessions via $entry ($projectId)', async ({ entry, projectId }) => {
  const otherThread: RuntimeThread = {
    id: 'thread_other', projectId: projectId ?? undefined, title: 'Other conversation',
    createdAt: '', updatedAt: '', archived: false, messageCount: 0,
    lastMessagePreview: '', messages: [], lastSeq: 0,
  };
  const client = { getThread: vi.fn(async () => otherThread) } as unknown as DesktopRuntimeClient;
  const project: WorkspaceProject = { id: 'project_a', name: 'Project', createdAt: '', updatedAt: '' };
  const tab = { id: 'browser-draft', title: 'Draft page', url: 'https://example.com/' };
  const browser = createBrowserPanel(tab.id, tab.url);
  const draft = `Inspect ${browserTabMentionText(tab)}`;
  const { result } = renderHook(() => {
    const [activeProjectId, setActiveProjectId] = useState<string | null>(projectId);
    const [currentThread, setCurrentThread] = useState<RuntimeThread | null>(null);
    const identity = chatComposerTargetIdentity(currentThread?.id, activeProjectId);
    const composer = useChatComposerSession(identity, client);
    const panels = useDesktopWorkspacePanelSession(identity);
    const navigation = useDesktopNavigation({
      activeProjectId, setActiveProjectId, currentThread, setCurrentThread, client,
      projects: [project], setProjects: vi.fn(), activeView: 'chat', setActiveView: vi.fn(),
      confirmDiscardProjectFile: async () => true,
      onError: vi.fn(), threadsByProjectId: new Map(), reloadThreads: async () => [],
      resetProjectWorkspaceState: vi.fn(), resetThreadWorkspacePanels: vi.fn(),
      resetNewThreadWorkspacePanels: (id) => panels.resetForIdentity(chatComposerTargetIdentity(null, id)),
    });
    return { composer, panels, navigation, identity };
  });
  act(() => {
    result.current.composer.setDraft(draft);
    result.current.panels.setSidePanelSlot((slot) => addPanelToSlotState(slot, browser));
    result.current.panels.setSidePanelExpanded(true);
  });
  const originalKey = result.current.composer.composerKey;
  await act(() => result.current.navigation.selectThread(otherThread.id));
  expect(result.current.composer.draft).toBe('');

  await act(async () => {
    if (entry === 'global') await result.current.navigation.startGlobalThread();
    else if (entry === 'project') await result.current.navigation.startProjectThread(projectId!);
    else await result.current.navigation.startCurrentThread();
  });

  expect(result.current.composer.composerKey).toBe(originalKey);
  expect(result.current.composer.draft).toBe(draft);
  expect(desktopWorkspaceBrowserPanelInstances(result.current.panels.layouts, result.current.identity, {
    bottomVisible: false, sideVisible: true,
  })).toEqual([{ active: true, panel: browser, placement: 'side', targetIdentity: result.current.identity }]);
});
