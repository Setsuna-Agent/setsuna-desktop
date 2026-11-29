import type { RuntimeInterfaceLanguage } from '@setsuna-desktop/contracts';
import {
  BROWSER_IPC_CHANNELS,
  DESKTOP_BROWSER_PARTITION,
  DESKTOP_BROWSER_PREVIEW_PARTITION,
  type BrowserOpenNewTabRequest,
  type BrowserWindowOpenMode,
} from '../contracts/index.js';
import {
  clipboard,
  screen,
  session,
  type BrowserWindow,
  type ContextMenuParams,
  type Event,
  type HandlerDetails,
  type Input,
  type Session,
  type WebContents,
  type WebPreferences,
} from 'electron';
import { createBrowserContextMenuTemplate, type BrowserMenuEntry } from './context-menu.js';
import type { BrowserContextMenuSession } from './context-menu-session.js';
import type { OpenGuestPopup } from './control.js';
import { embeddedBrowserKeyboardShortcut } from './keyboard-shortcuts.js';
import {
  isAllowedEmbeddedBrowserUrl,
  navigateEmbeddedBrowserCurrentTab,
  requestEmbeddedBrowserNewTab,
} from './new-tab.js';
import { browserPreviewSession, protectBrowserPreview } from './web-preview.js';

const browserFindBindings = new Set(['Control+KeyF', 'Meta+KeyF']);

export function installEmbeddedBrowserWebviews(input: Readonly<{
  activeKeyboardShortcutBindings(): ReadonlySet<string>;
  browserTabIdForWebContents(webContentsId: number): string | null;
  routeGuestPopup?(guest: WebContents, open: OpenGuestPopup): void;
  interfaceLanguage(): RuntimeInterfaceLanguage;
  mainWindow: BrowserWindow;
  contextMenus: BrowserContextMenuSession;
  extensionMenuItems?(contents: WebContents, params: ContextMenuParams): readonly BrowserMenuEntry[];
  isAllowedExtensionUrl?(url: string): boolean;
  onGuestAttached?(contents: WebContents): () => void;
  onNewTabRequested?(contents: WebContents, url: string, threadId: string | null): string | undefined;
  windowOpenMode?(webContentsId: number): BrowserWindowOpenMode;
  permissionsManaged?: boolean;
}>): () => void {
  const { mainWindow } = input;
  // Closed windows no longer expose native properties; retain the event emitter
  // while it is alive so teardown only removes listeners from the saved object.
  const hostContents = mainWindow.webContents;
  const guestDisposers = new Map<number, () => void>();
  const browserSession = session.fromPartition(DESKTOP_BROWSER_PARTITION);
  let previewSession: Session | undefined;
  const allowedUrl = (url: string) => isAllowedEmbeddedBrowserUrl(url) || input.isAllowedExtensionUrl?.(url) === true;
  // Keep this deny handler for the process lifetime. Clearing it while guest views
  // are still draining would temporarily broaden their permission surface.
  if (!input.permissionsManaged) browserSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));

  const handleWillAttachWebview = (
    event: Event,
    webPreferences: WebPreferences,
    params: Record<string, string>,
  ) => {
    const preview = params.partition === DESKTOP_BROWSER_PREVIEW_PARTITION;
    // Browser guests must never inherit the desktop renderer preload or Node capabilities.
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    // Sandboxed preloads relay per-frame userscript plans; website frames receive no Node API.
    webPreferences.nodeIntegrationInSubFrames = !preview;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    // Chromium's built-in PDF viewer is exposed as a plugin inside webview guests.
    webPreferences.plugins = !preview;
    if (!(preview ? params.src === 'about:blank' : allowedUrl(params.src ?? ''))) {
      event.preventDefault();
      return;
    }
    if (preview) {
      previewSession ??= browserPreviewSession();
      webPreferences.session = previewSession;
      webPreferences.webviewTag = false;
      webPreferences.webSecurity = true;
      webPreferences.allowRunningInsecureContent = false;
    }
  };

  const handleDidAttachWebview = (_event: Event, guestContents: WebContents) => {
    if (previewSession && guestContents.session === previewSession) {
      protectBrowserPreview(guestContents);
      return;
    }
    const guestId = guestContents.id;
    guestDisposers.get(guestId)?.();
    const disposeExtensionActions = input.onGuestAttached?.(guestContents);
    const enablePinchZoom = () => {
      // Electron disables visual zoom by default; each new document needs its limits.
      void guestContents.setVisualZoomLevelLimits(1, 5).catch((error) => {
        if (!guestContents.isDestroyed()) console.warn('[browser] could not enable pinch zoom', error);
      });
    };

    const handleInput = (event: Event, keyboardInput: Input) => {
      const hostWebContents = guestContents.hostWebContents;
      if (!hostWebContents || hostWebContents.isDestroyed()) return;
      const tabId = input.browserTabIdForWebContents(guestId);
      // Page find belongs to the focused guest, even when the conversation is empty.
      // Handle it before forwarding application shortcuts to avoid opening chat search.
      if (embeddedBrowserKeyboardShortcut(keyboardInput, browserFindBindings)) {
        event.preventDefault();
        if (tabId) hostWebContents.send(BROWSER_IPC_CHANNELS.findInPageRequested, tabId);
        return;
      }
      // Page find is addressed to one panel and ignored when hidden. Global shortcuts
      // from agent input on a background guest must never reach the foreground chat.
      if (!guestContents.isFocused()) return;
      const shortcut = embeddedBrowserKeyboardShortcut(
        keyboardInput,
        input.activeKeyboardShortcutBindings(),
        {
          kind: 'embedded-browser',
          tabId,
        },
      );
      if (!shortcut) return;
      event.preventDefault();
      hostWebContents.send('desktop:keyboard-shortcut-input', shortcut.input);
    };
    const requestNewTab = (url: string, details?: Pick<HandlerDetails, 'referrer' | 'postBody'>) => {
      if (!isAllowedEmbeddedBrowserUrl(url)) return;
      const open: OpenGuestPopup = (threadId, openerTabId, currentGuest) => {
        if (currentGuest || input.windowOpenMode?.(guestId) === 'current-tab') {
          navigateEmbeddedBrowserCurrentTab(currentGuest ?? guestContents, url, details);
          return;
        }
        const tabId = input.onNewTabRequested?.(guestContents, url, threadId);
        const request = { openerWebContentsId: guestId, openerTabId: openerTabId ?? null, tabId, threadId: threadId ?? undefined, url };
        if (requestEmbeddedBrowserNewTab(guestContents.hostWebContents, request)) {
          console.info('[browser] intercepted new-window request', request);
        } else {
          console.warn('[browser] blocked new-window request', request);
        }
      };
      if (input.routeGuestPopup) input.routeGuestPopup(guestContents, open);
      else open(null);
    };
    const handleContextMenu = (_contextMenuEvent: Event, params: Electron.ContextMenuParams) => {
      if (mainWindow.isDestroyed()) return;
      input.contextMenus.show(guestContents, createBrowserContextMenuTemplate(guestContents, params, {
        canOpenInNewTab: isAllowedEmbeddedBrowserUrl,
        copyText: (value) => clipboard.writeText(value),
        locale: input.interfaceLanguage(),
        openInNewTab: (url) => { requestNewTab(url); },
        extensionItems: input.extensionMenuItems?.(guestContents, params),
      }), browserMenuPoint(mainWindow));
    };
    const handleWillNavigate = (event: Event, url: string) => {
      if (!allowedUrl(url)) event.preventDefault();
    };
    const handleDestroyed = () => disposeGuest();
    const disposeGuest = () => {
      disposeExtensionActions?.();
      guestContents.off('dom-ready', enablePinchZoom);
      guestContents.off('before-input-event', handleInput);
      guestContents.off('context-menu', handleContextMenu);
      guestContents.off('will-navigate', handleWillNavigate);
      guestContents.off('destroyed', handleDestroyed);
      guestDisposers.delete(guestId);
    };

    guestContents.on('dom-ready', enablePinchZoom);
    guestContents.on('before-input-event', handleInput);
    guestContents.on('context-menu', handleContextMenu);
    guestContents.on('will-navigate', handleWillNavigate);
    guestContents.once('destroyed', handleDestroyed);
    guestContents.setWindowOpenHandler((details) => {
      requestNewTab(details.url, details);
      return { action: 'deny' };
    });
    guestDisposers.set(guestId, disposeGuest);
  };

  hostContents.on('will-attach-webview', handleWillAttachWebview);
  hostContents.on('did-attach-webview', handleDidAttachWebview);
  return () => {
    hostContents.off('will-attach-webview', handleWillAttachWebview);
    hostContents.off('did-attach-webview', handleDidAttachWebview);
    for (const dispose of [...guestDisposers.values()]) dispose();
  };
}

/** Screen DIPs avoid mixing guest zoom/device emulation with host overlay coordinates. */
export function browserMenuPoint(mainWindow: BrowserWindow): { x: number; y: number } {
  const point = screen.getCursorScreenPoint();
  const bounds = mainWindow.getContentBounds();
  const zoom = mainWindow.webContents.getZoomFactor();
  return { x: (point.x - bounds.x) / zoom, y: (point.y - bounds.y) / zoom };
}

export function publishBrowserOpenNewTab(mainWindow: BrowserWindow, request: Omit<BrowserOpenNewTabRequest, 'openerWebContentsId'>): boolean {
  return !mainWindow.isDestroyed() && requestEmbeddedBrowserNewTab(mainWindow.webContents, { ...request, openerWebContentsId: 0 });
}
