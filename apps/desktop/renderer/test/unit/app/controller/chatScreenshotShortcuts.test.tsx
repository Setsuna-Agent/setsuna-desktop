// @vitest-environment happy-dom
import type { DesktopScreenshotRequest } from '@setsuna-desktop/contracts';
import { ToastProvider } from '@setsuna-desktop/renderer-ui';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useChatScreenshotShortcuts } from '../../../../src/app/controller/chatScreenshotShortcuts.js';
import { useAppKeyboardShortcuts } from '../../../../src/app/controller/useAppKeyboardShortcuts.js';
import { useChatComposerSession } from '../../../../src/features/chat/hooks/useChatComposerSession.js';
import { KeyboardShortcutsProvider, useKeyboardShortcuts } from '../../../../src/shared/shortcuts/KeyboardShortcutsProvider.js';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('captures off the chat page, applies rebinding and returns to the retained draft only on explicit attachment', async () => {
  const png = Uint8Array.of(137, 80, 78, 71);
  const image = { id: 'image', assetId: 'asset', source: 'runtime' as const, type: 'image/png', name: 'shot.png', size: png.length };
  const client = { uploadAttachment: vi.fn(async () => image), linkAttachment: vi.fn(async () => null),
    deleteAttachment: vi.fn(async () => ({ deleted: true })) };
  const openChat = vi.fn();
  let shortcut!: (request: DesktopScreenshotRequest) => void;
  const captureScreenshot = vi.fn(async (hideWindow: boolean) => hideWindow ? { ok: true, data: png, type: 'image/png' } : null);
  const setScreenshotShortcuts = vi.fn(async () => []);
  vi.stubGlobal('setsunaDesktop', { desktop: {
    captureScreenshot, setScreenshotShortcuts, onKeyboardShortcutInput: () => () => {},
    onScreenshotShortcut: (listener: typeof shortcut) => { shortcut = listener; return () => {}; },
  } });
  const { result } = renderHook(() => {
    const session = useChatComposerSession('thread:current', client);
    useAppKeyboardShortcuts(useChatScreenshotShortcuts(session, true, openChat));
    return { shortcuts: useKeyboardShortcuts(), ...session };
  }, {
    wrapper: ({ children }) => <ToastProvider><KeyboardShortcutsProvider initialPlatform="darwin">{children}</KeyboardShortcutsProvider></ToastProvider>,
  });

  act(() => result.current.shortcuts.setBindings('chat.screenshot', ['Meta+KeyY']));
  expect(setScreenshotShortcuts).toHaveBeenLastCalledWith(expect.objectContaining({ capture: ['Meta+KeyY'] }));
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { metaKey: true, code: 'KeyY', key: 'y' }));
  });
  expect(captureScreenshot).toHaveBeenCalledExactlyOnceWith(false);
  expect(openChat).not.toHaveBeenCalled();
  expect(client.uploadAttachment).not.toHaveBeenCalled();

  act(() => result.current.shortcuts.setRecording(true));
  act(() => shortcut({ hideWindow: true }));
  expect(captureScreenshot).toHaveBeenCalledOnce();
  act(() => result.current.shortcuts.setRecording(false));
  // A hidden review composer must not leave an image for the next ordinary send.
  act(() => result.current.setDraft('Inspect changes', [], [], { sendIntent: 'review' }));
  await act(async () => shortcut({ hideWindow: true }));
  expect(captureScreenshot).toHaveBeenCalledTimes(2);
  act(() => result.current.setDraft('', [], [], { sendIntent: 'message', retrievingQueuedInput: true }));
  await act(async () => shortcut({ result: { ok: true, data: png, type: 'image/png' } }));
  expect(client.uploadAttachment).not.toHaveBeenCalled();
  expect(result.current.attachmentStore.getSnapshot().items).toEqual([]);
  expect(openChat).not.toHaveBeenCalled();

  act(() => result.current.setDraft('', [], [], { retrievingQueuedInput: false }));
  await act(async () => shortcut({ hideWindow: true }));
  await waitFor(() => expect(result.current.attachmentStore.getSnapshot().items[0]?.attachment).toEqual(image));
  expect(captureScreenshot.mock.calls).toEqual([[false], [true], [true]]);
  expect(client.uploadAttachment).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ data: png }));
  expect(openChat).toHaveBeenCalledOnce();
});
