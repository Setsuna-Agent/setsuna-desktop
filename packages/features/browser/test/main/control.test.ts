import type { KeyboardInputEvent, WebContents } from 'electron';
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import type {
  BrowserAutomation,
  BrowserAutomationSnapshot,
  BrowserDebuggerTransport,
  BrowserTypeOptions,
} from '../../src/main/cdp/automation.js';
import { DesktopBrowserController } from '../../src/main/control.js';

class FakeAutomation implements BrowserAutomation {
  async hasActiveMediaCapture(_signal: AbortSignal): Promise<boolean> { return false; }
  async setPageFrozen(_frozen: boolean): Promise<void> {}
  readonly calls: string[] = [];
  disposed = false;
  invalidated = 0;

  constructor(private readonly name = 'Inbox row') {}

  async snapshot(revision: number, _maxElements: number): Promise<BrowserAutomationSnapshot> {
    this.calls.push(`snapshot:${revision}`);
    return {
      elements: [{
        bounds: { height: 40, width: 400, x: 10, y: 50 },
        clickable: false,
        name: this.name,
        ref: `s${revision}:t0:n4`,
        role: 'text',
        tag: 'div',
      }],
      text: `${this.name} page`,
    };
  }

  async click(ref: string): Promise<string> {
    this.calls.push(`click:${ref}`);
    return `clicked ${ref}`;
  }

  async type(ref: string, options: BrowserTypeOptions): Promise<string> {
    this.calls.push(`type:${ref}:${options.text.length}`);
    return `typed ${ref}`;
  }

  async scroll(ref: string | undefined, deltaY: number): Promise<string> {
    this.calls.push(`scroll:${ref ?? 'page'}:${deltaY}`);
    return `scrolled ${deltaY}`;
  }

  async hasText(text: string): Promise<boolean> {
    this.calls.push(`has-text:${text}`);
    return text === this.name;
  }

  invalidate(): void {
    this.invalidated += 1;
  }

  dispose(): void {
    this.disposed = true;
  }
}

class FakeWebContents extends EventEmitter {
  captureCount = 0;
  readonly debugger = new FakeBrowserDebugger();
  deviceEmulation: unknown = null;
  focusCount = 0;
  hardReloadCount = 0;
  hostFocusCount = 0;
  readonly inputEvents: KeyboardInputEvent[] = [];
  reloadCount = 0;
  readonly hostWebContents = { id: 1, focus: () => { this.hostFocusCount += 1; } };
  userAgent = 'Desktop Chrome/140.0.0.0';
  readonly session = { getUserAgent: () => 'Desktop Chrome/140.0.0.0' };
  private destroyed = false;
  private loading = false;
  private title = 'Example';
  private url = 'https://example.com/';

  constructor(readonly id: number) {
    super();
  }

  getTitle(): string { return this.title; }
  getURL(): string { return this.url; }
  focus(): void { this.focusCount += 1; }
  isDestroyed(): boolean { return this.destroyed; }
  isLoading(): boolean { return this.loading; }
  reload(): void { this.reloadCount += 1; }
  reloadIgnoringCache(): void { this.hardReloadCount += 1; }
  sendInputEvent(event: KeyboardInputEvent): void { this.inputEvents.push(event); }

  async capturePage() {
    this.captureCount += 1;
    return {
      getSize: () => ({ height: 720, width: 1280 }),
      isEmpty: () => false,
      toPNG: () => Buffer.from('image'),
    };
  }

  disableDeviceEmulation(): void {
    this.deviceEmulation = null;
  }

  enableDeviceEmulation(parameters: unknown): void {
    this.deviceEmulation = parameters;
  }

  setUserAgent(userAgent: string): void {
    this.userAgent = userAgent;
  }

  async loadURL(url: string): Promise<void> {
    this.emit('did-start-navigation');
    this.url = url;
  }

  destroy(): void {
    this.destroyed = true;
    this.emit('destroyed');
  }
}

class FakeBrowserDebugger extends EventEmitter implements BrowserDebuggerTransport {
  attached = false;
  readonly commands: Array<{ method: string; params?: unknown }> = [];

  attach(): void {
    this.attached = true;
  }

  detach(): void {
    if (!this.attached) return;
    this.attached = false;
    this.emit('detach');
  }

  isAttached(): boolean {
    return this.attached;
  }

  async sendCommand(method: string, params?: unknown): Promise<unknown> {
    this.commands.push({ method, params });
    return {};
  }
}

function asWebContents(value: FakeWebContents): WebContents {
  return value as unknown as WebContents;
}

describe('DesktopBrowserController', () => {
  it('rejects annotation access from a different host renderer', async () => {
    const controller = new DesktopBrowserController({ createAutomation: () => new FakeAutomation() });
    const guest = new FakeWebContents(90);
    Object.assign(guest.hostWebContents, { id: 10 });
    const execute = vi.fn();
    Object.assign(guest, { executeJavaScriptInIsolatedWorld: execute });
    controller.registerTab('private-tab', guest as unknown as WebContents);
    await expect(controller.pickAnnotation('private-tab', 11)).rejects.toThrow('unavailable');
    expect(await controller.setAnnotationMarkers('private-tab', 11, { ids: [], visible: false })).toBe(false);
    await controller.cancelAnnotation('private-tab', 11);
    expect(await controller.getAnnotationAnchor('private-tab', 11, '27f0b1c9-8c70-452e-8cce-2dd7e029f084')).toBeNull();
    expect(await controller.captureAnnotationScreenshots('private-tab', 11, ['27f0b1c9-8c70-452e-8cce-2dd7e029f084'])).toBeNull();
    expect(guest.captureCount).toBe(0);
    expect(execute).not.toHaveBeenCalled();
    controller.clear();
  });

  it('pairs overlapping opens with their own guest after a conversation switch', async () => {
    const openTab = vi.fn((_request: { threadId: string; tabId: string; url: string }, sender: number | null) => sender);
    const controller = new DesktopBrowserController({ openTab, createAutomation: () => new FakeAutomation() });
    try {
      controller.threadTabs.visit(1, 'thread-a');
      controller.threadTabs.visit(1, 'thread-b');
      const open = (threadId: string) => controller.execute({ kind: 'open', threadId, url: 'example.com' });
      const first = open('thread-a');
      const second = open('thread-b');
      const [[a, senderA], [b, senderB]] = openTab.mock.calls;
      expect([senderA, senderB]).toEqual([1, 1]);
      const foreground = new FakeWebContents(12);
      controller.registerTab('manual', asWebContents(new FakeWebContents(11)));
      controller.registerTab(b.tabId, asWebContents(foreground), 'tab', 'thread-b');
      controller.setActiveTab(b.tabId, 1, 'thread-b');
      await expect(second).resolves.toMatchObject({ tabId: b.tabId, url: 'https://example.com/' });
      controller.registerTab(a.tabId, asWebContents(new FakeWebContents(13)), 'tab', 'thread-a');
      await expect(first).resolves.toMatchObject({ tabId: a.tabId, url: 'https://example.com/' });
      expect(a.tabId).not.toBe(b.tabId);
      for (const { tabId, threadId } of [a, b]) {
        await expect(controller.execute({ kind: 'tabs', threadId })).resolves.toMatchObject({ tabs: [{ id: tabId, active: true }] });
      }
      expect(controller.activeTabContents(1)).toBe(foreground);
    } finally { controller.clear(); }
  });

  it('keeps the live tab selected until the latest requested popup registers', async () => {
    const controller = new DesktopBrowserController({ createAutomation: () => new FakeAutomation() });
    const register = (tabId: string, guestId: number) => controller.registerTab(tabId, asWebContents(new FakeWebContents(guestId)), 'tab', 'thread-a');
    const snapshot = () => controller.execute({ threadId: 'thread-a', kind: 'snapshot' });
    try {
      register('source', 10);
      controller.setActiveTab('source', 1);
      const selection = controller.threadTabs.selectionFor('thread-a', 1);
      selection.expectPopup('abandoned');
      await expect(snapshot()).resolves.toMatchObject({ tabId: 'source' });

      selection.expectPopup('latest');
      register('abandoned', 11);
      await expect(snapshot()).resolves.toMatchObject({ tabId: 'source' });
      register('latest', 12);
      await expect(snapshot()).resolves.toMatchObject({ tabId: 'latest' });

      selection.expectPopup('late');
      controller.setActiveTab('source', 1);
      register('late', 13);
      await expect(snapshot()).resolves.toMatchObject({ tabId: 'source' });

      controller.setActiveTab('mounting', 1, 'thread-a');
      selection.expectPopup('dropped');
      register('mounting', 14);
      await expect(snapshot()).resolves.toMatchObject({ tabId: 'mounting' });
    } finally { controller.clear(); }
  });

  it('keeps a registered default when concurrent opens cancel, including early renderer selection', async () => {
    const openTab = vi.fn((_request: { tabId: string }) => 1);
    const controller = new DesktopBrowserController({ openTab, createAutomation: () => new FakeAutomation() });
    const start = (abort: AbortController) => controller.execute({ kind: 'open', threadId: 'chat', url: 'example.com' }, abort.signal);
    const snapshot = () => controller.execute({ kind: 'snapshot', threadId: 'chat' });
    const register = (id: string, guest: number) => controller.registerTab(id, asWebContents(new FakeWebContents(guest)), 'tab', 'chat');
    try {
      register('original', 10);
      controller.setActiveTab('original', 1);
      const abort = new AbortController();
      const cancelled = Promise.allSettled([start(abort), start(abort)]);
      const [[first], [second]] = openTab.mock.calls;
      controller.setActiveTab(first.tabId, 1, 'chat');
      controller.setActiveTab(second.tabId, 1, 'chat');
      abort.abort();
      expect((await cancelled).map(result => result.status)).toEqual(['rejected', 'rejected']);
      register(second.tabId, 11);
      await expect(snapshot()).resolves.toMatchObject({ tabId: 'original' });

      const later = new AbortController();
      const accepted = start(new AbortController());
      const rejected = start(later);
      const [{ tabId }] = openTab.mock.calls[2];
      register(tabId, 12);
      later.abort();
      await expect(rejected).rejects.toThrow();
      await expect(accepted).resolves.toMatchObject({ tabId });
      await expect(snapshot()).resolves.toMatchObject({ tabId });
    } finally { controller.clear(); }
  });

  it('routes background commands and early popups to their owner without taking input focus', async () => {
    const background = new FakeWebContents(10);
    const foreground = new FakeWebContents(11);
    const automation = new FakeAutomation();
    const controller = new DesktopBrowserController({ createAutomation: () => automation });
    try {
      const popup = vi.fn();
      controller.routeGuestPopup(asWebContents(background), popup);
      controller.threadTabs.visit(1, 'thread-a');
      controller.registerTab('a', asWebContents(background), 'tab', 'thread-a');
      expect(popup).toHaveBeenCalledExactlyOnceWith('thread-a', 'a');
      controller.setActiveTab('a', 1);
      controller.threadTabs.visit(1, 'thread-b');
      controller.registerTab('b', asWebContents(foreground), 'tab', 'thread-b');
      controller.setActiveTab('b', 1);

      await controller.execute({ threadId: 'thread-a', kind: 'navigate', url: 'example.org' });
      const page = await controller.execute({ threadId: 'thread-a', kind: 'snapshot' });
      if (page.kind !== 'snapshot') throw new Error('Expected a page snapshot');
      await controller.execute({ threadId: 'thread-a', kind: 'click', ref: page.elements[0].ref });
      await controller.execute({ threadId: 'thread-a', kind: 'key', key: 'Enter' });
      expect(background.inputEvents.map(event => event.type)).toEqual(['rawKeyDown', 'char', 'keyUp']);
      expect(background.getURL()).toBe('https://example.org/');
      expect(background.focusCount + background.hostFocusCount).toBe(0);
      expect(controller.activeTabContents(1)).toBe(foreground);
      await expect(controller.execute({ threadId: 'thread-a', kind: 'navigate', tabId: 'b', url: 'example.net' })).rejects.toThrow('not available in this conversation');
      expect(foreground.getURL()).toBe('https://example.com/');
      expect(foreground.inputEvents).toHaveLength(0);
      await expect(controller.execute({ threadId: 'new-thread', kind: 'tabs' })).resolves.toEqual({ kind: 'tabs', tabs: [] });
      await expect(controller.execute({ threadId: 'new-thread', kind: 'snapshot' })).rejects.toThrow('No controllable browser tab');
    } finally { controller.clear(); }
  });

  it('lists registered tabs, tracks the active tab, and disposes destroyed sessions', async () => {
    const automations = new Map<number, FakeAutomation>();
    const controller = new DesktopBrowserController({
      createAutomation: (contents) => {
        const automation = new FakeAutomation();
        automations.set(contents.id, automation);
        return automation;
      },
    });
    const first = new FakeWebContents(10);
    const second = new FakeWebContents(11);
    controller.registerTab('tab-1', asWebContents(first), 'tab', 'thread-a');
    controller.registerTab('tab-2', asWebContents(second), 'tab', 'thread-a');
    controller.setActiveTab('tab-2', 1);

    await expect(controller.execute({ threadId: 'thread-a', kind: 'tabs' })).resolves.toMatchObject({
      tabs: [
        { active: false, id: 'tab-1', url: 'https://example.com/' },
        { active: true, id: 'tab-2', url: 'https://example.com/' },
      ],
    });

    second.destroy();
    expect(automations.get(11)?.disposed).toBe(true);
    await expect(controller.execute({ threadId: 'thread-a', kind: 'tabs' })).resolves.toMatchObject({
      tabs: [{ active: false, id: 'tab-1' }],
    });
    await expect(controller.execute({ threadId: 'thread-a', kind: 'snapshot' })).rejects.toThrow('No controllable browser tab is selected');
  });

  it('retains each window selection while browser control follows focus and rejects a foreign target', async () => {
    let focused: number | null = 1;
    let lastFocused = 1;
    const controller = new DesktopBrowserController({ focusedSenderId: () => focused, focusHistory: () => [lastFocused],
      createAutomation: () => new FakeAutomation() });
    const first = new FakeWebContents(10); const second = new FakeWebContents(11);
    second.hostWebContents.id = 3;
    try {
      controller.registerTab('first', asWebContents(first), 'tab', 'thread-a'); controller.registerTab('second', asWebContents(second), 'tab', 'thread-a');
      controller.threadTabs.visit(1, 'thread-a');
      controller.threadTabs.visit(3, 'thread-a');
      expect(controller.setActiveTab('first', 1)).toBe(true);
      expect(controller.setActiveTab('second', 3)).toBe(true);
      expect(controller.activeTabContents(1)).toBe(first);
      expect(controller.activeTabContents(3)).toBe(second);
      expect(controller.setActiveTab('first', 3)).toBe(false);
      const active = async () => {
        const result = await controller.execute({ threadId: 'thread-a', kind: 'tabs' });
        return result.kind === 'tabs' ? result.tabs.find(tab => tab.active)?.id : null;
      };
      expect(await active()).toBe('first'); focused = lastFocused = 3;
      expect(await active()).toBe('second');
      controller.threadTabs.visit(3, 'another-chat');
      controller.setActiveTab('first', 1);
      controller.threadTabs.visit(1, null);
      lastFocused = 1;
      await expect(controller.execute({ threadId: 'thread-a', kind: 'snapshot' })).resolves.toMatchObject({ tabId: 'first' });
      lastFocused = 5;
      await expect(controller.execute({ threadId: 'thread-a', kind: 'snapshot' })).resolves.toMatchObject({ tabId: 'first' });
      controller.threadTabs.visit(1, 'thread-a');
      controller.threadTabs.visit(3, 'thread-a');
      // Return to the first window, then leave the app without changing either window's chat.
      lastFocused = 1; focused = null;
      const key = await controller.execute({ threadId: 'thread-a', kind: 'key', key: 'Enter' });
      expect(key).toMatchObject({ tabId: 'first' });
      expect([first.focusCount, first.hostFocusCount, second.focusCount]).toEqual([0, 0, 0]);
      focused = lastFocused = 3;
      controller.setActiveTab(null, 3, 'thread-a');
      expect(await active()).toBeUndefined();
      await expect(controller.execute({ threadId: 'thread-a', kind: 'navigate', url: 'example.org' })).rejects.toThrow('No controllable browser tab is selected');
      expect(first.getURL()).toBe('https://example.com/');
      expect(second.getURL()).toBe('https://example.com/');
      await expect(controller.execute({ threadId: 'thread-a', kind: 'snapshot', tabId: 'first' })).resolves.toMatchObject({ tabId: 'first' });
      controller.unregisterTab('first', first.id);
      controller.registerTab('first', asWebContents(first), 'tab', 'thread-a');
      expect(controller.activeTabContents(1)).toBe(first);
      controller.forgetWindow(1);
      expect(controller.activeTabContents(1)).toBeNull();
    } finally { controller.clear(); }
  });

  it('applies validated device emulation and mobile request identity to the registered guest', async () => {
    const contents = new FakeWebContents(12);
    const automation = new FakeAutomation();
    const controller = new DesktopBrowserController({ createAutomation: () => automation });
    controller.registerTab('tab-1', asWebContents(contents), 'tab', 'thread-a');
    const snapshot = await controller.execute({ threadId: 'thread-a', kind: 'snapshot', tabId: 'tab-1' });
    const snapshotRef = snapshot.kind === 'snapshot' ? snapshot.elements[0]?.ref : undefined;

    await expect(controller.setDeviceEmulation('tab-1', {
      deviceScaleFactor: 3,
      height: 852,
      mobile: true,
      scale: 0.75,
      userAgentProfile: 'ios-phone',
      width: 393,
    })).resolves.toBe(true);
    expect(automation.invalidated).toBe(1);
    await expect(controller.execute({ threadId: 'thread-a', kind: 'click', ref: snapshotRef!, tabId: 'tab-1' })).rejects.toThrow('is stale');
    expect(contents.deviceEmulation).toEqual({
      deviceScaleFactor: 3,
      scale: 0.75,
      screenPosition: 'mobile',
      screenSize: { height: 852, width: 393 },
      viewPosition: { x: 0, y: 0 },
      viewSize: { height: 852, width: 393 },
    });
    expect(contents.userAgent).toContain('iPhone');
    expect(contents.debugger.commands).toContainEqual({
      method: 'Emulation.setUserAgentOverride',
      params: expect.objectContaining({ platform: 'iPhone', userAgent: expect.stringContaining('iPhone') }),
    });
    expect(contents.debugger.commands).toContainEqual({
      method: 'Emulation.setTouchEmulationEnabled',
      params: { enabled: true, maxTouchPoints: 5 },
    });
    await expect(controller.setDeviceEmulation('tab-1', {
      deviceScaleFactor: 3,
      height: 852,
      mobile: true,
      scale: 0.75,
      userAgentProfile: 'ios-phone',
      width: 100,
    })).resolves.toBe(false);
    await expect(controller.setDeviceEmulation('tab-1', null)).resolves.toBe(true);
    expect(automation.invalidated).toBe(2);
    expect(contents.deviceEmulation).toBeNull();
    expect(contents.userAgent).toBe('Desktop Chrome/140.0.0.0');
    expect(contents.debugger.commands).toContainEqual({
      method: 'Emulation.setUserAgentOverride',
      params: { userAgent: '' },
    });
  });

  it('captures and reads a background tab without changing the active tab or input focus', async () => {
    const contents = new FakeWebContents(13);
    const foreground = new FakeWebContents(14);
    const controller = new DesktopBrowserController({ createAutomation: () => new FakeAutomation() });
    controller.registerTab('tab-1', asWebContents(contents), 'tab', 'thread-a');
    controller.registerTab('tab-2', asWebContents(foreground), 'tab', 'thread-a');
    controller.setActiveTab('tab-2', 1);

    await expect(controller.captureScreenshot('tab-1')).resolves.toEqual({
      dataUrl: 'data:image/png;base64,aW1hZ2U=',
      height: 720,
      mimeType: 'image/png',
      size: 5,
      width: 1280,
    });
    await expect(controller.execute({ threadId: 'thread-a', kind: 'screenshot', tabId: 'tab-1' })).resolves.toMatchObject({
      dataUrl: 'data:image/png;base64,aW1hZ2U=',
      height: 720,
      kind: 'screenshot',
      size: 5,
      tabId: 'tab-1',
      url: 'https://example.com/',
      width: 1280,
    });
    await expect(controller.execute({ threadId: 'thread-a', kind: 'snapshot', tabId: 'tab-1' })).resolves.toMatchObject({
      kind: 'snapshot',
      tabId: 'tab-1',
      text: 'Inbox row page',
    });
    await expect(controller.execute({ threadId: 'thread-a', kind: 'tabs' })).resolves.toMatchObject({
      tabs: [{ id: 'tab-1', active: false }, { id: 'tab-2', active: true }],
    });
    expect(contents.captureCount).toBe(2);
    expect(foreground.captureCount).toBe(0);
    expect(contents.focusCount).toBe(0);
    expect(contents.hostFocusCount).toBe(0);
    await expect(controller.captureScreenshot('../invalid')).resolves.toBeNull();
  });

  it('preserves capture failures for tools while retaining the UI null result', async () => {
    const contents = new FakeWebContents(15);
    const controller = new DesktopBrowserController({ createAutomation: () => new FakeAutomation() });
    controller.registerTab('tab-1', asWebContents(contents), 'tab', 'thread-a');
    const capture = vi.spyOn(contents, 'capturePage').mockRejectedValue(new Error('Guest render process exited.'));

    await expect(controller.execute({ threadId: 'thread-a', kind: 'screenshot', tabId: 'tab-1' })).rejects.toThrow('Guest render process exited.');
    await expect(controller.captureScreenshot('tab-1')).resolves.toBeNull();

    capture.mockResolvedValue({
      getSize: () => ({ height: 0, width: 0 }),
      isEmpty: () => true,
      toPNG: () => Buffer.alloc(0),
    });
    await expect(controller.execute({ threadId: 'thread-a', kind: 'screenshot', tabId: 'tab-1' })).rejects.toThrow('No rendered frame');
    capture.mockRestore();
  });

  it('reloads a registered tab with the requested cache policy', async () => {
    const contents = new FakeWebContents(14);
    const controller = new DesktopBrowserController({ createAutomation: () => new FakeAutomation() });
    controller.registerTab('tab-1', asWebContents(contents), 'tab', 'thread-a');

    expect(controller.tabIdForWebContents(contents.id)).toBe('tab-1');
    expect(controller.tabIdForWebContents(999)).toBeNull();
    expect(await controller.reloadTab('tab-1', 'normal')).toBe(true);
    expect(await controller.reloadTab('tab-1', 'hard')).toBe(true);
    expect(await controller.reloadTab('missing', 'normal')).toBe(false);
    expect(contents.reloadCount).toBe(1);
    expect(contents.hardReloadCount).toBe(1);
  });

  it('invalidates old snapshot refs and routes real-input commands through the tab adapter', async () => {
    const automation = new FakeAutomation('Mail subject');
    const contents = new FakeWebContents(20);
    const controller = new DesktopBrowserController({ createAutomation: () => automation });
    controller.registerTab('tab-1', asWebContents(contents), 'tab', 'thread-a');

    controller.threadTabs.visit(1, 'thread-a');
    controller.setActiveTab('tab-1', 1);
    await expect(controller.execute({ threadId: 'thread-a', kind: 'snapshot', maxElements: 10 })).resolves.toMatchObject({
      elements: [{ name: 'Mail subject', ref: 's1:t0:n4', role: 'text' }],
      kind: 'snapshot',
      tabId: 'tab-1',
    });
    await expect(controller.execute({ threadId: 'thread-a', kind: 'click', ref: 's1:t0:n4' })).resolves.toMatchObject({
      message: 'clicked s1:t0:n4',
    });
    await expect(controller.execute({ threadId: 'thread-a', kind: 'type', ref: 's1:t0:n4', text: 'hello' })).resolves.toMatchObject({
      message: 'typed s1:t0:n4',
    });
    await expect(controller.execute({ threadId: 'thread-a', deltaY: 700, kind: 'scroll' })).resolves.toMatchObject({
      message: 'scrolled 700',
    });
    await expect(controller.execute({ threadId: 'thread-a', key: 'Tab', kind: 'key', repeat: 2 })).resolves.toMatchObject({
      message: 'Dispatched Tab 2 times using Electron native keyboard input.',
    });
    expect(contents.focusCount).toBe(4);
    expect(contents.hostFocusCount).toBe(4);
    expect(contents.inputEvents).toEqual([
      { keyCode: 'Tab', modifiers: [], type: 'rawKeyDown' },
      { keyCode: 'Tab', modifiers: [], type: 'keyUp' },
      { keyCode: 'Tab', modifiers: [], type: 'rawKeyDown' },
      { keyCode: 'Tab', modifiers: [], type: 'keyUp' },
    ]);
    await expect(controller.execute({ threadId: 'thread-a', kind: 'wait', text: 'Mail subject', timeoutMs: 0 })).resolves.toMatchObject({
      matched: true,
    });

    await controller.execute({ threadId: 'thread-a', kind: 'snapshot' });
    await expect(controller.execute({ threadId: 'thread-a', kind: 'click', ref: 's1:t0:n4' })).rejects.toThrow('is stale');
    await controller.execute({ threadId: 'thread-a', kind: 'navigate', url: 'example.org' });
    expect(automation.invalidated).toBeGreaterThanOrEqual(1);
    await expect(controller.execute({ threadId: 'thread-a', kind: 'navigate', url: 'javascript:alert(1)' })).rejects.toThrow(
      'Unsupported browser URL protocol',
    );
    expect(automation.calls).toEqual(expect.arrayContaining([
      'click:s1:t0:n4',
      'type:s1:t0:n4:5',
      'scroll:page:700',
      'has-text:Mail subject',
    ]));
  });

  it('dispatches direction keys through the Electron guest input channel', async () => {
    const automation = new FakeAutomation();
    const contents = new FakeWebContents(21);
    const controller = new DesktopBrowserController({ createAutomation: () => automation });
    controller.registerTab('game', asWebContents(contents), 'tab', 'thread-a');
    controller.threadTabs.visit(1, 'thread-a');
    controller.setActiveTab('game', 1);

    await expect(controller.execute({
      threadId: 'thread-a',
      key: 'ArrowRight',
      kind: 'key',
      modifiers: ['Control', 'Shift'],
      repeat: 2,
    })).resolves.toMatchObject({
      message: 'Dispatched Control+Shift+ArrowRight 2 times using Electron native keyboard input.',
      tabId: 'game',
    });

    expect(contents.inputEvents).toEqual([
      { keyCode: 'Right', modifiers: ['control', 'shift'], type: 'rawKeyDown' },
      { keyCode: 'Right', modifiers: ['control', 'shift'], type: 'keyUp' },
      { keyCode: 'Right', modifiers: ['control', 'shift'], type: 'rawKeyDown' },
      { keyCode: 'Right', modifiers: ['control', 'shift'], type: 'keyUp' },
    ]);
    expect(contents.hostFocusCount).toBe(1);
    expect(contents.focusCount).toBe(1);
    expect(automation.calls).toEqual([]);
  });
});
