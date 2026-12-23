import { EventEmitter } from 'node:events';
import type { BrowserWindow } from 'electron';
import { expect, it, vi } from 'vitest';
import { ScreenshotShortcuts } from '../../../src/screenshot/screenshot-shortcuts.js';

function desktopWindow() {
  const send = vi.fn();
  const events = Object.assign(new EventEmitter(), {
    webContents: Object.assign(new EventEmitter(), { send }), isFocused: () => false,
  });
  return { window: events as unknown as BrowserWindow, send, events };
}

function nativeKeys() {
  const callbacks = new Map<string, () => void>();
  const keys = {
    isRegistered: (key: string) => callbacks.has(key),
    register: vi.fn((key: string, callback: () => void) => {
      if (key === 'Control+Alt+X') return false;
      callbacks.set(key, callback);
      return true;
    }),
    unregister: (key: string) => { callbacks.delete(key); },
  };
  return { keys, callbacks };
}

it('routes one system shortcut to the last focused desktop, pauses for recording, and releases only owned keys', () => {
  const { keys, callbacks } = nativeKeys();
  const summon = vi.fn();
  callbacks.set('Alt+Space', summon);
  const shortcuts = new ScreenshotShortcuts({ keys, captureWithoutWindow: vi.fn(), openWindow: vi.fn() });
  const a = desktopWindow(), b = desktopWindow();
  const bindings = { capture: ['Control+Alt+KeyS'], hideWindow: ['Control+Alt+Shift+KeyS'], recording: false };
  shortcuts.update(a.window, bindings);
  shortcuts.update(b.window, bindings);
  expect(keys.register).toHaveBeenCalledTimes(2);
  b.events.emit('focus');
  callbacks.get('Control+Alt+Shift+S')!();
  expect(b.send).toHaveBeenCalledExactlyOnceWith('desktop:screenshot-shortcut', { hideWindow: true });
  expect(a.send).not.toHaveBeenCalled();

  shortcuts.update(b.window, { ...bindings, recording: true });
  shortcuts.update(a.window, bindings);
  expect([...callbacks.keys()]).toEqual(['Alt+Space']);
  b.events.emit('closed');
  callbacks.get('Control+Alt+S')!();
  expect(a.send).toHaveBeenCalledExactlyOnceWith('desktop:screenshot-shortcut', { hideWindow: false });
  const failed = shortcuts.update(a.window, { ...bindings, capture: ['Alt+Space', 'Control+Alt+KeyX', 'F8'], hideWindow: [] });
  expect(failed).toEqual(['Alt+Space', 'Control+Alt+KeyX']);
  expect([...callbacks.keys()]).toEqual(['Alt+Space', 'F8']);
  callbacks.get('F8')!();
  expect(a.send).toHaveBeenCalledTimes(2);
  shortcuts.dispose();
  expect([...callbacks.keys()]).toEqual(['Alt+Space']);
  expect(callbacks.get('Alt+Space')).toBe(summon);
});

it('keeps capturing after the last Mac window closes and hands off only the confirmed image to a ready window once', async () => {
  const { keys, callbacks } = nativeKeys();
  const image = { ok: true, type: 'image/png', data: Uint8Array.of(137, 80, 78, 71) } as const;
  const captureWithoutWindow = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(image);
  const openWindow = vi.fn(async () => {});
  const shortcuts = new ScreenshotShortcuts({ keys, captureWithoutWindow, openWindow });
  const first = desktopWindow(), reopened = desktopWindow();
  const bindings = { capture: ['Alt+Meta+KeyS'], hideWindow: ['Alt+Shift+Meta+KeyS'], recording: false };
  shortcuts.update(first.window, bindings);
  first.events.emit('closed');
  callbacks.get('Alt+Command+S')!();
  await captureWithoutWindow.mock.results[0].value;
  expect(openWindow).not.toHaveBeenCalled();
  callbacks.get('Alt+Shift+Command+S')!();
  await vi.waitFor(() => expect(openWindow).toHaveBeenCalledOnce());
  shortcuts.update(reopened.window, bindings);
  shortcuts.update(reopened.window, bindings);
  expect(first.send).not.toHaveBeenCalled();
  expect(reopened.send).toHaveBeenCalledExactlyOnceWith('desktop:screenshot-shortcut', { result: image });
  shortcuts.dispose();
});
