// @vitest-environment happy-dom

import { parseRuntimePluginUiManifest, type RuntimePluginSummary } from '@setsuna-desktop/contracts';
import { composeRendererMessages, type RendererOwnedSlotRenderer } from '@setsuna-desktop/feature-core/renderer';
import { automationRendererFeature } from '@setsuna-desktop/feature-automation/renderer';
import type { PluginManagementRendererService, PluginManagementSnapshot } from '@setsuna-desktop/feature-plugin-management/contracts';
import { runtimeActivityRendererFeature } from '@setsuna-desktop/feature-runtime-activity/renderer';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, useState, type ComponentProps } from 'react';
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
const messageCatalog = composeRendererMessages(hostMessages, [{ module: automationRendererFeature }, { module: runtimeActivityRendererFeature }]);
const coordinator = { refresh: async () => undefined, refreshAll: async () => undefined, register: () => noop };

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function mountNavigation(footer: HTMLDivElement | null, {
  activeView = 'chat', designCanvasOpen, onOpenChat = noop, onOpenSettings = noop, onToggleTheme = noop, onOpenPluginView = noop, plugins = [], slots,
}: Partial<Pick<ComponentProps<typeof AppNavigation>, 'activeView' | 'designCanvasOpen' | 'onOpenChat' | 'onOpenSettings' | 'onToggleTheme' | 'onOpenPluginView'>> & {
  plugins?: RuntimePluginSummary[];
  slots?: RendererOwnedSlotRenderer;
} = {}) {
  const snapshot: PluginManagementSnapshot = { plugins, catalogRevision: '', extensions: [], marketplace: [], marketplaceErrors: [] };
  const service = { getSnapshot: () => snapshot, subscribe: () => noop } as unknown as PluginManagementRendererService;
  const searchTriggerRef = createRef<HTMLButtonElement>();
  const runtimeActivityTriggerRef = createRef<HTMLButtonElement>();
  function Navigation() {
    const [view, setView] = useState(activeView);
    return <AppNavigation footer={footer} activeView={view} designCanvasOpen={designCanvasOpen} activeProjectId={null} selectedPluginViewKey={null}
      searchOpen={false} searchTriggerRef={searchTriggerRef} runtimeActivityTriggerRef={runtimeActivityTriggerRef}
      onToggleTheme={onToggleTheme} onToggleSearch={noop}
      onOpenChat={() => { setView('chat'); onOpenChat(); }} onOpenCapabilities={() => setView('capabilities')}
      onOpenPullRequests={() => setView('pull-requests')} onOpenAutomation={() => setView('automation')}
      onOpenPluginView={onOpenPluginView} onRefreshPluginView={noop} onViewPlugin={noop}
      onCreateApp={async () => false} onFocusComposer={noop} onOpenRuntimeActivity={noop} onOpenSettings={onOpenSettings} />;
  }
  return render(
    <RendererPluginTestHost slots={slots}>
      <I18nProvider initialLocale="zh-CN" messageCatalog={messageCatalog}>
        <CapabilitiesRefreshBoundary coordinator={coordinator}>
          <PluginManagementFeatureServiceBoundary service={service}>
            <Navigation />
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

it('switches between all four destinations from a single open menu until dismissed', async () => {
  const footer = document.createElement('div');
  document.body.append(footer);
  try {
    mountNavigation(footer);
    const user = userEvent.setup();
    await user.click(within(footer).getByRole('button', { name: '更多操作' }));
    const menu = () => within(screen.getByRole('dialog', { name: '更多操作' }));
    const destination = (name: string) => menu().getByRole('button', { name });
    await user.click(destination('PR'));
    expect(menu().getByRole('button', { current: 'page' })).toBe(destination('PR'));
    await user.tab();
    await user.keyboard('{Enter}');
    expect(menu().getByRole('button', { current: 'page' })).toBe(destination('插件'));
    for (const name of ['自动化', '对话']) {
      await user.click(destination(name));
      expect(menu().getByRole('button', { current: 'page' })).toBe(destination(name));
    }
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: '更多操作' })).toBeNull();
  } finally {
    cleanup();
    footer.remove();
  }
});

it('restores core destinations from old preferences and persists pins only for optional shortcuts', () => {
  const onOpenSettings = vi.fn();
  const onToggleTheme = vi.fn();
  const footer = document.createElement('div');
  document.body.append(footer);
  localStorage.setItem('setsuna-floating-sidebar-navigation', JSON.stringify({ enabled: true }));
  localStorage.setItem('setsuna-hidden-navigation-entries', JSON.stringify(['pull-requests', 'capabilities', 'automation']));
  localStorage.setItem('setsuna-pinned-navigation-entries', JSON.stringify(['create-app', 'theme']));
  const mount = () => mountNavigation(footer, { onOpenSettings, onToggleTheme });
  const dock = within(footer);
  const openMenu = () => {
    fireEvent.click(dock.getByRole('button', { name: '更多操作' }));
    return within(screen.getByRole('dialog', { name: '更多操作' }));
  };
  try {
    const first = mount();
    const menu = openMenu();
    for (const name of ['对话', 'PR', '插件', '自动化']) {
      expect(dock.getByRole('button', { name })).toBeTruthy();
      expect(menu.queryByRole('button', { name: `固定「${name}」到底栏` })).toBeNull();
    }
    for (const name of ['创建内置应用', '切换到深色模式']) {
      expect(menu.getByRole('button', { name })).toBeTruthy();
      expect(menu.queryByRole('button', { name: `固定「${name}」到底栏` })).toBeNull();
      expect(dock.queryByRole('button', { name })).toBeNull();
    }
    fireEvent.click(menu.getByRole('button', { name: '固定「打开设置」到底栏' }));
    expect(onOpenSettings).not.toHaveBeenCalled();
    fireEvent.click(menu.getByRole('button', { name: '切换到深色模式' }));
    expect(onToggleTheme).toHaveBeenCalledOnce();
    first.unmount();

    mount();
    fireEvent.click(dock.getByRole('button', { name: '打开设置' }));
    expect(onOpenSettings).toHaveBeenCalledOnce();
    fireEvent.click(openMenu().getByRole('button', { name: '固定「打开设置」到底栏' }));
    expect(dock.queryByRole('button', { name: '打开设置' })).toBeNull();
  } finally {
    cleanup();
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
  localStorage.setItem(SIDEBAR_ORDER_STORAGE_KEY, JSON.stringify({ 'navigation-shortcuts': ['pull-requests', 'chat', appId, 'capabilities', 'automation'] }));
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
    expect(footerLabels().slice(0, 3)).toEqual(['对话', 'PR', 'Notes']);
    moveBefore('Notes', 'PR');
    expect(footerLabels().slice(0, 3)).toEqual(['对话', 'Notes', 'PR']);
    expect(onOpenPluginView).not.toHaveBeenCalled();
    first.unmount();

    const expanded = mount();
    expect(footerLabels().slice(0, 3)).toEqual(['对话', 'Notes', 'PR']);
    moveBefore('PR', 'Notes');
    expect(footerLabels().slice(0, 3)).toEqual(['对话', 'PR', 'Notes']);
    expect(saved()?.filter((id) => id !== 'chat')).toEqual(['pull-requests', appId, 'capabilities', 'automation']);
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
