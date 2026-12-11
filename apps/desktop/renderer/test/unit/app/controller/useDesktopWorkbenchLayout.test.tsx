// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { useDesktopWorkbenchLayout } from '../../../../src/app/controller/useDesktopWorkbenchLayout.js';
import type { MainView } from '../../../../src/app/types.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('gives the workspace room during a drag and restores the sidebar when the divider moves back', () => {
  const flushFrames = mockAnimationFrames();
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1100);
  const { result } = renderHook(() => useDesktopWorkbenchLayout(useRef<HTMLDivElement | null>(null), {
    activeView: 'chat', workspaceVisible: true, bottomPanelVisible: false,
  }));
  flushFrames();
  act(() => result.current.setSidebarCollapsed(false));
  flushFrames();
  const handle = render(<button onPointerDown={result.current.handleWorkspaceResizeStart} />).getByRole('button');
  const startX = window.innerWidth - result.current.workspaceWidth;
  const beyondSidebarLimit = 540;
  const endX = beyondSidebarLimit - 50;
  const moveTo = (clientX: number) => {
    fireEvent.pointerMove(window, { pointerId: 1, clientX });
    flushFrames();
  };
  fireEvent.pointerDown(handle, { pointerId: 1, clientX: startX });
  try {
    moveTo(startX - 20);
    expect(result.current.sidebarCollapsed).toBe(false);
    moveTo(beyondSidebarLimit);
    expect(result.current.sidebarCollapsed).toBe(true);
    moveTo(startX);
    expect(result.current.sidebarCollapsed).toBe(false);
    moveTo(beyondSidebarLimit);
    moveTo(endX);
  } finally {
    fireEvent.pointerUp(window, { pointerId: 1 });
  }
  act(() => window.dispatchEvent(new Event('resize')));
  flushFrames();
  expect(result.current.sidebarCollapsed).toBe(true);
  expect(result.current.workspaceWidth).toBe(window.innerWidth - endX);
  expect(result.current.workspaceSinglePane).toBe(false);
});

it('fits an explicitly reopened sidebar and restores the wider workspace preference after manual collapse', () => {
  const flushFrames = mockAnimationFrames();
  const viewportWidth = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1920);
  const { result } = renderHook(() => useDesktopWorkbenchLayout(useRef<HTMLDivElement | null>(null), {
    activeView: 'chat', workspaceVisible: true, bottomPanelVisible: false,
  }));
  flushFrames();
  act(() => result.current.handleWorkspaceResizeStep(Number.POSITIVE_INFINITY));
  flushFrames();
  const preferredWidth = result.current.workspaceWidth;
  expect(result.current.sidebarCollapsed).toBe(true);

  act(() => result.current.setSidebarCollapsed((collapsed) => !collapsed));
  flushFrames();
  expect(result.current.sidebarCollapsed).toBe(false);
  expect(result.current.workspaceSinglePane).toBe(false);

  // Subsequent window constraints must not reinterpret the explicit expand as automatic mode.
  viewportWidth.mockReturnValue(1100);
  act(() => window.dispatchEvent(new Event('resize')));
  flushFrames();
  expect(result.current.sidebarCollapsed).toBe(false);
  viewportWidth.mockReturnValue(1920);
  act(() => window.dispatchEvent(new Event('resize')));
  flushFrames();
  expect(result.current.sidebarCollapsed).toBe(false);

  act(() => result.current.setSidebarCollapsed(true));
  flushFrames();
  expect(result.current.sidebarCollapsed).toBe(true);
  expect(result.current.workspaceWidth).toBe(preferredWidth);
});

it('keeps the sidebar independent of a maximized workspace and restores the previous split', () => {
  const flushFrames = mockAnimationFrames();
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1400);
  const { result } = renderHook(() => useDesktopWorkbenchLayout(useRef<HTMLDivElement | null>(null), {
    activeView: 'chat', workspaceVisible: true, bottomPanelVisible: false,
  }));
  flushFrames();
  act(() => result.current.handleWorkspaceResizeStep(30));
  const splitWidth = result.current.workspaceWidth;

  act(() => result.current.toggleWorkspaceMaximized());
  flushFrames();
  expect(result.current.workspaceSinglePane).toBe(true);
  expect(result.current.sidebarCollapsed).toBe(false);

  for (const collapsed of [true, false]) {
    act(() => result.current.setSidebarCollapsed((previous) => !previous));
    flushFrames();
    expect(result.current.sidebarCollapsed).toBe(collapsed);
    expect(result.current.workspaceSinglePane).toBe(true);
    expect(result.current.workspaceLayoutWidth).toBe(window.innerWidth - (collapsed ? 0 : result.current.sidebarWidth));
  }

  act(() => result.current.toggleWorkspaceMaximized());
  flushFrames();
  expect(result.current.workspaceSinglePane).toBe(false);
  expect(result.current.sidebarCollapsed).toBe(false);
  expect(result.current.workspaceWidth).toBe(splitWidth);
});

it('keeps a manual sidebar choice across window resizes and workbench routes', () => {
  const flushFrames = mockAnimationFrames();
  const viewportWidth = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1400);
  const { result, rerender } = renderHook((activeView: MainView) => useDesktopWorkbenchLayout(useRef<HTMLDivElement | null>(null), {
    activeView, workspaceVisible: activeView === 'chat', bottomPanelVisible: false,
  }), { initialProps: 'chat' });
  flushFrames();
  expect(result.current.sidebarCollapsed).toBe(false);
  viewportWidth.mockReturnValue(700);
  act(() => window.dispatchEvent(new Event('resize')));
  flushFrames();
  expect(result.current.sidebarCollapsed).toBe(true);
  viewportWidth.mockReturnValue(1400);
  act(() => window.dispatchEvent(new Event('resize')));
  flushFrames();
  expect(result.current.sidebarCollapsed).toBe(false);

  act(() => result.current.setSidebarCollapsed(true));
  viewportWidth.mockReturnValue(1600);
  act(() => window.dispatchEvent(new Event('resize')));
  flushFrames();
  expect(result.current.sidebarCollapsed).toBe(true);

  for (const view of ['pull-requests', 'automation', 'capabilities'] as const) {
    rerender(view);
    expect(result.current.sidebarCollapsed).toBe(true);
  }

  act(() => result.current.setSidebarCollapsed((collapsed) => !collapsed));
  rerender('chat');
  expect(result.current.sidebarCollapsed).toBe(false);
});

function mockAnimationFrames() {
  const frames = new Map<number, FrameRequestCallback>();
  let frameId = 0;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => { frames.delete(id); });
  return () => act(() => {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach((callback) => callback(0));
  });
}
