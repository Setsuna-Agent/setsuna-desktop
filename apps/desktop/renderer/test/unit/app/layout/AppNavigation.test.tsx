// @vitest-environment happy-dom

import { parseRuntimePluginUiManifest, type RuntimePluginSummary } from '@setsuna-desktop/contracts';
import { composeRendererMessages, type RendererOwnedSlotRenderer } from '@setsuna-desktop/feature-core/renderer';
import type { PluginManagementRendererService, PluginManagementSnapshot } from '@setsuna-desktop/feature-plugin-management/contracts';
import { runtimeActivityRendererFeature } from '@setsuna-desktop/feature-runtime-activity/renderer';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createRef, type ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppNavigation } from '../../../../src/app/layout/AppNavigation.js';
import { parseSidebarOrders, SIDEBAR_ORDER_STORAGE_KEY } from '../../../../src/app/sidebar/sidebarOrder.js';
import { CapabilitiesRefreshBoundary } from '../../../../src/composition/CapabilitiesRefreshBoundary.js';
import { PluginManagementFeatureServiceBoundary } from '../../../../src/composition/PluginManagementFeatureBoundary.js';
import { rendererPluginSidebarEntryId } from '../../../../src/kernel/declarative-plugin-ui/plugin-identity.js';
import { I18nProvider } from '../../../../src/shared/i18n/I18nProvider.js';
import { hostMessages } from '../../../../src/shared/i18n/messages.js';
import { RendererPluginTestHost } from '../../support/RendererPluginTestHost.js';

const noop = () => undefined;
const messageCatalog = composeRendererMessages(hostMessages, [{ module: runtimeActivityRendererFeature }]);
const coordinator = { refresh: async () => undefined, refreshAll: async () => undefined, register: () => noop };

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function mountNavigation(footer: HTMLDivElement | null, {
  activeView = 'chat', designCanvasOpen, onOpenChat = noop, onOpenPullRequests = noop, onOpenPluginView = noop, plugins = [], slots,
}: Partial<Pick<ComponentProps<typeof AppNavigation>, 'activeView' | 'designCanvasOpen' | 'onOpenChat' | 'onOpenPullRequests' | 'onOpenPluginView'>> & {
  plugins?: RuntimePluginSummary[];
  slots?: RendererOwnedSlotRenderer;
} = {}) {
  const snapshot: PluginManagementSnapshot = { plugins, catalogRevision: '', extensions: [], marketplace: [], marketplaceErrors: [] };
  const service = { getSnapshot: () => snapshot, subscribe: () => noop } as unknown as PluginManagementRendererService;
  return render(
    <RendererPluginTestHost slots={slots}>
      <I18nProvider initialLocale="zh-CN" messageCatalog={messageCatalog}>
        <CapabilitiesRefreshBoundary coordinator={coordinator}>
          <PluginManagementFeatureServiceBoundary service={service}>
            <AppNavigation footer={footer} activeView={activeView} designCanvasOpen={designCanvasOpen} activeProjectId={null} selectedPluginViewKey={null}
              searchOpen={false} searchTriggerRef={createRef<HTMLButtonElement>()}
              runtimeActivityTriggerRef={createRef<HTMLButtonElement>()} onToggleTheme={noop} onToggleSearch={noop}
              onOpenChat={onOpenChat} onOpenCapabilities={noop} onOpenPullRequests={onOpenPullRequests}
              onOpenAutomation={noop} onOpenPluginView={onOpenPluginView} onRefreshPluginView={noop} onViewPlugin={noop}
              onCreateApp={async () => false} onFocusComposer={noop} onOpenRuntimeActivity={noop} onOpenSettings={noop} />
          </PluginManagementFeatureServiceBoundary>
        </CapabilitiesRefreshBoundary>
      </I18nProvider>
    </RendererPluginTestHost>,
  );
}

it('returns to chat directly from the design catalog with the sidebar collapsed', () => {
  const onOpenChat = vi.fn();
  mountNavigation(null, { activeView: 'design', designCanvasOpen: false, onOpenChat });
  fireEvent.click(screen.getByRole('button', { name: '返回对话主页' }));
  expect(onOpenChat).toHaveBeenCalledOnce();
});

it('honors legacy hidden shortcuts and saves pin changes without launching the action', () => {
  const onOpenPullRequests = vi.fn();
  const footer = document.createElement('div');
  document.body.append(footer);
  localStorage.setItem('setsuna-hidden-navigation-entries', JSON.stringify(['pull-requests', 'automation']));
  const mount = () => mountNavigation(footer, { onOpenPullRequests });
  const openMenu = () => fireEvent.click(within(footer).getByRole('button', { name: '更多操作' }));
  const togglePin = () => fireEvent.click(screen.getByRole('button', { name: '固定「Pull Request」到底栏' }));
  try {
    const first = mount();
    openMenu();
    togglePin();
    expect(onOpenPullRequests).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem('setsuna-pinned-navigation-entries')!)).toEqual([
      'pull-requests', 'chat', 'capabilities',
    ]);
    first.unmount();

    mount();
    fireEvent.click(within(footer).getByRole('button', { name: 'Pull Request' }));
    expect(onOpenPullRequests).toHaveBeenCalledOnce();

    openMenu();
    togglePin();
    expect(within(footer).queryByRole('button', { name: 'Pull Request' })).toBeNull();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Pull Request' }));
    expect(onOpenPullRequests).toHaveBeenCalledTimes(2);
  } finally {
    cleanup();
    footer.remove();
  }
});

it('saves a position at the top without covering window controls and allows docking from the floating menu', () => {
  const storageKey = 'setsuna-floating-sidebar-navigation';
  const footer = document.createElement('div');
  const shell = document.createElement('div');
  shell.className = 'app-shell';
  const titlebar = document.createElement('header');
  titlebar.className = 'app-topbar';
  const controls = document.createElement('div');
  controls.className = 'app-window-controls';
  titlebar.append(controls);
  shell.append(titlebar);
  document.body.append(shell, footer);
  const getRect = HTMLElement.prototype.getBoundingClientRect;
  const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this === titlebar) return new DOMRect(0, 0, 416, 42);
    if (this === controls) return new DOMRect(368, 0, 48, 42);
    if (this.classList.contains('app-floating-sidebar-navigation-layer')) return new DOMRect(8, 4, 400, 338);
    if (this.classList.contains('app-floating-sidebar-navigation')) return new DOMRect(8, 306, 200, 36);
    return getRect.call(this);
  });
  const more = () => screen.getByRole('button', { name: '更多操作' });
  const toggle = () => fireEvent.click(screen.getByRole('switch', { name: '悬浮底栏' }));
  try {
    const docked = mountNavigation(footer);
    fireEvent.click(within(footer).getByRole('button', { name: '更多操作' }));
    toggle();
    const handle = screen.getByRole('button', { name: '移动悬浮底栏' });
    vi.spyOn(handle, 'setPointerCapture').mockImplementation(() => undefined);
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 18, clientY: 316 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 900, clientY: 10 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 900, clientY: 10 });
    expect(JSON.parse(localStorage.getItem(storageKey)!)).toEqual({ enabled: true, position: { x: 0.8, y: 0 } });
    docked.unmount();

    mountNavigation(footer);
    fireEvent.click(more());
    toggle();
    expect(JSON.parse(localStorage.getItem(storageKey)!)).toEqual({ enabled: false, position: { x: 0.8, y: 0 } });
  } finally {
    cleanup();
    bounds.mockRestore();
    shell.remove();
    footer.remove();
  }
});

it('keeps chat pinned first and saves a mixed shortcut order on drop after restarting navigation', () => {
  const appId = rendererPluginSidebarEntryId('notes', 'home');
  const plugin: RuntimePluginSummary = { id: 'notes', name: 'Notes', installedAt: '', skills: [], mcpServers: [], hooks: [], hookCount: 0, resources: [],
    extension: { apiVersion: 1, runtime: 'node-worker', capabilities: ['ui'], trust: 'trusted', rendererUi: parseRuntimePluginUiManifest({
      schemaVersion: 2, actions: [],
      contributions: [{ id: 'home', slot: 'renderer.plugin.page', navigation: { label: 'Notes' },
        reactApp: { root: 'app', entry: 'App.tsx', actionIds: [] } }],
    }) } };
  const slots: RendererOwnedSlotRenderer = {
    chain: () => null as never, keyed: () => null, keyedEntries: () => [], listEntryIds: () => [appId], list: () => null, single: () => null,
  };
  const onOpenPluginView = vi.fn();
  const footer = document.createElement('div');
  document.body.append(footer);
  // Even if stored pins omit chat or place another entry before it, chat stays pinned first.
  const pins = JSON.stringify(['pull-requests', appId]);
  localStorage.setItem('setsuna-pinned-navigation-entries', pins);
  localStorage.setItem(SIDEBAR_ORDER_STORAGE_KEY, JSON.stringify({ 'navigation-shortcuts': ['pull-requests', 'chat', appId] }));
  const mount = () => mountNavigation(footer, { plugins: [plugin], slots, onOpenPluginView });
  const withinFooter = within(footer);
  const saved = () => parseSidebarOrders(localStorage.getItem(SIDEBAR_ORDER_STORAGE_KEY))['navigation-shortcuts'];
  const footerLabels = () => withinFooter.getAllByRole('button').map((button) => button.getAttribute('aria-label'));
  const moveBefore = (sourceLabel: string, targetLabel: string) => {
    const source = withinFooter.getByRole('button', { name: sourceLabel });
    const target = withinFooter.getByRole('button', { name: targetLabel });
    const dataTransfer = new DataTransfer();
    vi.spyOn(dataTransfer, 'setDragImage').mockImplementation(() => undefined);
    const drag = (type: string, node: HTMLElement) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: -1 });
      Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
      fireEvent(node, event);
    };
    drag('dragstart', source);
    drag('dragover', target);
    // The source moves into the drop position as the shared placeholder.
    drag('dragover', source);
    drag('drop', source);
    drag('dragend', source);
  };
  try {
    const first = mount();
    expect(footerLabels().slice(0, 3)).toEqual(['对话', 'Pull Request', 'Notes']);
    fireEvent.click(withinFooter.getByRole('button', { name: '更多操作' }));
    expect(screen.queryByRole('button', { name: '固定「对话」到底栏' })).toBeNull();
    moveBefore('Notes', 'Pull Request');
    expect(footerLabels().slice(0, 3)).toEqual(['对话', 'Notes', 'Pull Request']);
    expect(onOpenPluginView).not.toHaveBeenCalled();
    first.unmount();

    const expanded = mount();
    expect(footerLabels().slice(0, 3)).toEqual(['对话', 'Notes', 'Pull Request']);
    moveBefore('Pull Request', 'Notes');
    expect(footerLabels().slice(0, 3)).toEqual(['对话', 'Pull Request', 'Notes']);
    expect(saved()?.filter((id) => id !== 'chat')).toEqual(['pull-requests', appId]);
    expect(localStorage.getItem('setsuna-pinned-navigation-entries')).toBe(pins);
    expanded.unmount();

    mountNavigation(footer, { plugins: [plugin], slots, onOpenPluginView });
    fireEvent.click(withinFooter.getByRole('button', { name: 'Notes' }));
    expect(onOpenPluginView).toHaveBeenCalledExactlyOnceWith('notes/home');
  } finally {
    cleanup();
    footer.remove();
  }
});
