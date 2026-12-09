// @vitest-environment happy-dom
import type { RuntimeThreadSummary, WorkspaceProject } from '@setsuna-desktop/contracts';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { type ComponentProps, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentSidebar } from '../../../../src/app/sidebar/AgentSidebar.js';
import { useSidebarThreadNavigation } from '../../../../src/app/controller/useSidebarThreadNavigation.js';
import { SidebarOrderProvider, useSidebarOrder } from '../../../../src/app/sidebar/SidebarOrderProvider.js';
import { SIDEBAR_ORDER_STORAGE_KEY, parseSidebarOrders } from '../../../../src/app/sidebar/sidebarOrder.js';
import { ToastProvider } from '../../../../src/app/providers/ToastProvider.js';
import { readThreadReferenceDrag } from '../../../../src/shared/lib/threadReferenceDrag.js';

afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });

const projects: WorkspaceProject[] = ['a', 'b', 'c'].map((id) => ({
  id, name: `Project ${id}`, path: `/workspace/${id}`, createdAt: '', updatedAt: '',
}));
const chat = (id: string, projectId?: string): RuntimeThreadSummary => ({
  id, projectId, title: `Chat ${id}`, createdAt: '', updatedAt: '', archived: false,
  messageCount: 0, lastMessagePreview: '',
});
const projectChats = Array.from({ length: 6 }, (_, i) => chat(`a${i + 1}`, 'a'));

function fixture(overrides: Partial<ComponentProps<typeof AgentSidebar>> = {}) {
  const noop = vi.fn();
  const props: ComponentProps<typeof AgentSidebar> = {
    activeProjectId: null, activeView: 'chat', collapsedProjectIds: new Set(), forceExpandedProjectIds: new Set(),
    globalThreads: ['g1', 'g2', 'p1', 'p2'].map((id) => chat(id)),
    pinnedThreads: [chat('p1'), chat('p2')], pinnedThreadIds: new Set(['p1', 'p2']),
    pinnedProjects: [], pinnedProjectIds: new Set(), onToggleProjectPin: noop,
    projects, projectActionMenuId: null, projectsCollapsed: false,
    sessionsCollapsed: false, threadActionMenuId: null,
    threadsByProjectId: new Map([['a', projectChats], ['b', [chat('b1', 'b'), chat('b2', 'b')]]]),
    width: 240, minWidth: 180, maxWidth: 420,
    onArchiveThread: noop, onArchiveProject: noop, onCreateCurrentThread: noop, onCreateGlobalThread: noop,
    onCreateProjectThread: noop, onOpenDesign: noop, onCloseMenus: noop,
    onEditProject: noop, onRemoveProject: noop, onResizeStep: noop,
    onResizeStart: noop, onCreateProject: noop, onToggleProjectCollapsed: noop, onSelectThread: noop,
    onToggleProjectActions: noop, onToggleProjectsCollapsed: noop,
    onToggleSessionsCollapsed: noop, onToggleThreadActions: noop, onToggleThreadPin: noop,
    onOpenThreadInNewWindow: noop, onRenameThread: noop,
    threadMenu: { canFork: false, canCreateWorktree: false, apps: [], fork: async () => undefined,
      openWith: async () => undefined, deleteThread: async () => undefined, exportThread: async () => undefined, close: noop },
    ...overrides,
  };
  return { ...render(<ToastProvider><AgentSidebar {...props} /></ToastProvider>), props, noop };
}

function transfer() {
  const values = new Map<string, string>();
  return {
    get types() { return [...values.keys()]; },
    setData: (type: string, value: string) => values.set(type, value),
    getData: (type: string) => values.get(type) ?? '',
    setDragImage: vi.fn(), effectAllowed: 'none', dropEffect: 'none',
  } as unknown as DataTransfer;
}

function drag(type: string, node: HTMLElement, dataTransfer: DataTransfer, clientY = -1) {
  // happy-dom omits mouse coordinates from DragEvent; supply the native event shape.
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  return fireEvent(node, event);
}
const button = (name: string) => screen.getByRole('button', { name });
const saved = () => parseSidebarOrders(localStorage.getItem(SIDEBAR_ORDER_STORAGE_KEY));

it('restores activity sorting across projects and pins, follows new activity, and preserves manual order', async () => {
  const resumed = { ...chat('resumed', 'a'), createdAt: '2026-10-01', updatedAt: '2026-12-08' };
  const global = { ...chat('global'), createdAt: '2026-12-06', updatedAt: '2026-12-06' };
  const pinned = { ...chat('pinned', 'b'), createdAt: '2026-11-01', updatedAt: '2026-12-01' };
  const newChat = vi.fn();
  const overrides = {
    globalThreads: [global], threadsByProjectId: new Map([['a', [resumed]], ['b', [pinned]]]),
    pinnedThreads: [pinned], pinnedThreadIds: new Set([pinned.id]),
    pinnedProjects: [projects[0]!], pinnedProjectIds: new Set(['a']), collapsedProjectIds: new Set(['a']),
    onCreateCurrentThread: newChat,
  };
  const manualOrder = { pinned: ['project:a', 'thread:pinned'] };
  localStorage.setItem(SIDEBAR_ORDER_STORAGE_KEY, JSON.stringify(manualOrder));
  let view = fixture(overrides);
  const chooseSort = async (name: string) => {
    fireEvent.keyDown(button('排序方式'), { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name }));
  };
  const openThread = vi.fn(async (_id: string) => undefined);
  const navigation = renderHook((currentThreadId: string | null) => useSidebarThreadNavigation({
    currentThreadId, onOpenThread: openThread, onError: vi.fn(),
  }), { initialProps: null as string | null });
  const nextFrom = async (id: string | null) => {
    openThread.mockClear();
    navigation.rerender(id);
    await act(async () => navigation.result.current.goNext());
    return openThread.mock.calls[0]?.[0];
  };

  await chooseSort('按最近工作时间');
  view.unmount();
  view = fixture(overrides);
  expect(await nextFrom(null)).toBe(pinned.id);
  expect(await nextFrom(pinned.id)).toBe(resumed.id);
  expect(await nextFrom(resumed.id)).toBe(global.id);

  view.rerender(<ToastProvider><AgentSidebar {...view.props} globalThreads={[{ ...global, updatedAt: '2026-12-09' }]} /></ToastProvider>);
  expect(await nextFrom(pinned.id)).toBe(global.id);
  fireEvent.click(button('新建对话'));
  expect(newChat).toHaveBeenCalledOnce();
  const data = transfer();
  drag('dragstart', button(resumed.title), data);
  drag('drop', button(global.title), data);
  drag('dragend', button(resumed.title), data);
  expect(data.effectAllowed).toBe('copy');
  expect(readThreadReferenceDrag(data)?.id).toBe(resumed.id);

  await chooseSort('按项目');
  expect(await nextFrom(null)).toBe(pinned.id);
  expect(saved()).toEqual(manualOrder);
});

it('commits project order only on drop without opening or collapsing a project', () => {
  const view = fixture();
  const data = transfer();
  drag('dragstart', button('Project c'), data);
  drag('dragover', button('Project a'), data);
  expect(saved()).toEqual({});
  // The moving source placeholder retains the last valid insertion position.
  drag('dragover', button('Project c'), data);
  drag('drop', button('Project c'), data);
  expect(saved()).toEqual({ projects: ['c', 'a', 'b'] });
  expect(view.noop).not.toHaveBeenCalled();
  expect(projects.map((project) => project.id)).toEqual(['a', 'b', 'c']);
});

it('orders each chat group independently, keeps hidden chats, and preserves the conversation reference payload', () => {
  const view = fixture();
  for (const [source, target] of [['a5', 'a1'], ['g2', 'g1'], ['p2', 'p1']]) {
    const data = transfer();
    drag('dragstart', button(`Chat ${source}`), data);
    expect(data.effectAllowed).toBe('copyMove');
    expect(readThreadReferenceDrag(data)).toEqual({ id: source, title: `Chat ${source}` });
    drag('dragover', button(`Chat ${target}`), data);
    drag('drop', button(`Chat ${source}`), data);
    drag('dragend', button(`Chat ${source}`), data);
  }
  expect(saved()).toEqual({
    'threads:project:a': ['a5', 'a1', 'a2', 'a3', 'a4', 'a6'],
    'threads:global': ['g2', 'g1'], pinned: ['thread:p2', 'thread:p1'],
  });
  expect(projectChats.every((thread) => thread.projectId === 'a')).toBe(true);
  expect(view.noop).not.toHaveBeenCalled();
});

it('reorders pinned projects and chats together, restores the mixed order, and keeps child chats in their project', () => {
  const overrides = { pinnedProjects: [projects[0]!], pinnedProjectIds: new Set(['a']) };
  let view = fixture(overrides);
  const move = (source: string, target: string, after = false) => {
    const data = transfer();
    drag('dragstart', button(source), data);
    drag('dragover', button(target), data, after ? 1 : -1);
    drag('drop', button(target), data, after ? 1 : -1);
    drag('dragend', button(source), data);
    return data;
  };
  move('Project a', 'Chat p1');
  expect(saved().pinned).toEqual(['project:a', 'thread:p1', 'thread:p2']);
  const reference = move('Chat p2', 'Project a');
  expect(readThreadReferenceDrag(reference)).toEqual({ id: 'p2', title: 'Chat p2' });
  expect(saved().pinned).toEqual(['thread:p2', 'project:a', 'thread:p1']);
  expect(view.noop).not.toHaveBeenCalled();

  view.unmount();
  view = fixture(overrides);
  move('Chat p2', 'Chat p1', true);
  expect(saved().pinned).toEqual(['project:a', 'thread:p1', 'thread:p2']);
  // A child's drag belongs to its own list, even inside a pinned project.
  move('Chat a1', 'Chat p1');
  expect(saved()).toEqual({ pinned: ['project:a', 'thread:p1', 'thread:p2'] });
  move('Chat a5', 'Chat a1');
  expect(saved()['threads:project:a']).toEqual(['a5', 'a1', 'a2', 'a3', 'a4', 'a6']);
  fireEvent.click(button('Chat a1'));
  expect(view.noop).toHaveBeenCalledExactlyOnceWith('a1');
  expect(projectChats.every((thread) => thread.projectId === 'a')).toBe(true);
});

it('keeps the previous pinned-chat order on the first mixed drag and distinguishes project and chat identities', () => {
  localStorage.setItem(SIDEBAR_ORDER_STORAGE_KEY, JSON.stringify({ 'threads:pinned': ['p2', 'a', 'p1'] }));
  fixture({
    pinnedProjects: [projects[0]!], pinnedProjectIds: new Set(['a']),
    pinnedThreads: [chat('a'), chat('p1'), chat('p2')], pinnedThreadIds: new Set(['a', 'p1', 'p2']),
  });
  const data = transfer();
  drag('dragstart', button('Project a'), data);
  drag('dragover', button('Chat a'), data);
  drag('drop', button('Chat a'), data);
  expect(saved()).toEqual({
    'threads:pinned': ['p2', 'a', 'p1'],
    pinned: ['thread:p2', 'project:a', 'thread:a', 'thread:p1'],
  });
});

it('rejects cross-group and external drops, and leaves order untouched after cancellation or a stale drag', () => {
  fixture();
  const data = transfer();
  drag('dragstart', button('Chat a1'), data);
  expect(drag('dragover', button('Chat b1'), data)).toBe(true);
  drag('drop', button('Chat b1'), data);
  expect(saved()).toEqual({});
  drag('dragend', button('Chat a1'), data);

  drag('dragstart', button('Chat a1'), data);
  drag('dragover', button('Chat a5'), data, 1);
  fireEvent.keyDown(window, { key: 'Escape' });
  drag('drop', button('Chat a5'), data, 1);
  expect(saved()).toEqual({});

  const external = transfer();
  external.setData('text/plain', 'a5');
  drag('drop', button('Chat a1'), external);
  expect(saved()).toEqual({});

  drag('dragstart', button('Project a'), data);
  const remote = { projects: ['c', 'b', 'a'] };
  act(() => {
    localStorage.setItem(SIDEBAR_ORDER_STORAGE_KEY, JSON.stringify(remote));
    window.dispatchEvent(new StorageEvent('storage', { key: SIDEBAR_ORDER_STORAGE_KEY }));
  });
  drag('drop', button('Project b'), data, 1);
  expect(saved()).toEqual(remote);
});

function OrderWrapper({ children }: { children: ReactNode }) {
  return <ToastProvider><SidebarOrderProvider>{children}</SidebarOrderProvider></ToastProvider>;
}

it('restores preferences and synchronizes other windows without overwriting changes to another group', () => {
  localStorage.setItem(SIDEBAR_ORDER_STORAGE_KEY, JSON.stringify({ projects: ['b', 'c', 'a'] }));
  const view = renderHook(() => useSidebarOrder('projects', projects), { wrapper: OrderWrapper });
  expect(view.result.current.items.map((project) => project.id)).toEqual(['b', 'c', 'a']);
  const remote = { projects: ['b', 'c', 'a'], 'threads:global': ['g2', 'g1'] };
  // A storage notification may not have arrived when the local drop is committed.
  localStorage.setItem(SIDEBAR_ORDER_STORAGE_KEY, JSON.stringify(remote));
  act(() => view.result.current.move('a', 'b', 'before'));
  expect(saved()).toEqual({ ...remote, projects: ['a', 'b', 'c'] });
  act(() => {
    localStorage.setItem(SIDEBAR_ORDER_STORAGE_KEY, JSON.stringify(remote));
    window.dispatchEvent(new StorageEvent('storage', { key: SIDEBAR_ORDER_STORAGE_KEY }));
  });
  expect(view.result.current.items.map((project) => project.id)).toEqual(['b', 'c', 'a']);

  // The same group's newer order wins even before its storage event is delivered.
  localStorage.setItem(SIDEBAR_ORDER_STORAGE_KEY, JSON.stringify({ ...remote, projects: ['c', 'a', 'b'] }));
  act(() => view.result.current.move('a', 'b', 'before'));
  expect(view.result.current.items.map((project) => project.id)).toEqual(['c', 'a', 'b']);
});

it('retains the current order and reports a failed save through Toast', async () => {
  const view = renderHook(() => useSidebarOrder('projects', projects), { wrapper: OrderWrapper });
  vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('Storage full'); });
  act(() => view.result.current.move('c', 'a', 'before'));
  expect(view.result.current.items.map((project) => project.id)).toEqual(['a', 'b', 'c']);
  expect(saved()).toEqual({});
  await screen.findByText('排序保存失败，请重试。');
});
