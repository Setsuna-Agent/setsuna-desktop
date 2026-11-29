import { EventEmitter } from 'node:events';
import type { BrowserWindow, WebContents } from 'electron';
import { expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  clipboard: { writeText: vi.fn() },
  screen: { getCursorScreenPoint: vi.fn() },
  session: { fromPartition: () => ({ setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn(), on: vi.fn() }) },
}));
import { BrowserContextMenuSession } from '../../src/main/context-menu-session.js';
import { installEmbeddedBrowserWebviews } from '../../src/main/webview.js';
import { configureBrowserWebPreview } from '../../src/main/web-preview.js';
import { BROWSER_IPC_CHANNELS } from '../../src/contracts/bridge.js';
import { DESKTOP_BROWSER_PREVIEW_PARTITION } from '../../src/contracts/browser-control.js';

function windowFixture(isAllowedExtensionUrl?: (url: string) => boolean, tabId: string | null = null, shortcuts = new Set<string>()) {
  let destroyed = false;
  const contents = new EventEmitter();
  const window = Object.assign(new EventEmitter(), {
    isDestroyed: () => destroyed,
  }) as unknown as BrowserWindow;
  Object.defineProperty(window, 'webContents', { get: () => {
    if (destroyed) throw new TypeError('Object has been destroyed');
    return contents;
  } });
  const dispose = installEmbeddedBrowserWebviews({
    mainWindow: window,
    activeKeyboardShortcutBindings: () => shortcuts,
    browserTabIdForWebContents: () => tabId,
    interfaceLanguage: () => 'zh-CN',
    contextMenus: new BrowserContextMenuSession(vi.fn()),
    isAllowedExtensionUrl,
  });
  window.once('closed', dispose);
  return { contents, dispose, close: () => {
    destroyed = true;
    contents.emit('destroyed');
    window.emit('closed');
  } };
}

it('only attaches extension documents authorized by the installed-extension service', () => {
  const extensionUrl = `chrome-extension://${'a'.repeat(32)}/newtab.html`;
  const host = windowFixture((url) => url === extensionUrl);
  for (const [src, blocked] of [[extensionUrl, false], [`chrome-extension://${'b'.repeat(32)}/newtab.html`, true], ['file:///private/test', true]] as const) {
    const event = { preventDefault: vi.fn() };
    const preferences = { preload: '/desktop/preload.js', nodeIntegration: true, contextIsolation: false, sandbox: false };
    host.contents.emit('will-attach-webview', event, preferences, { src });
    expect(event.preventDefault).toHaveBeenCalledTimes(blocked ? 1 : 0);
    expect(preferences).toMatchObject({ nodeIntegration: false, contextIsolation: true, sandbox: true });
    expect(preferences.preload).toBeUndefined();
  }
  host.close();
});

it('isolates live previews and applies their navigation policy instead of tab hooks', async () => {
  const host = windowFixture(() => true, 'browser-tab');
  const partition = DESKTOP_BROWSER_PREVIEW_PARTITION;
  const attach = { preventDefault: vi.fn() };
  const preferences = { preload: '/desktop/preload.js', nodeIntegration: true, nodeIntegrationInSubFrames: true,
    webSecurity: false, allowRunningInsecureContent: true, session: undefined };
  const direct = { preventDefault: vi.fn() };
  host.contents.emit('will-attach-webview', direct, preferences, { src: 'https://example.test/', partition });
  expect(direct.preventDefault).toHaveBeenCalledOnce();
  host.contents.emit('will-attach-webview', attach, preferences, { src: 'about:blank', partition });
  expect(attach.preventDefault).not.toHaveBeenCalled();
  expect(preferences).toMatchObject({ nodeIntegration: false, nodeIntegrationInSubFrames: false, contextIsolation: true,
    webSecurity: true, allowRunningInsecureContent: false, sandbox: true });
  expect(preferences.preload).toBeUndefined();
  expect(preferences.session).toBeDefined();
  const send = vi.fn();
  const guest = Object.assign(new EventEmitter(), {
    stop: vi.fn(), loadURL: vi.fn().mockResolvedValue(undefined), isDestroyed: () => false, getURL: () => 'about:blank',
    session: preferences.session, setWindowOpenHandler: vi.fn(), getUserAgent: () => 'fixture',
    setAudioMuted: vi.fn(), hostWebContents: { isDestroyed: () => false, send },
  });
  host.contents.emit('did-attach-webview', {}, guest);
  expect(guest.setAudioMuted).toHaveBeenCalledWith(true);
  guest.emit('before-input-event', { preventDefault: vi.fn() }, { type: 'keyDown', code: 'KeyF', key: 'f', meta: true });
  expect(send).not.toHaveBeenCalled();
  expect(guest.setWindowOpenHandler.mock.calls[0][0]()).toEqual({ action: 'deny' });
  const native = guest as unknown as WebContents;
  const settings = { url: 'https://example.test/', networkAccess: false, interactive: false };
  const signal = new AbortController().signal;
  expect(await configureBrowserWebPreview(native, settings, signal)).toBe(false);
  expect(guest.loadURL).not.toHaveBeenCalled();
  expect(await configureBrowserWebPreview(native, { ...settings, networkAccess: true }, signal)).toBe(true);
  const redirect = { isMainFrame: true, url: 'https://redirect.test/', preventDefault: vi.fn() };
  guest.emit('will-redirect', redirect);
  expect(redirect.preventDefault).not.toHaveBeenCalled();
  await configureBrowserWebPreview(native, settings, signal);
  guest.emit('will-redirect', redirect);
  expect(redirect.preventDefault).toHaveBeenCalledOnce();
  for (const type of ['will-frame-navigate', 'will-redirect']) {
    const event = { isMainFrame: true, url: 'file:///private/test', preventDefault: vi.fn() };
    guest.emit(type, event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
  }
  host.close();
});

it('routes Ctrl+F and Command+F to the focused guest instead of forwarding chat search, without requiring active chat bindings', () => {
  const host = windowFixture(undefined, 'browser-tab', new Set(['Control+KeyT']));
  const send = vi.fn();
  const guest = Object.assign(new EventEmitter(), {
    id: 42, isFocused: vi.fn(() => true), setWindowOpenHandler: vi.fn(), hostWebContents: { isDestroyed: () => false, send },
  });
  host.contents.emit('did-attach-webview', {}, guest);
  const key = { type: 'keyDown', code: 'KeyF', key: 'f', alt: false, control: false, shift: false, meta: false,
    isAutoRepeat: false, isComposing: false, modifiers: [] };
  for (const modifier of ['control', 'meta']) {
    const event = { preventDefault: vi.fn() };
    guest.emit('before-input-event', event, { ...key, [modifier]: true });
    expect(event.preventDefault).toHaveBeenCalledOnce();
  }
  expect(send.mock.calls).toEqual([
    [BROWSER_IPC_CHANNELS.findInPageRequested, 'browser-tab'],
    [BROWSER_IPC_CHANNELS.findInPageRequested, 'browser-tab'],
  ]);
  for (const changes of [{ shift: true }, { alt: true }, { isComposing: true }, { isAutoRepeat: true }]) {
    const event = { preventDefault: vi.fn() };
    guest.emit('before-input-event', event, { ...key, control: true, ...changes });
    expect(event.preventDefault).not.toHaveBeenCalled();
  }
  guest.isFocused.mockReturnValue(false);
  guest.emit('before-input-event', { preventDefault: vi.fn() }, { ...key, key: 't', code: 'KeyT', control: true });
  expect(send).toHaveBeenCalledTimes(2);
  host.close();
});

it('cleans up a closed secondary window without touching the surviving window', () => {
  const primary = windowFixture();
  const secondary = windowFixture();
  expect(() => secondary.close()).not.toThrow();
  expect(secondary.contents.listenerCount('will-attach-webview')).toBe(0);
  expect(secondary.contents.listenerCount('did-attach-webview')).toBe(0);
  expect(primary.contents.listenerCount('will-attach-webview')).toBe(1);
  expect(primary.contents.listenerCount('did-attach-webview')).toBe(1);
  expect(() => primary.close()).not.toThrow();
});

it.each(['guest-first', 'window-first'])('releases guest listeners with %s destruction', (order) => {
  const host = windowFixture();
  let destroyed = false;
  const guest = Object.assign(new EventEmitter(), { setWindowOpenHandler: vi.fn() });
  Object.defineProperty(guest, 'id', { get: () => {
    if (destroyed) throw new TypeError('Object has been destroyed');
    return 42;
  } });
  host.contents.emit('did-attach-webview', {}, guest as unknown as WebContents);
  const destroyGuest = () => { destroyed = true; guest.emit('destroyed'); };
  if (order === 'guest-first') {
    expect(destroyGuest).not.toThrow();
    expect(host.close).not.toThrow();
  } else {
    expect(host.close).not.toThrow();
    expect(destroyGuest).not.toThrow();
  }
  expect(guest.eventNames()).toEqual([]);
  expect(host.dispose).not.toThrow();
});
