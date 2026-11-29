// @vitest-environment happy-dom

import { composeRendererMessages, declareRendererChildSlot, defineSingleRendererSlot } from '@setsuna-desktop/feature-core/renderer';
import { parseBrowserAnnotationMessage, type BrowserAnnotationSendHandler, type BrowserAnnotationTarget } from '@setsuna-desktop/feature-browser/contracts';
import { BrowserWorkspacePanel, browserRendererFeature } from '@setsuna-desktop/feature-browser/renderer';
import { shellRouteSlot } from '@setsuna-desktop/renderer-contracts/shell';
import { workspacePanelSlot } from '@setsuna-desktop/renderer-contracts/workspace';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppRouteSurface } from '../../../../src/app/layout/AppRouteSurface.js';
import { WorkspaceBrowserComposers, useRegisterBrowserComposer } from '../../../../src/features/workspace/WorkspaceBrowserComposers.js';
import { useChatImageAttachmentRequest } from '../../../../src/features/chat/hooks/useChatImageAttachmentRequest.js';
import { ToastProvider } from '../../../../src/app/providers/ToastProvider.js';
import type { ChatComposerTargetIdentity } from '../../../../src/features/chat/hooks/useChatComposerSession.js';
import { desktopWorkspaceBrowserPanelInstances, useDesktopWorkspacePanelSession } from '../../../../src/features/workspace/hooks/useDesktopWorkspacePanelSession.js';
import { addPanelToSlotState, createBrowserPanel } from '../../../../src/features/workspace/model.js';
import { RendererKernelProvider, RendererOwnedSlotsProvider, RendererRootSingleSlot } from '../../../../src/kernel/renderer-plugins/RendererKernelProvider.js';
import { createRendererPluginRuntime } from '../../../../src/kernel/renderer-plugins/runtime.js';
import { I18nProvider } from '../../../../src/shared/i18n/I18nProvider.js';
import { hostMessages } from '../../../../src/shared/i18n/messages.js';

afterEach(() => {
  cleanup();
  Object.defineProperty(window, 'setsunaDesktop', { configurable: true, value: undefined });
});

it.each(['ordinary message', 'annotation', 'late screenshot'])('retains the native guest and routes interactions to the mounted composer during %s', async (firstMessage) => {
  const target: BrowserAnnotationTarget = {
    id: '27f0b1c9-8c70-452e-8cce-2dd7e029f084', selector: '#first', tag: 'button', text: 'First',
    url: 'https://example.com/', title: 'Example', bounds: { x: 1, y: 2, width: 30, height: 40 },
    viewport: { width: 800, height: 600 }, styles: {},
  };
  const second = { ...target, id: '69a247d0-0ea1-4d87-9d27-701e850138ee', selector: '#second' };
  let rejectSync!: (error: Error) => void;
  const setActiveThread = firstMessage === 'ordinary message' ? undefined
    : vi.fn<(id: string | null) => Promise<void>>().mockResolvedValue(undefined)
      .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { rejectSync = reject; }));
  const bridge = {
    setActiveThread,
    getPageSleepState: vi.fn(async () => null), onPageSleepStateChanged: () => () => undefined,
    setPageSuspended: vi.fn(async () => ({ suspended: false })),
    getPasswordState: vi.fn(async () => null), onPasswordState: () => () => undefined,
    getExtensions: vi.fn(async () => []), onExtensionsChanged: () => () => undefined,
    getExtensionPanel: vi.fn(async () => null), onExtensionPanelChanged: () => () => undefined,
    openExtension: vi.fn(async () => true), removeExtension: vi.fn(async () => true),
    getExtensionActions: vi.fn(async () => []), onExtensionActionsChanged: vi.fn(() => () => undefined),
    pickAnnotation: vi.fn().mockResolvedValueOnce(target).mockResolvedValueOnce(second),
    cancelAnnotation: vi.fn(async () => undefined), setAnnotationMarkers: vi.fn(async () => true),
    captureScreenshot: vi.fn(async () => ({ dataUrl: 'data:image/png;base64,aW1hZ2U=', width: 2, height: 2, mimeType: 'image/png', size: 5 })),
    getAnnotationAnchor: vi.fn(async () => null),
    captureAnnotationScreenshots: vi.fn(async (_id: string, ids: string[]) => ids.map(() => ({
      dataUrl: 'data:image/png;base64,aW1hZ2U=', width: 800, height: 600, mimeType: 'image/png', size: 5,
    }))),
    registerTab: vi.fn(async () => true), unregisterTab: vi.fn(async () => true),
    setActiveTab: vi.fn(async () => true), setDeviceEmulation: vi.fn(async () => true),
    onContextMenu: () => () => undefined, dismissContextMenu: vi.fn(async () => undefined),
  };
  Object.defineProperty(window, 'setsunaDesktop', {
    configurable: true, value: { browser: bridge, desktop: { platform: 'darwin' }, links: { openExternal: vi.fn() } },
  });
  let claim!: () => void;
  let finishSend!: (accepted: boolean) => void;
  const send = vi.fn<BrowserAnnotationSendHandler>(async () => true).mockImplementationOnce(() => {
    if (firstMessage === 'annotation') claim();
    return new Promise((resolve) => { finishSend = resolve; });
  });
  const runtime = createRendererPluginRuntime();
  const root = defineSingleRendererSlot<{ children: ReactNode }>({ id: 'renderer.fixture.browser-panels', scope: 'app' });
  runtime.declareRoot({ pluginId: 'core.fixture', scopeId: 'root' }, { slot: root, required: true });
  const registrar = runtime.createRegistrar({ pluginId: 'core.fixture', scopeId: 'panels' });
  registrar.single(root, {
    id: 'fixture.shell', children: [declareRendererChildSlot(workspacePanelSlot), declareRendererChildSlot(shellRouteSlot)],
    render: ({ children }, slots) => <RendererOwnedSlotsProvider slots={slots}>{children}</RendererOwnedSlotsProvider>,
  });
  registrar.keyed(workspacePanelSlot, { id: 'fixture.browser', key: 'browser', render: (props) => <BrowserWorkspacePanel {...props} /> });
  for (const route of ['settings', 'design', 'chat'] as const) {
    registrar.keyed(shellRouteSlot, { id: 'fixture.' + route, key: route, render: ({ renderDefault }) => renderDefault() });
  }
  runtime.commitInitial();
  const messages = composeRendererMessages(hostMessages, [{ module: browserRendererFeature }]);
  const panel = createBrowserPanel('browser-draft', target.url);

  const attached = vi.fn();
  function Composer({ thread }: { thread: string | null }) {
    const { requestImageAttachment, imageAttachmentRequest, resolveImageAttachmentRequest } = useChatImageAttachmentRequest(thread ?? 'draft');
    useRegisterBrowserComposer(thread, requestImageAttachment, send);
    useEffect(() => {
      if (imageAttachmentRequest) {
        attached(imageAttachmentRequest.attachment);
        resolveImageAttachmentRequest(imageAttachmentRequest.requestId, 'added');
      }
    }, [imageAttachmentRequest, resolveImageAttachmentRequest]);
    return null;
  }
  let changeRoute!: (route: 'settings' | 'design' | 'chat') => void;
  let openPage!: () => void;
  function Workspace() {
    const [route, setRoute] = useState<'settings' | 'design' | 'chat'>('settings');
    changeRoute = setRoute;
    const [identity, setIdentity] = useState<ChatComposerTargetIdentity>('new-thread-slot:global');
    const session = useDesktopWorkspacePanelSession(identity);
    const { setSidePanelSlot } = session;
    openPage = () => setSidePanelSlot(slot => addPanelToSlotState(slot, panel));
    claim = () => { session.claimForThread('created'); setIdentity('thread:created'); };
    const composer = identity === 'thread:created' ? 'created' : null;
    return <AppRouteSurface activeView={route} pluginProps={{ refreshRequests: {}, selectedViewKey: null, onBack: vi.fn() }}
      renderDefault={id => <main>{id}{id === 'chat' && <Composer thread={composer} />}</main>} browserPanels={{
        instances: desktopWorkspaceBrowserPanelInstances(session.layouts, identity, { sideVisible: route === 'chat', bottomVisible: false }),
        threads: [], currentThread: composer ? { id: composer } : null, resize: { min: 320, max: 900, value: 400, onResizeStart: vi.fn(), onResizeStep: vi.fn() },
        updatePanel: vi.fn(),
      }} />;
  }

  try {
    render(<I18nProvider initialLocale="en-US" messageCatalog={messages}><ToastProvider>
      <RendererKernelProvider runtime={runtime}><RendererRootSingleSlot slot={root} props={{ children: <WorkspaceBrowserComposers><Workspace /></WorkspaceBrowserComposers> }} /></RendererKernelProvider>
    </ToastProvider></I18nProvider>);
    expect(screen.getByRole('main').textContent).toBe('settings');
    if (setActiveThread) {
      expect(setActiveThread).toHaveBeenCalledWith(null);
      // The route is usable while the IPC is pending and after an older main process rejects it.
      await act(async () => rejectSync(new Error('No handler registered for browser:set-active-thread')));
    }
    expect(bridge.getExtensions).not.toHaveBeenCalled();
    expect(bridge.getExtensionPanel).not.toHaveBeenCalled();
    act(() => openPage());
    const guest = await waitFor(() => {
      const node = document.querySelector('webview');
      expect(node).toBeTruthy();
      return node!;
    });
    expect(screen.getByRole('main').textContent).toBe('settings');
    Object.assign(guest, { getWebContentsId: () => 42, getURL: () => target.url, getZoomFactor: () => 1, canGoBack: () => false, canGoForward: () => false });
    fireEvent(guest, new Event('dom-ready'));
    fireEvent(guest, new Event('did-stop-loading'));
    await waitFor(() => expect(bridge.registerTab).toHaveBeenCalledWith(panel.id, 42, 'tab', null));
    act(() => changeRoute('design'));
    expect(screen.getByRole('main').textContent).toBe('design');
    expect(document.querySelector('webview')).toBe(guest);
    act(() => changeRoute('chat'));
    expect(document.querySelector('webview')).toBe(guest);
    if (firstMessage === 'late screenshot') {
      let finishScreenshot!: () => void;
      const capture = bridge.captureScreenshot.getMockImplementation()!;
      bridge.captureScreenshot.mockImplementationOnce(() => new Promise(resolve => { finishScreenshot = () => resolve(capture()); }));
      const takeScreenshot = () => {
        fireEvent.click(screen.getByRole('button', { name: 'Browser menu' }));
        fireEvent.click(screen.getByRole('menuitem', { name: 'Capture screenshot' }));
      };
      takeScreenshot();
      expect(bridge.captureScreenshot).toHaveBeenCalledOnce();
      act(() => changeRoute('settings'));
      await act(async () => finishScreenshot());
      await screen.findByText('Screenshot copied to the clipboard but could not be added to the composer');
      expect(attached).not.toHaveBeenCalled();
      act(() => changeRoute('chat'));
      takeScreenshot();
      await waitFor(() => expect(attached).toHaveBeenCalledOnce());
      return;
    }
    fireEvent.click(screen.getByRole('button', { name: 'Annotate page' }));
    fireEvent.change(await screen.findByRole('textbox', { name: 'Comment' }), { target: { value: 'Saved note' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save & continue' }));
    await waitFor(() => expect(bridge.pickAnnotation).toHaveBeenCalledTimes(2));
    fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), { target: { value: 'Unsent draft' } });
    if (firstMessage === 'ordinary message') act(() => claim());
    fireEvent.click(screen.getByRole('button', { name: 'Send to Agent' }));
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    await act(async () => finishSend(false));
    expect(document.querySelector('webview')).toBe(guest);
    expect(bridge.registerTab.mock.calls).toEqual([
      [panel.id, 42, 'tab', null],
      [panel.id, 42, 'tab', 'created'],
    ]);
    expect(bridge.unregisterTab).not.toHaveBeenCalled();
    expect((screen.getByRole('textbox', { name: 'Comment' }) as HTMLTextAreaElement).value).toBe('Unsent draft');
    fireEvent.click(screen.getByRole('button', { name: 'Send to Agent' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(parseBrowserAnnotationMessage(send.mock.calls[1][0])?.annotations).toEqual([
      { target, comment: 'Saved note' }, { target: second, comment: 'Unsent draft' },
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Send to Agent' }));
    expect(send).toHaveBeenCalledTimes(2);
    expect(bridge.captureAnnotationScreenshots).toHaveBeenLastCalledWith(panel.id, [target.id, second.id]);
  } finally {
    cleanup();
    await runtime.dispose();
  }
});
