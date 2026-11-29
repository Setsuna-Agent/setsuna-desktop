// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useWorkspaceRecoveryKey } from '../../../../../src/features/workspace/hooks/useWorkspaceRecoveryKey.js';
import type { ChatComposerTargetIdentity } from '../../../../../src/features/chat/hooks/useChatComposerSession.js';
import { useDesktopWorkspacePanelSession } from '../../../../../src/features/workspace/hooks/useDesktopWorkspacePanelSession.js';
import { useWorkspaceBrowserPanels } from '../../../../../src/features/workspace/hooks/useWorkspaceBrowserPanels.js';
import { createBrowserPanel } from '../../../../../src/features/workspace/model.js';
import { writeSessionRecord } from '../../../../../src/shared/preferences/sessionStorage.js';

afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); vi.useRealTimers(); });

function scheduledRecovery() {
  vi.useFakeTimers();
  let sequence = 0;
  const frames = new Map<number, FrameRequestCallback>();
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { frames.set(++sequence, callback); return sequence; });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => { frames.delete(id); });
  const paint = () => act(() => {
    const callbacks = [...frames.values()];
    frames.clear();
    for (const callback of callbacks) callback(performance.now());
  });
  const scope = 'primary:0';
  writeSessionRecord(scope, 'panels', 'thread:A', {
    sidePanelExpanded: true, sidePanelSlot: { active: 'saved-tab', panels: [createBrowserPanel('saved-tab', 'https://example.com')] },
  });
  const reads = vi.spyOn(window.localStorage, 'getItem');
  const view = renderHook((identity: ChatComposerTargetIdentity) => {
    const key = useWorkspaceRecoveryKey(scope);
    const panels = useDesktopWorkspacePanelSession(identity, key);
    const { openThreadBrowserPanel } = useWorkspaceBrowserPanels(vi.fn(), vi.fn(), panels);
    return { key, panels, openThreadBrowserPanel };
  }, { initialProps: 'thread:A' as ChatComposerTargetIdentity });
  return { view, reads, paint, frames };
}

it('paints the shell before reading saved panels and cancels deferred work on window closure', () => {
  const { view, reads, paint, frames } = scheduledRecovery();
  expect(view.result.current.key).toBeNull();
  expect(reads).not.toHaveBeenCalled();
  paint();
  expect(reads).not.toHaveBeenCalled();
  view.unmount();
  paint();
  act(() => vi.runAllTimers());
  expect(frames.size).toBe(0);
  expect(reads).not.toHaveBeenCalled();
});

it.each([false, true])('restores both saved slots around early background opens, respecting a subsequent close (%s)', (closeSide) => {
  const { view, reads, paint } = scheduledRecovery();
  writeSessionRecord('primary:0', 'panels', 'thread:B', {
    sidePanelExpanded: true, sidePanelSlot: { active: 'file', panels: [{ id: 'file', type: 'file', filePath: 'notes.md' }] },
    bottomPanelExpanded: true, bottomPanelSlot: { active: 'terminal', panels: [{ id: 'terminal', type: 'terminal' }] },
  });
  act(() => {
    view.result.current.openThreadBrowserPanel('B', 'https://example.org/one', 'one');
    view.result.current.openThreadBrowserPanel('B', 'https://example.org/two', 'two');
  });
  expect(view.result.current.panels.layoutForIdentity('thread:B').sidePanelSlot.panels.map(p => p.id)).toEqual(['one', 'two']);
  if (closeSide) {
    view.rerender('thread:B');
    act(() => {
      view.result.current.panels.setSidePanelExpanded(false);
      view.result.current.panels.setSidePanelSlot({ active: null, panels: [] });
    });
    view.rerender('thread:A');
  }
  paint(); paint();
  expect(reads).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(0));
  expect(view.result.current.panels.sidePanelSlot.active).toBe('saved-tab');
  view.unmount();
  const restarted = renderHook(() => useDesktopWorkspacePanelSession('thread:B', 'primary:0'));
  expect(restarted.result.current.sidePanelSlot.panels.map(p => p.id)).toEqual(closeSide ? [] : ['file', 'one', 'two']);
  expect(restarted.result.current.sidePanelSlot.active).toBe(closeSide ? null : 'two');
  expect(restarted.result.current.sidePanelExpanded).toBe(!closeSide);
  expect(restarted.result.current.bottomPanelSlot.active).toBe('terminal');
  expect(restarted.result.current.bottomPanelExpanded).toBe(true);
});

it.each(['saved', 'opened', 'closed'] as const)('restores after paint while respecting early user actions (%s)', (action) => {
  const { view, reads, paint } = scheduledRecovery();
  if (action !== 'saved') act(() => {
    view.result.current.panels.setSidePanelSlot({ active: 'user-tab', panels: [createBrowserPanel('user-tab')] });
  });
  if (action === 'closed') act(() => view.result.current.panels.resetForIdentity('thread:A'));
  paint();
  paint();
  expect(reads).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(0));
  expect(view.result.current.key).toBe('primary:0');
  expect(view.result.current.panels.sidePanelSlot.panels.map(({ id }) => id))
    .toEqual(action === 'saved' ? ['saved-tab'] : action === 'opened' ? ['user-tab'] : []);
  view.unmount();
  const restarted = renderHook(() => useDesktopWorkspacePanelSession('thread:A', 'primary:0'));
  expect(restarted.result.current.sidePanelSlot.panels.map(({ id }) => id))
    .toEqual(action === 'saved' ? ['saved-tab'] : action === 'opened' ? ['user-tab'] : []);
});
