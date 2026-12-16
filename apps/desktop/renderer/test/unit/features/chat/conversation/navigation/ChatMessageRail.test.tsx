// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef } from 'react';
import type { RuntimeMessage } from '@setsuna-desktop/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatMessageRail } from '../../../../../../src/features/chat/conversation/navigation/ChatMessageRail.js';
import { activeChatMessageIndex, createChatMessageNavigation, type ChatMessageNavigationItem } from '../../../../../../src/features/chat/conversation/navigation/chatMessageNavigation.js';
import { createChatDisplayItems } from '../../../../../../src/features/chat/conversation/chatMessageDisplay.js';

const frames = new Map<number, FrameRequestCallback>();
const resizeCallbacks = new Set<() => void>();
const onScrollToOffset = vi.fn();
const onScrollToBottom = vi.fn();
const items: ChatMessageNavigationItem[] = ['First question', 'First response', 'Latest question', 'Latest response']
  .map((label, index) => ({ id: `${index}`, role: index % 2 ? 'assistant' : 'user', label, description: `${label} preview` }));

beforeEach(() => {
  let frameId = 0;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { frames.set(++frameId, callback); return frameId; });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => { frames.delete(id); });
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resizeCallbacks.add(callback); }
    observe() {}
    disconnect() {}
  });
});

afterEach(() => {
  cleanup();
  frames.clear();
  resizeCallbacks.clear();
  onScrollToOffset.mockReset();
  onScrollToBottom.mockReset();
  document.documentElement.style.removeProperty('--app-page-scale-inverse');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('chat message navigation', () => {
  it('keeps anchors stable across assistant segments and uses the visible answer for question previews', () => {
    const messages: RuntimeMessage[] = [
      { id: 'user', turnId: 'turn', role: 'user', content: 'Explain `user_name`', status: 'complete', createdAt: '2026-09-11T00:00:00Z' },
      { id: 'work', turnId: 'turn', role: 'assistant', content: '<think>Hidden reasoning</think>Checking the code', status: 'complete', createdAt: '2026-09-11T00:00:01Z' },
    ];
    const initial = createChatMessageNavigation(createChatDisplayItems(messages));
    const completed = createChatMessageNavigation(createChatDisplayItems([...messages,
      { id: 'answer', turnId: 'turn', role: 'assistant', phase: 'final_answer', content: '**Answer** about `user_name`', status: 'complete', createdAt: '2026-09-11T00:00:02Z' },
    ]));
    expect(completed.map((item) => item.id)).toEqual(initial.map((item) => item.id));
    expect(initial[0].description).toBe('Checking the code');
    expect(completed[0].label).toBe('Explain user_name');
    expect(completed[0].description).toBe('Answer about user_name');
  });

  it('keeps a long reply current while the viewport center is inside it', () => {
    expect(activeChatMessageIndex([
      { id: 'question', top: 0, height: 100 },
      { id: 'reply', top: 140, height: 3000 },
      { id: 'next', top: 3180, height: 100 },
    ], 200, 600, 4000)).toBe(1);
  });

  it('previews on hover and keyboard focus, jumps in scaled coordinates, and resumes follow only for the last tick', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    mockGeometry(1.25);
    const nav = screen.getByRole('navigation', { name: '消息导航' });
    const buttons = within(nav).getAllByRole('button');
    expect(buttons[0].getAttribute('aria-current')).toBe('location');
    await user.hover(buttons[1]);
    expect(screen.getByRole('tooltip').textContent).toContain('First response preview');
    await user.click(buttons[1]);
    expect(onScrollToOffset).toHaveBeenCalledWith(300);
    expect(onScrollToBottom).not.toHaveBeenCalled();
    await user.unhover(buttons[1]);
    expect(screen.queryByRole('tooltip')).toBeNull();
    await user.tab();
    expect(document.activeElement).toBe(buttons[0]);
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(document.activeElement).toBe(buttons[2]);
    expect(screen.getByRole('tooltip').textContent).toContain('Latest question');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).toBeNull();
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(buttons[3]);
    await user.keyboard('{Enter}');
    expect(onScrollToBottom).toHaveBeenCalledOnce();
  });

  it('browses the rail independently and jumps to the previewed message even when the transcript scrolls', async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 1_000 }, (_, index) => ({ ...items[0], id: String(index), label: `Question ${index}` }));
    const jump = vi.fn();
    render(<Harness navigationItems={many} jump={jump} />);
    const { viewport } = mockGeometry();
    const rail = screen.getByRole('navigation');
    await user.hover(within(rail).getByRole('button', { name: /Question 0$/ }));
    // Simulate a native scroll to the end of the independent rail.
    fireEvent.scroll(rail, { target: { scrollTop: Number.MAX_SAFE_INTEGER } });
    const target = within(rail).getByRole('button', { name: /Question 998$/ });
    await user.hover(target);
    viewport.scrollTop = 650;
    fireEvent.scroll(viewport);
    flushFrames();
    expect(screen.getByRole('tooltip').textContent).toContain('Question 998');
    expect(onScrollToOffset).not.toHaveBeenCalled();
    expect(jump).not.toHaveBeenCalled();
    await user.click(target);
    expect(jump).toHaveBeenCalledExactlyOnceWith('998', expect.any(Function));
    expect(onScrollToBottom).not.toHaveBeenCalled();
  });

  it('reaches individual offscreen messages with the keyboard across rail windows', async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 1_000 }, (_, index) => ({ ...items[0], id: String(index), label: `Question ${index}` }));
    const jump = vi.fn();
    render(<Harness navigationItems={many} jump={jump} />);
    mockGeometry();
    await user.tab();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(jump).toHaveBeenLastCalledWith('1', expect.any(Function));
    await user.keyboard('{End}{ArrowUp}{Enter}');
    expect(jump).toHaveBeenLastCalledWith('998', expect.any(Function));
    expect(onScrollToBottom).not.toHaveBeenCalled();
    await user.keyboard('{End}{Enter}');
    expect(onScrollToBottom).toHaveBeenCalledOnce();
  });

  it('updates the current message on scroll and hides navigation when the viewport no longer overflows', () => {
    render(<Harness />);
    const { viewport, metrics } = mockGeometry(1.25);
    const buttons = screen.getAllByRole('button');
    viewport.scrollTop = 650;
    fireEvent.scroll(viewport);
    flushFrames();
    expect(buttons[2].getAttribute('aria-current')).toBe('location');
    viewport.scrollTop = 1190;
    fireEvent.scroll(viewport);
    flushFrames();
    expect(buttons[3].getAttribute('aria-current')).toBe('location');
    metrics.height = 1700;
    notifyResize();
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('updates a streamed preview without replacing the focused message tick', () => {
    const view = render(<Harness />);
    mockGeometry();
    const tick = screen.getAllByRole('button')[3];
    act(() => tick.focus());
    view.rerender(<Harness navigationItems={items.map((item, index) => index === 3 ? { ...item, description: 'New streamed response' } : item)} />);
    expect(document.activeElement).toBe(tick);
    expect(screen.getByRole('tooltip').textContent).toContain('New streamed response');
  });
});

function Harness({ navigationItems = items, jump }: { navigationItems?: ChatMessageNavigationItem[]; jump?: (id: string, onReached: () => void) => void }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  return <>
    <div ref={scrollRef} data-testid="viewport"><div ref={contentRef}>
      {(jump ? navigationItems.slice(0, 1) : navigationItems).map((item) => <article key={item.id} data-message-id={item.id}>{item.label}</article>)}
    </div></div>
    <ChatMessageRail items={navigationItems}
      navigation={jump && { position: (id) => ({ start: Number(id) * 400, size: 200 }), scrollTo: jump }}
      scrollRef={scrollRef} contentRef={contentRef} onScrollToOffset={onScrollToOffset} onScrollToBottom={onScrollToBottom} />
  </>;
}

function mockGeometry(scale = 1) {
  const viewport = screen.getByTestId('viewport');
  const content = viewport.firstElementChild!;
  const metrics = { height: 400 };
  document.documentElement.style.setProperty('--app-page-scale-inverse', String(1 / scale));
  viewport.style.setProperty('--chat-message-rail-inset', '4px');
  viewport.style.setProperty('--chat-message-rail-width', '36px');
  viewport.style.setProperty('--chat-message-rail-gap', '4px');
  Object.defineProperties(viewport, {
    clientHeight: { configurable: true, get: () => metrics.height },
    clientWidth: { configurable: true, value: 800 },
    scrollHeight: { configurable: true, value: 1600 },
  });
  vi.spyOn(viewport, 'getBoundingClientRect').mockImplementation(() => ({ left: 0, width: 800 * scale, top: 100 * scale, height: metrics.height * scale }) as DOMRect);
  vi.spyOn(content, 'getBoundingClientRect').mockImplementation(() => ({ left: 64 * scale, width: 672 * scale, top: (100 - viewport.scrollTop) * scale, height: 1600 * scale }) as DOMRect);
  viewport.querySelectorAll<HTMLElement>('article').forEach((node, index) => {
    vi.spyOn(node, 'getBoundingClientRect').mockImplementation(() => ({ top: (100 + index * 400 - viewport.scrollTop) * scale, height: 200 * scale }) as DOMRect);
  });
  notifyResize();
  return { viewport, metrics };
}

function notifyResize() {
  act(() => { for (const callback of resizeCallbacks) callback(); });
  flushFrames();
}

function flushFrames() {
  act(() => {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(16);
  });
}
