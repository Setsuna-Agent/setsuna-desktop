// @vitest-environment happy-dom

import { parseRuntimePluginUiManifest, type RuntimePluginSummary } from '@setsuna-desktop/contracts';
import { composeRendererMessages, declareRendererChildSlot, defineSingleRendererSlot } from '@setsuna-desktop/feature-core/renderer';
import type { BrowserDesktopBridge } from '@setsuna-desktop/feature-browser/contracts';
import { BrowserWorkspacePanel, browserRendererFeature } from '@setsuna-desktop/feature-browser/renderer';
import type { PluginManagementRendererService } from '@setsuna-desktop/feature-plugin-management/contracts';
import { shellPluginPageSlot, shellRouteSlot, shellSidebarPluginEntrySlot } from '@setsuna-desktop/renderer-contracts/shell';
import { workspacePanelSlot } from '@setsuna-desktop/renderer-contracts/workspace';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppRouteSurface } from '../../../../src/app/layout/AppRouteSurface.js';
import { usePluginPageRefreshRequests } from '../../../../src/app/layout/usePluginPageSessions.js';
import { WorkspaceBrowserComposers, useRegisterBrowserComposer } from '../../../../src/features/workspace/WorkspaceBrowserComposers.js';
import { createBrowserPanel } from '../../../../src/features/workspace/model.js';
import { ToastProvider } from '../../../../src/app/providers/ToastProvider.js';
import { activateDeclarativePluginUiGateway } from '../../../../src/kernel/declarative-plugin-ui/gateway.js';
import {
  RendererKernelProvider, RendererOwnedListSlot,
  RendererOwnedSlotsProvider, RendererRootSingleSlot,
} from '../../../../src/kernel/renderer-plugins/RendererKernelProvider.js';
import { createRendererPluginRuntime } from '../../../../src/kernel/renderer-plugins/runtime.js';
import { I18nProvider } from '../../../../src/shared/i18n/I18nProvider.js';
import { hostMessages } from '../../../../src/shared/i18n/messages.js';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  Object.defineProperty(window, 'setsunaDesktop', { configurable: true, value: undefined });
});

it('opens a sidebar web app through its page owner and registers a native browser without a chat context', async () => {
  const url = 'https://example.com/';
  const extensionUrl = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/side.html';
  const panelListeners = new Set<() => void>();
  const navigationListeners = new Set<(id: string) => void>();
  let panelOpen = false;
  const bridge = {
    getPageSleepState: vi.fn(async () => null), onPageSleepStateChanged: () => () => undefined,
    setPageSuspended: vi.fn(async () => ({ suspended: false })),
    getPasswordState: vi.fn(async () => null), onPasswordState: () => () => undefined,
    getExtensions: vi.fn(async () => [{ id: 'fixture', name: 'Fixture', enabled: true }]), onExtensionsChanged: () => () => undefined,
    getExtensionPanel: vi.fn(async () => panelOpen ? { id: 'fixture', url: extensionUrl } : null),
    onExtensionPanelChanged: (listener: () => void) => { panelListeners.add(listener); return () => panelListeners.delete(listener); },
    setExtensionPanelOpener: vi.fn(async () => undefined),
    onPrepareCurrentTab: (listener: (id: string) => void) => { navigationListeners.add(listener); return () => navigationListeners.delete(listener); },
    getExtensionActions: vi.fn(async () => []), onExtensionActionsChanged: () => () => undefined,
    registerTab: vi.fn<BrowserDesktopBridge['registerTab']>(async () => true), unregisterTab: vi.fn(async () => true),
    setActiveTab: vi.fn(async () => true), setDeviceEmulation: vi.fn(async () => true),
    reloadTab: vi.fn(async () => true),
    cancelAnnotation: vi.fn(async () => undefined), setAnnotationMarkers: vi.fn(async () => true),
    onContextMenu: () => () => undefined, dismissContextMenu: vi.fn(async () => undefined),
  };
  Object.defineProperty(window, 'setsunaDesktop', {
    configurable: true, value: { browser: bridge, links: { openExternal: vi.fn() } },
  });
  const plugin: RuntimePluginSummary = {
    id: 'web-app', name: 'Web app', installedAt: '2026-10-12T00:00:00Z',
    skills: [], mcpServers: [], hooks: [], hookCount: 0, resources: [],
    extension: {
      apiVersion: 1, runtime: 'node-worker', capabilities: ['ui'], trust: 'trusted',
      rendererUi: parseRuntimePluginUiManifest({
        schemaVersion: 2, actions: [], contributions: [{
          id: 'home.page', slot: 'renderer.plugin.page', navigation: { label: 'Web app' }, webpage: { url },
        }],
      }),
    },
  };
  const service = {
    getSnapshot: () => ({ plugins: [plugin], catalogRevision: 'fixture' }),
    refreshInstalled: async () => undefined, subscribe: () => () => undefined,
  } as unknown as PluginManagementRendererService;
  const runtime = createRendererPluginRuntime();
  const root = defineSingleRendererSlot<object>({ id: 'renderer.fixture.plugin-navigation', scope: 'app' });
  const owner = { pluginId: 'core.fixture', scopeId: 'shell' };
  runtime.declareRoot(owner, { slot: root, required: true });
  const ui = runtime.createRegistrar(owner);
  ui.single(root, {
    id: 'fixture.shell',
    children: [declareRendererChildSlot(shellSidebarPluginEntrySlot), declareRendererChildSlot(shellRouteSlot), declareRendererChildSlot(workspacePanelSlot)],
    render: (_props, slots) => <RendererOwnedSlotsProvider slots={slots}><WorkspaceBrowserComposers><PluginNavigation /></WorkspaceBrowserComposers></RendererOwnedSlotsProvider>,
  });
  ui.keyed(shellRouteSlot, {
    id: 'fixture.plugin-route', key: 'plugin',
    children: [declareRendererChildSlot(shellPluginPageSlot, { fallback: { render: props => props.renderUnavailable() } })],
    render: ({ renderDefault }, slots) => <RendererOwnedSlotsProvider slots={slots}>{renderDefault()}</RendererOwnedSlotsProvider>,
  });
  // The chat route owns another Browser outlet; plugin pages must declare their own.
  ui.keyed(shellRouteSlot, {
    id: 'fixture.chat-route', key: 'chat', children: [declareRendererChildSlot(workspacePanelSlot)], render: ({ renderDefault }) => renderDefault(),
  });
  ui.keyed(workspacePanelSlot, {
    id: 'fixture.browser', key: 'browser', render: props => <BrowserWorkspacePanel {...props} />,
  });
  runtime.commitInitial();
  const disposeGateway = activateDeclarativePluginUiGateway(runtime, service, { refresh: async () => undefined });
  const messages = composeRendererMessages(hostMessages, [{ module: browserRendererFeature }]);

  const mountWindow = () => render(<I18nProvider initialLocale="en-US" messageCatalog={messages}><ToastProvider>
      <RendererKernelProvider runtime={runtime}><RendererRootSingleSlot slot={root} props={{}} /></RendererKernelProvider>
    </ToastProvider></I18nProvider>);
  try {
    mountWindow();
    fireEvent.click(await screen.findByRole('button', { name: 'Web app' }));
    await waitFor(() => expect(document.querySelector('webview')).not.toBeNull());
    const guest = document.querySelector('webview')!;
    const loadURL = vi.fn(async () => undefined);
    Object.assign(guest, {
      getWebContentsId: () => 42, getURL: () => url, getZoomFactor: () => 1, loadURL,
      canGoBack: () => false, canGoForward: () => false,
    });
    fireEvent(guest, new Event('dom-ready'));
    fireEvent(guest, new Event('did-stop-loading'));
    await waitFor(() => expect(bridge.registerTab).toHaveBeenCalledOnce());
    const [tabId] = bridge.registerTab.mock.calls[0];
    expect(bridge.registerTab).toHaveBeenCalledWith(tabId, 42, 'current-tab', null);
    expect(loadURL).toHaveBeenCalledExactlyOnceWith(url);
    expect(runtime.getSnapshot().inspect().renderErrors).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Chats' }));
    await waitFor(() => expect(bridge.setActiveTab).toHaveBeenLastCalledWith(null));
    fireEvent.click(screen.getByRole('button', { name: 'Web app' }));
    await waitFor(() => expect(bridge.setActiveTab).toHaveBeenLastCalledWith(tabId, null));
    expect(document.querySelector('webview')).toBe(guest);
    expect(bridge.unregisterTab).not.toHaveBeenCalled();
    expect(bridge.registerTab).toHaveBeenCalledTimes(1);
    expect(loadURL).toHaveBeenCalledTimes(1);

    fireEvent.contextMenu(screen.getByRole('button', { name: 'Web app' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Refresh' }));
    await waitFor(() => expect(bridge.reloadTab).toHaveBeenCalledExactlyOnceWith(tabId, 'normal'));
    expect(document.querySelector('webview')).toBe(guest);
    expect(bridge.unregisterTab).not.toHaveBeenCalled();

    const secondWindow = mountWindow();
    fireEvent.click(within(secondWindow.container).getByRole('button', { name: 'Web app' }));
    const second = await waitFor(() => {
      const view = secondWindow.container.querySelector('webview');
      expect(view).toBeTruthy();
      return view!;
    });
    const loadSecond = vi.fn(async () => undefined);
    Object.assign(second, { getWebContentsId: () => 43, loadURL: loadSecond });
    fireEvent(second, new Event('dom-ready'));
    await waitFor(() => expect(loadSecond).toHaveBeenCalledWith(url));
    const [otherId] = bridge.registerTab.mock.calls[1];
    expect(otherId).not.toBe(tabId);
    secondWindow.unmount();
    expect(bridge.unregisterTab).toHaveBeenCalledWith(otherId, 43);

    fireEvent.click(screen.getByRole('button', { name: 'Chats' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open chat page' }));
    const chatGuest = await waitFor(() => {
      const webview = document.querySelector('[data-browser-tab-id="chat-page"] webview');
      expect(webview).toBeTruthy();
      return webview!;
    });
    Object.assign(chatGuest, { getWebContentsId: () => 55, getURL: () => 'https://chat.example' });
    fireEvent(chatGuest, new Event('dom-ready'));
    act(() => { panelOpen = true; for (const listener of panelListeners) listener(); });
    const panels = () => document.querySelectorAll(`webview[src="${extensionUrl}"]`);
    await waitFor(() => expect(panels()).toHaveLength(1));
    const extensionGuest = panels()[0];
    Object.assign(extensionGuest, { getWebContentsId: () => 66 });
    fireEvent(extensionGuest, new Event('dom-ready'));
    await waitFor(() => expect(bridge.setExtensionPanelOpener).toHaveBeenLastCalledWith(66, 55));
    fireEvent.click(screen.getByRole('button', { name: 'Web app' }));
    await waitFor(() => expect(bridge.setExtensionPanelOpener).toHaveBeenLastCalledWith(66, 42));
    expect(Array.from(panels())).toEqual([extensionGuest]);
    const appPage = document.querySelector<HTMLElement>(`[data-browser-tab-id="${tabId}"]`)!;
    fireEvent.click(within(appPage).getByRole('button', { name: 'Home' }));
    await waitFor(() => expect(bridge.setExtensionPanelOpener).toHaveBeenLastCalledWith(66, { tabId, threadId: null, windowOpenMode: 'current-tab' }));
    expect(appPage.querySelector('webview')).toBeNull();
    act(() => { for (const listener of navigationListeners) listener(tabId); });
    const replacement = appPage.querySelector('webview')!;
    const blankLoad = vi.fn(async () => undefined);
    Object.assign(replacement, { getWebContentsId: () => 44, loadURL: blankLoad });
    fireEvent(replacement, new Event('dom-ready'));
    await waitFor(() => expect(bridge.setExtensionPanelOpener).toHaveBeenLastCalledWith(66, 44));
    expect(bridge.registerTab).toHaveBeenCalledWith(tabId, 44, 'current-tab', null);
    expect(blankLoad).not.toHaveBeenCalled();
    act(() => { panelOpen = false; for (const listener of panelListeners) listener(); });
    fireEvent.click(screen.getByRole('button', { name: 'Close chat page' }));
    await act(async () => { await disposeGateway(); });
    await waitFor(() => expect(bridge.unregisterTab).toHaveBeenCalledWith(tabId, 42));
    expect(document.querySelector('webview')).toBeNull();
  } finally {
    cleanup();
    await disposeGateway();
    await runtime.dispose();
  }
});

function PluginNavigation() {
  const [viewKey, setViewKey] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<'chat' | 'plugin'>('chat');
  const [chatPage, setChatPage] = useState(false);
  const refresh = usePluginPageRefreshRequests();
  return <>
    <button onClick={() => setActiveView('chat')}>Chats</button>
    <button onClick={() => setChatPage(open => !open)}>{chatPage ? 'Close chat page' : 'Open chat page'}</button>
    <RendererOwnedListSlot slot={shellSidebarPluginEntrySlot} props={{
      activeViewKey: activeView === 'plugin' ? viewKey : null,
      onOpen: key => { setViewKey(key); setActiveView('plugin'); }, onRefresh: refresh.refresh,
      onModifyApp: () => undefined, onViewPlugin: () => undefined,
    }} />
    <AppRouteSurface activeView={activeView} browserPanels={{
      instances: chatPage ? [{ active: activeView === 'chat', panel: chatPanel, placement: 'side', targetIdentity: 'thread:A' }] : [],
      threads: [], currentThread: null, resize: { min: 300, max: 900, value: 400, onResizeStep: vi.fn(), onResizeStart: vi.fn() },
      updatePanel: vi.fn(),
    }} pluginProps={{ selectedViewKey: viewKey, refreshRequests: refresh.requests,
      onBack: () => setActiveView('chat') }} renderDefault={() => <ChatComposer />} />
  </>;
}

const chatPanel = createBrowserPanel('chat-page', 'https://chat.example');
const addImage = () => 'added' as const;
function ChatComposer() {
  useRegisterBrowserComposer('A', addImage);
  return null;
}
