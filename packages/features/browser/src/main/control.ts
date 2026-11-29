import { randomUUID } from 'node:crypto';
import type {
  BrowserControlPort,
  BrowserControlRequest,
  DesktopBrowserControlCommand,
  DesktopBrowserControlResult,
  DesktopBrowserDeviceEmulation,
  DesktopBrowserDeviceUserAgentProfile,
  DesktopBrowserKeyModifier,
  BrowserReloadMode,
  BrowserWindowOpenMode,
  DesktopBrowserScreenshot,
  DesktopBrowserTab,
  BrowserAnnotationMarkers,
  BrowserAnnotationAnchor,
  BrowserAnnotationTarget,
  BrowserPageSleepState,
  BrowserPageSleepResult,
} from '../contracts/index.js';
import type { WebContents } from 'electron';
import { CurrentTabNavigations } from './current-tab-navigation.js';
import { BROWSER_IPC_CHANNELS, type BrowserOpenNewTabRequest, type BrowserPanelTarget } from '../contracts/bridge.js';
import {
  ElectronBrowserCdpAutomation,
  type BrowserAutomation,
  type BrowserDebuggerTransport,
} from './cdp/automation.js';
import {
  ElectronBrowserCdpDeviceEmulator,
  resolveBrowserUserAgentOverride,
  type BrowserDeviceEmulator,
} from './cdp/device-emulation.js';
import { dispatchNativeBrowserKey, typeNativeBrowserCharacters } from './native-keyboard.js';
import { BrowserThreadTabs } from './thread-tabs.js';
import { BrowserAnnotationSession } from './annotations/session.js';
import { BrowserPasswordSession } from './passwords/session.js';
import type { BrowserPasswordStore } from './passwords/store.js';
import type { BrowserPreferences } from '../contracts/settings.js';
import type { BrowserPageLifecycle } from './page-lifecycle.js';
import { createBrowserPageLifecycle } from './page-lifecycle-session.js';

type RegisteredBrowserTab = {
  threadId: string | null;
  windowOpenMode: BrowserWindowOpenMode;
  annotations: BrowserAnnotationSession;
  passwords: BrowserPasswordSession | null;
  automation: BrowserAutomation;
  lifecycle: BrowserPageLifecycle;
  contents: WebContents;
  defaultUserAgent: string;
  deviceEmulator: BrowserDeviceEmulator;
  destroyedListener: () => void;
  processGoneListener: () => void;
  navigationListener: (_event: unknown, _url: string, _inPlace: boolean, isMainFrame: boolean) => void;
};

const desktopBrowserDeviceUserAgentProfiles = new Set<DesktopBrowserDeviceUserAgentProfile>([
  'android-phone',
  'desktop',
  'ios-phone',
  'ios-tablet',
  'windows-desktop',
]);

type BrowserTarget = [tabId: string, entry: RegisteredBrowserTab];
type OpenThreadTab = (request: Pick<BrowserOpenNewTabRequest, 'layoutThreadId' | 'ownerKind'> & {
  threadId: string; tabId: string; url: string;
}, preferredSender: number | null) => number | null;
export type OpenGuestPopup = (threadId: string | null, openerTabId?: string, currentGuest?: WebContents) => void;

/** 维护渲染进程标签页 ID 到 Electron 来宾 WebContents 的可信映射。 */
export class DesktopBrowserController implements BrowserControlPort {
  readonly threadTabs = new BrowserThreadTabs();
  private readonly selectedTabs = new Map<number, string | null>();
  private lastActiveSenderId: number | null = null;
  private readonly focusedSenderId?: () => number | null;
  private readonly focusHistory: () => readonly number[];
  private readonly createAutomation: (contents: WebContents) => BrowserAutomation;
  private readonly createDeviceEmulator: (contents: WebContents) => BrowserDeviceEmulator;
  private readonly openTab: OpenThreadTab | null;
  private readonly passwordStore: BrowserPasswordStore | null;
  private readonly preferences?: () => BrowserPreferences;
  private readonly snapshotRevisions = new Map<string, number>();
  private readonly tabs = new Map<string, RegisteredBrowserTab>();
  private pendingPopups = new WeakMap<WebContents, OpenGuestPopup[]>();
  private readonly currentTabNavigations = new CurrentTabNavigations();
  private readonly extensionPanelOpeners = new WeakMap<WebContents, { native: WebContents | null; panelTarget?: BrowserPanelTarget }>();

  constructor(options: {
    createAutomation?: (contents: WebContents) => BrowserAutomation;
    createDeviceEmulator?: (contents: WebContents) => BrowserDeviceEmulator;
    openTab?: OpenThreadTab;
    passwordStore?: BrowserPasswordStore;
    preferences?: () => BrowserPreferences;
    focusedSenderId?: () => number | null;
    focusHistory?: () => readonly number[];
  } = {}) {
    this.createAutomation = options.createAutomation ?? ((contents) =>
      new ElectronBrowserCdpAutomation(contents.debugger as unknown as BrowserDebuggerTransport, {
        isFocused: () => this.isVisibleGuest(contents) && contents.isFocused(),
        typeCharacters: (text, signal) => typeNativeBrowserCharacters(contents, text, signal),
        submit: () => { dispatchNativeBrowserKey(contents, { key: 'Enter', modifiers: [], repeat: 1 }); },
      }));
    this.createDeviceEmulator = options.createDeviceEmulator ?? ((contents) =>
      new ElectronBrowserCdpDeviceEmulator(contents.debugger as unknown as BrowserDebuggerTransport));
    this.openTab = options.openTab ?? null;
    this.passwordStore = options.passwordStore ?? null;
    this.preferences = options.preferences;
    this.focusedSenderId = options.focusedSenderId;
    this.focusHistory = options.focusHistory ?? (() => {
      const focused = this.focusedSender();
      return focused === null ? [] : [focused];
    });
  }

  registerTab(tabId: string, contents: WebContents, windowOpenMode: BrowserWindowOpenMode = 'tab', threadId: string | null = null): boolean {
    const normalizedTabId = normalizeTabId(tabId);
    const current = this.tabs.get(normalizedTabId);
    if (current && (current.contents.hostWebContents?.id !== contents.hostWebContents?.id
      || (current.threadId !== null && current.threadId !== threadId))) return false;
    if (current?.contents.id === contents.id && !contents.isDestroyed()) {
      current.windowOpenMode = windowOpenMode;
      current.threadId = threadId;
      this.threadTabs.registered(threadId, contents.hostWebContents?.id, normalizedTabId);
      if (windowOpenMode === 'current-tab') this.currentTabNavigations.registered(normalizedTabId, contents);
      return true;
    }
    const existingId = this.tabIdForWebContents(contents.id);
    if (existingId && existingId !== normalizedTabId) return false;
    this.unregisterTab(normalizedTabId);
    const automation = this.createAutomation(contents);
    const lifecycle = createBrowserPageLifecycle(normalizedTabId, contents, automation);
    const annotations = new BrowserAnnotationSession(contents);
    const deviceEmulator = this.createDeviceEmulator(contents);
    const defaultUserAgent = contents.session.getUserAgent();
    const destroyedListener = () => this.unregisterTab(normalizedTabId, contents.id);
    const processGoneListener = () => {
      this.invalidateSnapshot(normalizedTabId, automation);
      annotations.dispose();
      // The WebContents survives process termination and can be reloaded. Clear
      // frozen state without attaching CDP to a renderer that no longer exists.
      lifecycle.reset();
    };
    const navigationListener = (_event: unknown, _url: string, _inPlace: boolean, isMainFrame: boolean) => {
      this.invalidateSnapshot(normalizedTabId, automation);
      if (isMainFrame !== false) {
        annotations.dispose();
        void lifecycle.setSuspended(false);
      }
    };
    contents.once('destroyed', destroyedListener);
    contents.on('render-process-gone', processGoneListener);
    contents.on('did-start-navigation', navigationListener);
    this.tabs.set(normalizedTabId, {
      threadId,
      windowOpenMode,
      annotations,
      passwords: this.passwordStore ? new BrowserPasswordSession(normalizedTabId, contents, this.passwordStore, this.preferences) : null,
      automation,
      lifecycle,
      contents,
      defaultUserAgent,
      deviceEmulator,
      destroyedListener,
      processGoneListener,
      navigationListener,
    });
    this.snapshotRevisions.set(normalizedTabId, 0);
    if (windowOpenMode === 'current-tab') this.currentTabNavigations.registered(normalizedTabId, contents);
    this.threadTabs.registered(threadId, contents.hostWebContents?.id, normalizedTabId);
    const popups = this.pendingPopups.get(contents);
    this.pendingPopups.delete(contents);
    for (const open of popups ?? []) this.routeGuestPopup(contents, open);
    return true;
  }

  windowOpenModeForWebContents(webContentsId: number): BrowserWindowOpenMode {
    const tabId = this.tabIdForWebContents(webContentsId);
    return tabId ? this.tabs.get(tabId)!.windowOpenMode : 'tab';
  }

  unregisterTab(tabId: string, expectedWebContentsId?: number): void {
    const entry = this.tabs.get(tabId);
    if (!entry || (expectedWebContentsId !== undefined && entry.contents.id !== expectedWebContentsId)) return;
    entry.contents.off('destroyed', entry.destroyedListener);
    entry.contents.off('render-process-gone', entry.processGoneListener);
    entry.contents.off('did-start-navigation', entry.navigationListener);
    entry.lifecycle.dispose();
    entry.automation.dispose();
    entry.annotations.dispose();
    entry.passwords?.dispose();
    entry.deviceEmulator.dispose();
    this.tabs.delete(tabId);
    this.snapshotRevisions.delete(tabId);
  }

  setActiveTab(tabId: string | null, senderId: number, threadId?: string | null): boolean {
    const selected = tabId ? normalizeTabId(tabId) : null;
    const entry = selected ? this.tabs.get(selected) : undefined;
    if (entry && (entry.contents.hostWebContents?.id !== senderId || (entry.threadId && threadId && entry.threadId !== threadId))) return false;
    const owner = threadId ?? entry?.threadId;
    if (owner) this.threadTabs.selectionFor(owner, senderId).setActive(selected, entry?.threadId === owner);
    // The renderer's selection can precede native registration or survive guest
    // replacement. Keep it per owner until that renderer clears it or closes.
    this.selectedTabs.set(senderId, selected);
    this.lastActiveSenderId = senderId;
    return true;
  }

  activeTabContents(senderId: number): WebContents | null {
    const selected = this.selectedTabs.get(senderId);
    const contents = selected ? this.tabs.get(selected)?.contents : undefined;
    return contents && !contents.isDestroyed() && contents.hostWebContents?.id === senderId ? contents : null;
  }

  forgetWindow(senderId: number): void {
    this.currentTabNavigations.clear(senderId);
    this.selectedTabs.delete(senderId);
    this.threadTabs.forgetWindow(senderId);
  }

  getPageSleepState(tabId: string, senderId: number): BrowserPageSleepState | null {
    const entry = this.annotationTab(tabId, senderId);
    return entry ? { tabId, suspended: entry.lifecycle.isSuspended } : null;
  }

  setPageSuspended(tabId: string, senderId: number, suspended: boolean, signal?: AbortSignal): Promise<BrowserPageSleepResult> {
    const entry = this.annotationTab(tabId, senderId);
    return entry?.lifecycle.setSuspended(suspended, signal) ?? Promise.resolve({ suspended: false, blocker: 'unavailable' });
  }

  routeGuestPopup(contents: WebContents, open: OpenGuestPopup): void {
    const source = this.extensionPanelOpeners.get(contents);
    if (source) {
      // A window-wide panel stays alive when all its slots are hidden. It has no conversation to open into then.
      if (source.native && !source.native.isDestroyed()) this.routeGuestPopup(source.native, open);
      else if (source.panelTarget?.windowOpenMode === 'current-tab') {
        const host = contents.hostWebContents;
        if (host) this.currentTabNavigations.prepare(host, source.panelTarget.tabId, guest => open(null, undefined, guest));
      } else if (source.panelTarget) open(source.panelTarget.threadId, source.panelTarget.tabId);
      return;
    }
    const tabId = this.tabIdForWebContents(contents.id);
    if (tabId) {
      const tab = this.tabs.get(tabId)!;
      if (tab.windowOpenMode === 'current-tab') open(tab.threadId, undefined, contents);
      else open(tab.threadId, tabId);
      return;
    }
    // Inline scripts can request a popup before dom-ready registers the opener's owner.
    const pending = this.pendingPopups.get(contents) ?? [];
    pending.push(open);
    this.pendingPopups.set(contents, pending);
  }

  setExtensionPanelOpener(guest: WebContents, opener: WebContents | null, panelTarget?: BrowserPanelTarget | null): void {
    // Extension panels are never agent tabs. Resolve early popups once their host identifies them.
    if (guest === opener || this.tabIdForWebContents(guest.id)) return;
    if (opener && (this.extensionPanelOpeners.has(opener) || opener.hostWebContents?.id !== guest.hostWebContents?.id)) return;
    this.extensionPanelOpeners.set(guest, { native: opener, panelTarget: !opener && panelTarget
      ? { tabId: normalizeTabId(panelTarget.tabId), threadId: panelTarget.threadId ?? null, windowOpenMode: panelTarget.windowOpenMode } : undefined });
    const pending = this.pendingPopups.get(guest);
    this.pendingPopups.delete(guest);
    for (const open of pending ?? []) this.routeGuestPopup(guest, open);
  }

  private focusedSender(): number | null {
    return this.focusedSenderId ? this.focusedSenderId() : this.lastActiveSenderId;
  }

  passwordSession(tabId: string, senderId: number): BrowserPasswordSession | null {
    const entry = this.tabs.get(tabId);
    return entry && !entry.contents.isDestroyed() && entry.contents.hostWebContents?.id === senderId ? entry.passwords : null;
  }

  refreshPasswordPreferences(): void {
    for (const entry of this.tabs.values()) entry.passwords?.refreshPreferences();
  }

  requestFindInPage(tabId: string, senderId: number): boolean {
    const contents = this.tabs.get(tabId)?.contents;
    const host = contents?.hostWebContents;
    if (!contents || contents.isDestroyed() || !host || host.id !== senderId || host.isDestroyed()) return false;
    host.send(BROWSER_IPC_CHANNELS.findInPageRequested, tabId);
    return true;
  }

  pickAnnotation(tabId: string, senderId: number, signal?: AbortSignal): Promise<BrowserAnnotationTarget | null> {
    const entry = this.annotationTab(tabId, senderId);
    if (!entry) return Promise.reject(new Error('Browser annotation tab is unavailable.'));
    return entry.lifecycle.run(() => entry.annotations.pick(signal));
  }

  cancelAnnotation(tabId: string, senderId: number): Promise<void> {
    const entry = this.annotationTab(tabId, senderId);
    return entry && !entry.lifecycle.isSuspended ? entry.annotations.cancel() : Promise.resolve();
  }

  setAnnotationMarkers(tabId: string, senderId: number, markers: BrowserAnnotationMarkers, signal?: AbortSignal): Promise<boolean> {
    const entry = this.annotationTab(tabId, senderId);
    // Marker/anchor refreshes follow viewport visibility and must never wake a sleeping page.
    return entry && !entry.lifecycle.isSuspended ? entry.lifecycle.run(() => entry.annotations.sync(markers, signal)) : Promise.resolve(false);
  }

  getAnnotationAnchor(tabId: string, senderId: number, annotationId: string, signal?: AbortSignal): Promise<BrowserAnnotationAnchor | null> {
    const entry = this.annotationTab(tabId, senderId);
    return entry && !entry.lifecycle.isSuspended ? entry.lifecycle.run(() => entry.annotations.anchor(annotationId, signal)) : Promise.resolve(null);
  }

  private annotationTab(tabId: string, senderId: number): RegisteredBrowserTab | null {
    const entry = this.tabs.get(tabId);
    return entry && !entry.contents.isDestroyed() && entry.contents.hostWebContents?.id === senderId ? entry : null;
  }

  async captureAnnotationScreenshots(tabId: string, senderId: number, annotationIds: readonly string[], signal?: AbortSignal): Promise<DesktopBrowserScreenshot[] | null> {
    const entry = this.annotationTab(tabId, senderId);
    if (!entry) return null;
    // Capture only the guest surface: the host's editor and dock are not part of this image.
    return entry.lifecycle.run(() => entry.annotations.captureScreenshots(annotationIds, () => captureBrowserScreenshot(entry.contents), signal)).catch(() => null);
  }

  tabIdForWebContents(webContentsId: number): string | null {
    for (const [tabId, entry] of this.tabs) {
      if (entry.contents.id === webContentsId && !entry.contents.isDestroyed()) return tabId;
    }
    return null;
  }

  async reloadTab(tabId: string, mode: BrowserReloadMode): Promise<boolean> {
    let entry: RegisteredBrowserTab | undefined;
    try {
      entry = this.tabs.get(normalizeTabId(tabId));
    } catch {
      return false;
    }
    if (!entry || entry.contents.isDestroyed()) return false;
    try {
      const target = entry;
      await target.lifecycle.run(() => {
        if (mode === 'hard') target.contents.reloadIgnoringCache();
        else target.contents.reload();
      });
      return true;
    } catch {
      // 快捷键到达主进程前，标签页可能已经关闭或被替换。
      return false;
    }
  }

  async captureScreenshot(tabId: string): Promise<DesktopBrowserScreenshot | null> {
    let entry: RegisteredBrowserTab | undefined;
    try {
      entry = this.tabs.get(normalizeTabId(tabId));
    } catch {
      return null;
    }
    if (!entry || entry.contents.isDestroyed()) return null;

    const target = entry;
    return target.lifecycle.run(() => captureBrowserScreenshot(target.contents)).catch(() => null);
  }

  async setDeviceEmulation(tabId: string, emulation: DesktopBrowserDeviceEmulation | null): Promise<boolean> {
    let entry: RegisteredBrowserTab | undefined;
    try {
      entry = this.tabs.get(normalizeTabId(tabId));
    } catch {
      return false;
    }
    if (!entry || entry.contents.isDestroyed()) return false;
    try {
      if (emulation === null) {
        entry.contents.disableDeviceEmulation();
        entry.contents.setUserAgent(entry.defaultUserAgent);
        await entry.deviceEmulator.apply(null);
        this.invalidateSnapshot(tabId, entry.automation);
        return true;
      }
      const normalized = normalizeDeviceEmulation(emulation);
      if (!normalized) return false;
      const userAgent = resolveBrowserUserAgentOverride(normalized.userAgentProfile, entry.defaultUserAgent);
      entry.contents.setUserAgent(userAgent?.userAgent ?? entry.defaultUserAgent);
      entry.contents.enableDeviceEmulation({
        deviceScaleFactor: normalized.deviceScaleFactor,
        scale: normalized.scale,
        screenPosition: normalized.mobile ? 'mobile' : 'desktop',
        screenSize: { height: normalized.height, width: normalized.width },
        viewPosition: { x: 0, y: 0 },
        viewSize: { height: normalized.height, width: normalized.width },
      });
      await entry.deviceEmulator.apply({ touch: normalized.mobile, userAgent });
      // viewport 与节点坐标来自最近一次快照，设备模式变化后必须一起失效。
      this.invalidateSnapshot(tabId, entry.automation);
      return true;
    } catch {
      // 应用覆盖配置期间，来宾页面可能会分离，或其 CDP 会话可能会被替换。
      this.invalidateSnapshot(tabId, entry.automation);
      return false;
    }
  }

  clear(): void {
    this.currentTabNavigations.clear();
    this.pendingPopups = new WeakMap();
    for (const tabId of [...this.tabs.keys()]) this.unregisterTab(tabId);
    this.selectedTabs.clear(); this.lastActiveSenderId = null;
    this.threadTabs.clear();
  }

  async execute(command: BrowserControlRequest, signal?: AbortSignal): Promise<DesktopBrowserControlResult> {
    throwIfAborted(signal);
    const { threadId } = command;
    if (command.kind === 'extensions' || command.kind === 'install-extension') {
      throw new Error('Extension commands require the browser extension service.');
    }
    // Losing OS focus must not change a command's default tab or grant foreground input.
    if (command.parentThreadId) this.threadTabs.setSubagentParent(threadId, command.parentThreadId);
    const senderId = this.threadTabs.windowFor(threadId, this.focusHistory(), command.kind === 'open' ? 'open' : 'control');
    if (command.kind === 'open') return this.open(command, senderId, signal);
    const selected = this.threadTabs.selected(threadId, senderId);
    this.removeDestroyedTabs();
    if (command.kind === 'tabs') return { kind: 'tabs', tabs: this.listTabs(threadId, selected) };
    const tabId = command.tabId === undefined ? selected : normalizeTabId(command.tabId);
    const entry = tabId ? this.tabs.get(tabId) : undefined;
    if (!tabId || !entry || entry.threadId !== threadId) {
      if (command.tabId === undefined) throw new Error('No controllable browser tab is selected in this conversation. Open or select a browser tab.');
      throw new Error(`Browser tab ${tabId} is not available in this conversation.`);
    }
    return entry.lifecycle.run(() => {
      // Waking a guest is asynchronous. Its owner and registration must still match at dispatch.
      if (this.tabs.get(tabId) !== entry || entry.threadId !== threadId) throw new Error('Browser tab was replaced.');
      throwIfAborted(signal);
      return this.executeOnTab(command, [tabId, entry], signal);
    });
  }

  private executeOnTab(
    command: Extract<DesktopBrowserControlCommand, { tabId?: string }>,
    target: BrowserTarget,
    signal?: AbortSignal,
  ): Promise<DesktopBrowserControlResult> {
    switch (command.kind) {
      case 'snapshot':
        return this.snapshot(target, command.maxElements, signal);
      case 'screenshot':
        return this.screenshot(target, signal);
      case 'click':
        return this.click(target, command.ref, signal);
      case 'type':
        return this.type(target, command.ref, normalizeTextInput(command.text), command.clear, command.submit, signal);
      case 'scroll':
        return this.scroll(target, command.ref, command.deltaY, signal);
      case 'key':
        return this.key(target, command.key, command.modifiers, command.repeat, signal);
      case 'navigate':
        return this.navigate(target, command.url, signal);
      case 'wait':
        return this.wait(target, command.text, command.timeoutMs, signal);
    }
  }

  private listTabs(threadId: string, selected: string | null): DesktopBrowserTab[] {
    return [...this.tabs].filter(([, entry]) => entry.threadId === threadId).map(([id, { contents }]) => ({
      active: id === selected,
      id,
      loading: contents.isLoading(),
      title: contents.getTitle() || browserHostLabel(contents.getURL()),
      url: contents.getURL(),
    }));
  }

  private async open(command: Extract<BrowserControlRequest, { kind: 'open' }>, preferredSender: number | null, signal?: AbortSignal): Promise<DesktopBrowserControlResult> {
    const { threadId, parentThreadId } = command;
    const url = normalizeBrowserUrl(command.url);
    const tabId = `browser-${randomUUID()}`;
    const layoutThread = parentThreadId ?? (preferredSender === null ? threadId : this.threadTabs.layoutThread(preferredSender, threadId));
    const sender = this.openTab?.({ threadId, tabId, url, ...(layoutThread !== threadId
      ? { layoutThreadId: layoutThread, ownerKind: parentThreadId ? 'subagent' : 'side' } : {}) }, preferredSender);
    if (sender == null) throw new Error('The desktop renderer is not available to open a browser tab.');
    const selection = this.threadTabs.selectionFor(threadId, sender);
    selection.expectOpen(tabId);
    try {
      // A manual open or another agent can register first. Only accept the guest for this request.
      const deadline = Date.now() + 10_000;
      do {
        throwIfAborted(signal);
        const entry = this.tabs.get(tabId);
        if (entry?.threadId === threadId && entry.contents.hostWebContents?.id === sender && !entry.contents.isDestroyed()) {
          selection.registered(tabId);
          return { kind: 'action', message: `Opened ${url} in a new side-browser tab.`, tabId, url };
        }
        await abortableDelay(Math.min(50, deadline - Date.now()), signal);
      } while (Date.now() < deadline);
      throw new Error('Timed out waiting for the new browser tab to attach.');
    } finally {
      selection.finishOpen(tabId);
    }
  }

  private async snapshot(
    [tabId, entry]: BrowserTarget,
    requestedMaxElements: number | undefined,
    signal?: AbortSignal,
  ): Promise<DesktopBrowserControlResult> {
    const { contents } = entry;
    const maxElements = clampInteger(requestedMaxElements ?? 150, 1, 300);
    const revision = (this.snapshotRevisions.get(tabId) ?? 0) + 1;
    this.snapshotRevisions.set(tabId, revision);
    const snapshot = await entry.automation.snapshot(revision, maxElements, signal);
    return {
      elements: snapshot.elements,
      kind: 'snapshot',
      tabId,
      text: snapshot.text,
      title: contents.getTitle() || browserHostLabel(contents.getURL()),
      url: contents.getURL(),
    };
  }

  private async screenshot(
    [tabId, entry]: BrowserTarget,
    signal?: AbortSignal,
  ): Promise<DesktopBrowserControlResult> {
    throwIfAborted(signal);
    const screenshot = await captureBrowserScreenshot(entry.contents);
    throwIfAborted(signal);
    return {
      ...screenshot,
      kind: 'screenshot',
      tabId,
      title: entry.contents.getTitle() || browserHostLabel(entry.contents.getURL()),
      url: entry.contents.getURL(),
    };
  }

  private async click(
    [tabId, entry]: BrowserTarget,
    ref: string,
    signal?: AbortSignal,
  ): Promise<DesktopBrowserControlResult> {
    assertCurrentSnapshotRef(this.snapshotRevisions, tabId, ref);
    this.focusVisibleGuest(entry, signal);
    const message = await entry.automation.click(ref, signal);
    return { kind: 'action', message, tabId, url: entry.contents.getURL() };
  }

  private async type(
    [tabId, entry]: BrowserTarget,
    ref: string,
    text: string,
    clear: boolean | undefined,
    submit: boolean | undefined,
    signal?: AbortSignal,
  ): Promise<DesktopBrowserControlResult> {
    assertCurrentSnapshotRef(this.snapshotRevisions, tabId, ref);
    this.focusVisibleGuest(entry, signal);
    const message = await entry.automation.type(ref, {
      clear: clear ?? true,
      submit: submit ?? false,
      text,
    }, signal);
    return { kind: 'action', message, tabId, url: entry.contents.getURL() };
  }

  private async scroll(
    [tabId, entry]: BrowserTarget,
    ref: string | undefined,
    requestedDeltaY: number | undefined,
    signal?: AbortSignal,
  ): Promise<DesktopBrowserControlResult> {
    if (ref) assertCurrentSnapshotRef(this.snapshotRevisions, tabId, ref);
    const deltaY = clampInteger(requestedDeltaY ?? 600, -4_000, 4_000);
    this.focusVisibleGuest(entry, signal);
    const message = await entry.automation.scroll(ref, deltaY, signal);
    return { kind: 'action', message, tabId, url: entry.contents.getURL() };
  }

  private async key(
    [tabId, entry]: BrowserTarget,
    rawKey: string,
    rawModifiers: DesktopBrowserKeyModifier[] | undefined,
    requestedRepeat: number | undefined,
    signal?: AbortSignal,
  ): Promise<DesktopBrowserControlResult> {
    const options = {
      key: normalizeBrowserKey(rawKey),
      modifiers: normalizeKeyModifiers(rawModifiers),
      repeat: clampInteger(requestedRepeat ?? 1, 1, 20),
    };
    this.focusVisibleGuest(entry, signal);
    const message = dispatchNativeBrowserKey(entry.contents, options, signal);
    return { kind: 'action', message, tabId, url: entry.contents.getURL() };
  }

  private async navigate(
    [tabId, entry]: BrowserTarget,
    rawUrl: string,
    signal?: AbortSignal,
  ): Promise<DesktopBrowserControlResult> {
    const { contents } = entry;
    const url = normalizeBrowserUrl(rawUrl);
    this.invalidateSnapshot(tabId, entry.automation);
    throwIfAborted(signal);
    await contents.loadURL(url);
    throwIfAborted(signal);
    return { kind: 'action', message: `Navigated to ${url}.`, tabId, url: contents.getURL() || url };
  }

  private async wait(
    [tabId, entry]: BrowserTarget,
    rawText: string | undefined,
    requestedTimeoutMs: number | undefined,
    signal?: AbortSignal,
  ): Promise<DesktopBrowserControlResult> {
    const { contents } = entry;
    const timeoutMs = clampInteger(requestedTimeoutMs ?? 2_000, 0, 10_000);
    const text = rawText?.trim();
    if (!text) {
      await abortableDelay(timeoutMs, signal);
      return { kind: 'wait', matched: true, tabId, url: contents.getURL() };
    }
    if (text.length > 500) throw new Error('Browser wait text is too long.');
    const deadline = Date.now() + timeoutMs;
    do {
      throwIfAborted(signal);
      if (await entry.automation.hasText(text, signal)) {
        return { kind: 'wait', matched: true, tabId, url: contents.getURL() };
      }
      if (Date.now() >= deadline) break;
      await abortableDelay(Math.min(150, deadline - Date.now()), signal);
    } while (Date.now() <= deadline);
    return { kind: 'wait', matched: false, tabId, url: contents.getURL() };
  }

  private invalidateSnapshot(tabId: string, automation: BrowserAutomation): void {
    this.snapshotRevisions.set(tabId, (this.snapshotRevisions.get(tabId) ?? 0) + 1);
    automation.invalidate();
  }

  private isVisibleGuest(contents: WebContents): boolean {
    const sender = this.focusedSender();
    if (sender === null || this.activeTabContents(sender) !== contents) return false;
    const entry = this.tabs.get(this.selectedTabs.get(sender)!);
    return this.threadTabs.isVisible(sender, entry?.threadId ?? null);
  }

  private focusVisibleGuest(entry: RegisteredBrowserTab, signal?: AbortSignal): void {
    throwIfAborted(signal);
    if (!this.isVisibleGuest(entry.contents)) return;
    entry.contents.hostWebContents?.focus();
    entry.contents.focus();
  }

  private removeDestroyedTabs(): void {
    for (const [tabId, entry] of this.tabs) {
      if (entry.contents.isDestroyed()) this.unregisterTab(tabId, entry.contents.id);
    }
  }
}

function assertCurrentSnapshotRef(revisions: Map<string, number>, tabId: string, ref: string): void {
  const match = /^s(\d+):t\d+:n\d+$/.exec(ref);
  if (!match) throw new Error(`Invalid browser element reference: ${ref}`);
  if (Number(match[1]) !== revisions.get(tabId)) {
    throw new Error(`Element reference ${ref} is stale. Take a new browser snapshot.`);
  }
}

async function captureBrowserScreenshot(contents: WebContents): Promise<DesktopBrowserScreenshot> {
  // 后台截图只唤醒画面生成，不激活页签；底层异常保留给工具，避免误判为页签失效。
  const image = await contents.capturePage(undefined, { stayHidden: true, stayAwake: true });
  if (image.isEmpty()) throw new Error('No rendered frame is available for this browser tab screenshot.');
  const png = image.toPNG();
  if (!png.byteLength) throw new Error('The browser screenshot could not be encoded as PNG.');
  const { height, width } = image.getSize();
  return {
    dataUrl: `data:image/png;base64,${png.toString('base64')}`,
    height,
    mimeType: 'image/png',
    size: png.byteLength,
    width,
  };
}

function normalizeBrowserKey(value: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Browser key must be a non-empty string.');
  const key = value === ' ' ? value : value.trim();
  if ([...key].length > 32) throw new Error('Browser key is too long.');
  return key;
}

function normalizeKeyModifiers(values: DesktopBrowserKeyModifier[] | undefined): DesktopBrowserKeyModifier[] {
  if (!values) return [];
  const allowed = new Set<DesktopBrowserKeyModifier>(['Alt', 'Control', 'Meta', 'Shift']);
  for (const value of values) {
    if (!allowed.has(value)) throw new Error(`Unsupported browser key modifier: ${String(value)}`);
  }
  return [...new Set(values)];
}

function normalizeTabId(value: string): string {
  const tabId = value.trim();
  if (!/^[a-zA-Z0-9._:-]{1,160}$/.test(tabId)) throw new Error('Invalid browser tab ID.');
  return tabId;
}

function normalizeDeviceEmulation(value: DesktopBrowserDeviceEmulation): DesktopBrowserDeviceEmulation | null {
  if (!value || typeof value !== 'object') return null;
  const width = normalizeFiniteNumber(value.width, 240, 5_120, true);
  const height = normalizeFiniteNumber(value.height, 240, 5_120, true);
  const deviceScaleFactor = normalizeFiniteNumber(value.deviceScaleFactor, 0.5, 4, false);
  const scale = normalizeFiniteNumber(value.scale, 0.25, 2, false);
  const userAgentProfile = normalizeDeviceUserAgentProfile(value.userAgentProfile);
  if (width === null || height === null || deviceScaleFactor === null || scale === null || typeof value.mobile !== 'boolean' || !userAgentProfile) return null;
  return { deviceScaleFactor, height, mobile: value.mobile, scale, userAgentProfile, width };
}

function normalizeDeviceUserAgentProfile(value: DesktopBrowserDeviceUserAgentProfile): DesktopBrowserDeviceUserAgentProfile | null {
  return desktopBrowserDeviceUserAgentProfiles.has(value) ? value : null;
}

function normalizeFiniteNumber(value: number, minimum: number, maximum: number, integer: boolean): number | null {
  if (!Number.isFinite(value) || value < minimum || value > maximum) return null;
  return integer ? Math.round(value) : value;
}

function normalizeTextInput(value: string): string {
  if (typeof value !== 'string') throw new Error('Browser text input must be a string.');
  if (value.length > 20_000) throw new Error('Browser text input is too long.');
  return value;
}

function normalizeBrowserUrl(rawUrl: string): string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) throw new Error('Browser URL is required.');
  const candidate = /^[a-z][a-z\d+.-]*:/i.test(rawUrl.trim()) ? rawUrl.trim() : `https://${rawUrl.trim()}`;
  const url = new URL(candidate);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`Unsupported browser URL protocol: ${url.protocol}`);
  return url.href;
}

function browserHostLabel(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname || 'New tab';
  } catch {
    return 'New tab';
  }
}

function clampInteger(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(Math.trunc(value), min), max);
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('Browser operation was cancelled.');
}

async function abortableDelay(durationMs: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  if (durationMs <= 0) return;
  await new Promise<void>((resolve, reject) => {
    const handleAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason instanceof Error ? signal.reason : new Error('Browser operation was cancelled.'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', handleAbort);
      resolve();
    }, durationMs);
    signal?.addEventListener('abort', handleAbort, { once: true });
  });
}
