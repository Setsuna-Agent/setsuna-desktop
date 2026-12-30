// @vitest-environment happy-dom

import type { DesktopRuntimeClient, RuntimeMessage, RuntimeMessagePage, RuntimeThread } from '@setsuna-desktop/contracts';
import type { RendererOwnedSlotRenderer } from '@setsuna-desktop/feature-core/renderer';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ChatSearchMatch } from '../../../../src/app/types.js';
import { ChatWorkspace } from '../../../../src/features/chat/ChatWorkspace.js';
import { RendererPluginTestHost } from '../../support/RendererPluginTestHost.js';

const highlights = new Map<string, Set<Range>>();

beforeEach(() => {
  vi.stubGlobal('Highlight', class extends Set<Range> {
    priority = 0;
    constructor(...ranges: Range[]) { super(ranges); }
  });
  vi.stubGlobal('CSS', { highlights });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.querySelectorAll('[data-message-id]').length * 500;
  });
  vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(function (this: Range) {
    const message = this.startContainer.parentElement?.closest('[data-message-id]');
    const viewport = message?.closest('.chat-messages');
    const index = Array.from(viewport?.querySelectorAll('[data-message-id]') ?? []).indexOf(message!);
    return new DOMRect(0, index * 500 + 250 - (viewport?.scrollTop ?? 0), 50, 20);
  });
});

afterEach(() => {
  cleanup();
  highlights.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps an open pre-response Hook accessible when a continuation compacts without a new user message', () => {
  const thread: RuntimeThread = {
    ...snapshot, activeTurnId: 'continuation',
    pendingHookRuns: [{
      id: 'hook', turnId: 'continuation', eventName: 'SessionStart', handlerType: 'command',
      status: 'completed', statusMessage: 'Prepare workspace',
    }],
  };
  const loadOlder = vi.fn();
  const view = render(<Harness loadOlder={loadOlder} thread={thread} />);
  const hook = screen.getByText('Prepare workspace').closest('details')!;
  act(() => { hook.open = true; fireEvent(hook, new Event('toggle')); });
  view.rerender(<Harness loadOlder={loadOlder} thread={{
    ...thread, contextCompaction: { status: 'running', turnId: thread.activeTurnId! },
  }} />);

  expect(hook.isConnected && hook.open).toBe(true);
  expect(screen.queryByRole('button', { name: /^(工作中|已处理)/ })).toBeNull();
});

it('loads earlier pages as the reader scrolls up and keeps the latest reading position', async () => {
  const page = deferredPage();
  const oldest = deferredPage();
  const load = vi.fn<DesktopRuntimeClient['listThreadMessages']>()
    .mockImplementationOnce(page.load)
    .mockImplementationOnce(oldest.load);
  const thread = { ...snapshot, messagePage: { nextBefore: 2, total: 4 } };
  render(<Harness loadOlder={load} thread={thread} />);
  const viewport = screen.getByLabelText('对话消息');
  await waitFor(() => expect(viewport.scrollTop).toBe(600));
  expect(load).not.toHaveBeenCalled();

  scrollUpTo(viewport, 240);
  expect(load).not.toHaveBeenCalled();
  act(() => {
    scrollUpTo(viewport, 80);
    scrollUpTo(viewport, 25);
  });
  expect(load).toHaveBeenCalledExactlyOnceWith(thread.id, { before: 2, beforeMessageId: thread.messages[0].id, limit: 160 });

  await act(async () => { page.resolve({ messages: [message('old', 'earlier question')], nextBefore: 1, total: 4 }); });
  expect(screen.getByText('earlier question')).toBeTruthy();
  expect(viewport.scrollTop).toBe(525);
  expect(load).toHaveBeenCalledOnce();

  scrollUpTo(viewport);
  expect(load).toHaveBeenLastCalledWith(thread.id, { before: 1, beforeMessageId: 'old', limit: 160 });
  fireEvent.click(screen.getByRole('button', { name: '滚动到底部' }));
  await act(async () => { oldest.resolve({ messages: [message('oldest', 'first question')], nextBefore: null, total: 4 }); });
  expect(screen.getByText('first question')).toBeTruthy();
  await waitFor(() => expect(viewport.scrollTop).toBe(1600));
});

it.each(['message', 'standalone review'] as const)('restores a paged %s independently for each conversation', async (kind) => {
  const reopening = deferredPage();
  const reader: RuntimeMessage = kind === 'message' ? message('reader', 'reading here') : {
    ...message('review', ''), role: 'system', turnId: 'interrupted', reviewMode: { kind: 'exited', review: 'reading here' },
  };
  const older = { messages: [message('oldest', 'first question'), reader], nextBefore: null, total: 4 };
  const loadOlder = vi.fn<DesktopRuntimeClient['listThreadMessages']>()
    .mockResolvedValueOnce(older)
    .mockImplementationOnce(reopening.load)
    .mockResolvedValueOnce(older);
  const first = { ...snapshot, messagePage: { nextBefore: 2, total: 4 } };
  const second = { ...snapshot, id: 'thread-2', messages: [...snapshot.messages, message('third', 'third question')], messagePage: undefined };
  const layout = mockReadingLayout(500);
  const rows = '[data-message-id]';
  const chat = (thread: RuntimeThread) => <StrictMode><Harness loadOlder={loadOlder} thread={thread} /></StrictMode>;
  const view = render(chat(first));
  const viewport = () => screen.getByLabelText('对话消息');
  await waitFor(() => expect(viewport().scrollTop).toBe(600));
  scrollUpTo(viewport(), 80);
  const readingMessage = await screen.findByText('reading here');
  scrollUpTo(viewport(), 550);
  const readingOffset = readingMessage.closest(rows)!.getBoundingClientRect().top;

  view.rerender(chat(second));
  await waitFor(() => expect(viewport().scrollTop).toBe(1100));
  scrollUpTo(viewport(), 350);

  view.rerender(chat(first));
  await waitFor(() => expect(reopening.load).toHaveBeenCalledOnce());
  view.rerender(chat(second));
  expect(viewport().scrollTop).toBe(350);
  await act(async () => { reopening.resolve(older); });
  expect(viewport().scrollTop).toBe(350);
  expect(screen.queryByText('reading here')).toBeNull();

  layout.height = 550;
  view.rerender(chat(first));
  const restored = await screen.findByText('reading here');
  expect(restored.closest(rows)!.getBoundingClientRect().top).toBe(readingOffset);
  expect(viewport().scrollTop).toBe(600);
});

it('returns to the bookmarked message inside a reloaded page after the text reflows', async () => {
  const messages = Array.from({ length: 60 }, (_, index) => message(String(index), `prompt ${index}`));
  const thread = { ...snapshot, messages, messagePage: { nextBefore: null, total: 60 }, messageCount: 60 };
  const page = deferredPage();
  const chat = (thread: RuntimeThread) => <Harness loadOlder={page.load} thread={thread} />;
  const layout = mockReadingLayout(100);
  const view = render(chat(thread));
  const viewport = () => screen.getByLabelText('对话消息');
  await waitFor(() => expect(viewport().scrollTop).toBe(5600));
  scrollUpTo(viewport(), 2020);
  expect(screen.getByText('prompt 20')).toBeTruthy();
  view.rerender(chat({ ...snapshot, id: 'other' }));

  layout.height = 110;
  view.rerender(chat({ ...thread, messages: messages.slice(40), messagePage: { nextBefore: 40, total: 60 } }));
  await waitFor(() => expect(page.load).toHaveBeenCalledOnce());
  await act(async () => { page.resolve({ messages: messages.slice(0, 40), nextBefore: null, total: 60 }); });
  expect(viewport().scrollTop).toBe(2220);
});

it('keeps a cached message in place when the loading row disappears below it', async () => {
  const page = deferredPage();
  const thread = { ...longSnapshot, messagePage: { nextBefore: 1, total: 83 }, messageCount: 83 };
  render(<Harness loadOlder={page.load} thread={thread} />);
  const viewport = screen.getByLabelText('对话消息');
  const loadingSpace = 38;
  vi.spyOn(viewport, 'scrollHeight', 'get').mockImplementation(() => (
    viewport.querySelectorAll('[data-message-id]').length * 500
    + (viewport.querySelector('.chat-history-loading') ? loadingSpace : 0)
  ));
  vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 400));

  await waitFor(() => expect(viewport.scrollTop).toBeGreaterThan(120));
  scrollUpTo(viewport, 80);
  expect(page.load).toHaveBeenCalledExactlyOnceWith(thread.id, { before: 1, beforeMessageId: thread.messages[0].id, limit: 160 });
  const readingMessage = screen.getByText('history 0 needle').closest<HTMLElement>('[data-message-id]')!;
  vi.spyOn(readingMessage, 'getBoundingClientRect').mockImplementation(() => {
    const precedingMessages = Array.from(viewport.querySelectorAll('[data-message-id]')).indexOf(readingMessage);
    return new DOMRect(0, precedingMessages * 500 - viewport.scrollTop, 600, 500);
  });
  // The first cached message occupies the viewport, above the pending history row.
  scrollUpTo(viewport, 60);
  const readingOffset = readingMessage.getBoundingClientRect().top;

  await act(async () => { page.resolve({ messages: [message('old', 'earlier question')], nextBefore: null, total: 83 }); });
  expect(screen.getByText('earlier question')).toBeTruthy();
  expect(readingMessage.getBoundingClientRect().top).toBe(readingOffset);
});

it('waits for the selected global hit, then resumes full history search on manual navigation', async () => {
  const page = deferredPage();
  const oldest = deferredPage();
  const load = vi.fn<DesktopRuntimeClient['listThreadMessages']>()
    .mockImplementationOnce(page.load)
    .mockImplementationOnce(oldest.load);
  const thread = { ...snapshot, messagePage: { nextBefore: 3, total: 5 } };
  render(<Harness loadOlder={load} thread={thread} find={{ query: 'needle', messageId: 'target' }} />);
  const input = screen.getByRole<HTMLInputElement>('textbox', { name: '搜索对话内容' });
  expect(input.value).toBe('needle');
  await waitFor(() => expect(page.load).toHaveBeenCalledOnce());
  expect(highlights.get('content-find-active')?.size).toBe(0);
  await act(async () => {
    page.resolve({ messages: [message('other', 'another needle'), message('target', 'requested needle')], nextBefore: 1, total: 5 });
  });
  await waitFor(() => expect(activeRange()?.startContainer.textContent).toContain('requested needle'));
  expect(oldest.load).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(oldest.load).toHaveBeenCalledOnce());
  await act(async () => { oldest.resolve({ messages: [message('first', 'first needle')], nextBefore: null, total: 5 }); });
  expect(activeRange().startContainer.textContent).toContain('one needle');
});

it('navigates duplicate results through unmounted messages without losing the selected occurrence', async () => {
  const messages = Array.from({ length: 56 }, (_, i) => message(String(i), 'unrelated'));
  messages[19] = message('first', 'first needle');
  messages[23] = message('middle', 'middle needle / second needle');
  messages[55] = message('last', 'last needle');
  const thread = { ...snapshot, messages, messagePage: { nextBefore: null, total: messages.length } };
  render(<Harness loadOlder={vi.fn()} thread={thread} find />);
  const input = screen.getByRole('textbox', { name: '搜索对话内容' });
  fireEvent.change(input, { target: { value: 'needle' } });
  const status = screen.getByRole('status');
  // The last hit is mounted first. Search must still start at the earliest occurrence.
  await waitFor(() => {
    expect(status.textContent).toBe('第 1 项，共 4 项');
    expect(status.getAttribute('aria-busy')).toBe('false');
  }, { container: status, timeout: 3000 });
  expect(activeRange()?.startContainer.textContent).toContain('first needle');
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(activeRange()?.startContainer.textContent).toContain('middle'));
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(activeRange()?.startOffset).toBe('middle needle / second '.length));
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(activeRange()?.startContainer.textContent).toContain('last'));
  fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
  await waitFor(() => expect(activeRange()?.startOffset).toBe('middle needle / second '.length));
});

it('reveals the selected reply even when Markdown hides the searched syntax and another message contains it literally', async () => {
  const page = deferredPage();
  const thread = { ...snapshot, messages: [message('one', '**needle**'), message('two', 'latest')] };
  render(<Harness loadOlder={page.load} thread={thread} find={{ query: '**needle**', messageId: 'reply' }} />);
  await waitFor(() => expect(page.load).toHaveBeenCalledOnce());
  const viewport = screen.getByLabelText('对话消息');
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const index = Array.from(viewport.querySelectorAll('[data-message-id]')).indexOf(this);
    return index === -1 ? new DOMRect() : new DOMRect(0, index * 500 - viewport.scrollTop, 600, 500);
  });
  await act(async () => {
    page.resolve({
      messages: [message('first', 'first prompt'), { ...message('reply', '**needle**'), role: 'assistant' }],
      nextBefore: null, total: 4,
    });
  });
  expect(highlights.get('content-find-active')?.size).toBe(0);
  expect(viewport.scrollTop).toBeGreaterThan(100);
  expect(viewport.scrollTop).toBeLessThanOrEqual(500);
});

it.each(['next result', 'new query', 'reading scroll'] as const)('keeps the latest %s position when an automatic search page arrives', async (action) => {
  const page = deferredPage();
  render(<Harness loadOlder={page.load} find />);
  const input = screen.getByRole('textbox', { name: '搜索对话内容' });
  fireEvent.change(input, { target: { value: 'needle' } });
  await waitFor(() => expect(page.load).toHaveBeenCalledOnce());
  if (action === 'new query') fireEvent.change(input, { target: { value: 'two' } });
  else fireEvent.keyDown(input, { key: 'Enter' });
  const viewport = screen.getByLabelText('对话消息');
  if (action === 'reading scroll') {
    viewport.scrollTop += 80;
    fireEvent.scroll(viewport);
  }
  const active = activeRange();
  const readingPosition = active.getBoundingClientRect().top;
  await act(async () => { page.resolve({ messages: [message('old', 'old needle')], nextBefore: null, total: 3 }); });
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe(action === 'new query' ? '第 1 项，共 1 项' : '第 3 项，共 3 项'));
  expect(activeRange().startContainer).toBe(active.startContainer);
  expect(activeRange().getBoundingClientRect().top).toBe(readingPosition);
});

it.each([false, true])('recalls paged prompts and restores the draft (already browsing: %s)', async (alreadyBrowsing) => {
  const page = deferredPage();
  render(<Harness loadOlder={page.load} />);
  const input = screen.getByRole('textbox');
  if (alreadyBrowsing) {
    focusAtStart(input);
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input.textContent).toBe('two needle');
  }
  scrollUpTo(screen.getByLabelText('对话消息'));
  await act(async () => { page.resolve({ messages: [message('old', 'old question')], nextBefore: null, total: 3 }); });
  expect(screen.getByText('old question')).toBeTruthy();
  focusAtStart(input);
  if (!alreadyBrowsing) fireEvent.keyDown(input, { key: 'ArrowUp' });
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  expect(input.textContent).toBe('one needle');
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  expect(input.textContent).toBe('old question');
  for (let i = 0; i < 3; i += 1) fireEvent.keyDown(input, { key: 'ArrowDown' });
  expect(input.textContent).toBe('unsent draft');
});

it.each([false, true])('preserves history revealed by scrolling when find opens and closes (expanded: %s)', (expanded) => {
  const loadOlder = vi.fn();
  render(<Harness loadOlder={loadOlder} thread={longSnapshot} />);
  expect(screen.queryByText('history 0 needle')).toBeNull();
  if (expanded) scrollUpTo(screen.getByLabelText('对话消息'));

  fireEvent.click(screen.getByRole('button', { name: 'Open find' }));
  expect(screen.getByText('history 0 needle')).toBeTruthy();
  fireEvent.keyDown(screen.getByRole('textbox', { name: '搜索对话内容' }), { key: 'Escape' });

  expect(Boolean(screen.queryByText('history 0 needle'))).toBe(expanded);
  expect(loadOlder).not.toHaveBeenCalled();
});

it.each(['before close', 'after close'] as const)('restores the message window when a search page arrives %s, retaining loaded history', async (arrival) => {
  const page = deferredPage();
  const thread = { ...longSnapshot, messagePage: { nextBefore: 1, total: 83 }, messageCount: 83 };
  render(<Harness loadOlder={page.load} thread={thread} />);
  fireEvent.click(screen.getByRole('button', { name: 'Open find' }));
  const input = screen.getByRole('textbox', { name: '搜索对话内容' });
  fireEvent.change(input, { target: { value: 'needle' } });
  await waitFor(() => expect(page.load).toHaveBeenCalledOnce());

  const finishPage = async () => {
    await act(async () => { page.resolve({ messages: [message('old', 'old needle')], nextBefore: null, total: 83 }); });
  };
  if (arrival === 'before close') {
    await finishPage();
    expect(screen.getByText('old needle')).toBeTruthy();
  }
  fireEvent.keyDown(input, { key: 'Escape' });
  if (arrival === 'after close') await finishPage();

  expect(screen.queryByRole('search')).toBeNull();
  expect(screen.queryByText('history 0 needle')).toBeNull();
  expect(screen.queryByText('old needle')).toBeNull();
  expect(screen.getByText('history 81 needle')).toBeTruthy();
  scrollUpTo(screen.getByLabelText('对话消息'));
  expect(screen.getByText('old needle')).toBeTruthy();
  expect(page.load).toHaveBeenCalledOnce();
});

function mockReadingLayout(height: number) {
  // Model document coordinates, including rows currently outside the virtual window.
  const layout = { height };
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    const rows = this.querySelectorAll<HTMLElement>('[data-index]');
    return rows.length ? (Number(rows[rows.length - 1].dataset.index) + 1) * layout.height : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('chat-messages')) return new DOMRect(0, 0, 600, 400);
    const viewport = this.closest('.chat-messages');
    if (!viewport || !this.dataset.messageId) return new DOMRect();
    const index = Number(this.closest<HTMLElement>('[data-index]')?.dataset.index);
    return new DOMRect(0, index * layout.height - viewport.scrollTop, 600, layout.height);
  });
  return layout;
}

function scrollUpTo(viewport: HTMLElement, top = 0) {
  const previousTop = viewport.scrollTop;
  fireEvent.wheel(viewport, { deltaY: Math.min(-1, top - previousTop) });
  if (previousTop > top) {
    // The DOM emulator does not apply the wheel's native scroll position.
    viewport.scrollTop = top;
    fireEvent.scroll(viewport);
  }
}

function activeRange(): Range {
  return [...highlights.get('content-find-active')!][0];
}

function focusAtStart(input: HTMLElement) {
  input.focus();
  const range = document.createRange();
  range.selectNodeContents(input);
  range.collapse(true);
  document.getSelection()?.removeAllRanges();
  document.getSelection()?.addRange(range);
}

function deferredPage() {
  let resolve!: (page: RuntimeMessagePage) => void;
  const load = vi.fn(() => new Promise<RuntimeMessagePage>((done) => { resolve = done; }));
  return { load, resolve: (page: RuntimeMessagePage) => resolve(page) };
}

function message(id: string, content: string): RuntimeMessage {
  return { id, content, role: 'user', createdAt: '2026-09-28T00:00:00.000Z', status: 'complete' };
}

const snapshot: RuntimeThread = {
  id: 'thread-1', title: 'Thread', messages: [message('one', 'one needle'), message('two', 'two needle')],
  messagePage: { nextBefore: 2, total: 3 }, messageCount: 3,
  createdAt: '2026-09-28T00:00:00.000Z', updatedAt: '2026-09-28T00:00:00.000Z',
  archived: false, lastMessagePreview: '', lastSeq: 1,
};
const longSnapshot: RuntimeThread = {
  ...snapshot,
  messages: Array.from({ length: 82 }, (_, index) => message(`history-${index}`, `history ${index} needle`)),
  messagePage: { nextBefore: null, total: 82 }, messageCount: 82,
};
const slots: RendererOwnedSlotRenderer = {
  chain: () => null as never, keyed: () => null, keyedEntries: () => [], list: () => null, listEntryIds: () => [],
  single: (_slot, props) => (props as { renderDefault?: () => ReactNode }).renderDefault?.() ?? null,
};
const noop = () => undefined;

function Harness({ loadOlder, find = false, thread = snapshot }: {
  loadOlder: DesktopRuntimeClient['listThreadMessages'];
  find?: boolean | ChatSearchMatch;
  thread?: RuntimeThread;
}) {
  const [client] = useState(() => ({ listThreadMessages: loadOlder } as DesktopRuntimeClient));
  const [draft, setDraft] = useState('unsent draft');
  const [request, setRequest] = useState(find ? 1 : 0);
  return <RendererPluginTestHost slots={slots}>
    <button type="button" onClick={() => setRequest((value) => value + 1)}>Open find</button>
    <ChatWorkspace
      activeTurnId={thread.activeTurnId ?? null} client={client} config={null} canClearContext={false}
      composerKey="test-composer" currentThread={thread} draft={draft} skills={[]}
      capabilitySelectionRequest={null} onCapabilitySelectionRequestConsumed={noop}
      findInChatRequest={request ? { requestId: request, threadId: thread.id, match: typeof find === 'object' ? find : undefined } : undefined}
      onFindInChatRequestConsumed={() => setRequest(0)}
      onDraftChange={setDraft} onSend={async () => false} onAnswerApproval={async () => undefined}
      onDeleteMessages={noop} onEditUserMessage={noop}
      queuedTurnActions={{ deleteQueuedTurnInput: vi.fn(), retrieveQueuedTurnInput: vi.fn(), reorderQueuedTurnInputs: vi.fn(), sendQueuedTurnInputNow: vi.fn() }}
      onAccessModeChange={noop} onCancelActiveTurn={noop} onClearContext={noop} onCompactContext={noop}
      onSelectModel={noop} onStartThreadReview={vi.fn()} onSearchProjectEntries={vi.fn()}
    />
  </RendererPluginTestHost>;
}
