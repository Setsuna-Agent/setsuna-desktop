// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createRef } from 'react';
import { composeRendererMessages } from '@setsuna-desktop/feature-core/renderer';
import { runtimeActivityRendererFeature } from '@setsuna-desktop/feature-runtime-activity/renderer';
import type { PluginManagementRendererService, PluginManagementSnapshot } from '@setsuna-desktop/feature-plugin-management/contracts';
import { hostMessages } from '../../../../src/shared/i18n/messages.js';
import { AppNavigation } from '../../../../src/app/layout/AppNavigation.js';
import { CapabilitiesRefreshBoundary } from '../../../../src/composition/CapabilitiesRefreshBoundary.js';
import { PluginManagementFeatureServiceBoundary } from '../../../../src/composition/PluginManagementFeatureBoundary.js';
import { I18nProvider } from '../../../../src/shared/i18n/I18nProvider.js';
import { RendererPluginTestHost } from '../../support/RendererPluginTestHost.js';

const messageCatalog = composeRendererMessages(hostMessages, [{ module: runtimeActivityRendererFeature }]);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('opens app information from the sidebar navigation menu, handles external link failure and retry, and restores menu focus on close', async ({ onTestFinished }) => {
  const openExternal = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  vi.stubGlobal('setsunaDesktop', {
    desktop: { platform: 'win32', setInterfaceLanguage: vi.fn(async () => true) },
    links: { openExternal },
  });
  const noop = () => undefined;
  const snapshot: PluginManagementSnapshot = { catalogRevision: '', extensions: [], marketplace: [], marketplaceErrors: [], plugins: [] };
  const service = { getSnapshot: () => snapshot, subscribe: () => noop } as unknown as PluginManagementRendererService;
  const coordinator = { refresh: async () => undefined, refreshAll: async () => undefined, register: () => noop };
  localStorage.setItem('setsuna-pinned-navigation-entries-v2', JSON.stringify(['about']));
  const footer = document.body.appendChild(document.createElement('div'));
  onTestFinished(() => footer.remove());
  render(
    <I18nProvider initialLocale="zh-CN" messageCatalog={messageCatalog}>
      <CapabilitiesRefreshBoundary coordinator={coordinator}>
        <PluginManagementFeatureServiceBoundary service={service}>
          <AppNavigation footer={footer} activeView="chat" activeProjectId={null} selectedPluginViewKey={null}
            searchOpen={false} searchTriggerRef={createRef<HTMLButtonElement>()}
            runtimeActivityTriggerRef={createRef<HTMLButtonElement>()} onToggleTheme={noop} onToggleSearch={noop}
            onOpenChat={noop} onOpenCapabilities={noop} onOpenPullRequests={noop}
            onOpenAutomation={noop} onOpenPluginView={noop} onRefreshPluginView={noop} onViewPlugin={noop}
            onCreateApp={async () => false} onFocusComposer={noop} onOpenRuntimeActivity={noop} onOpenSettings={noop} />
        </PluginManagementFeatureServiceBoundary>
      </CapabilitiesRefreshBoundary>
    </I18nProvider>,
    { wrapper: RendererPluginTestHost },
  );
  const dock = within(footer);
  expect(dock.queryByRole('button', { name: '关于 Setsuna Desktop' })).toBeNull();
  const more = dock.getByRole('button', { name: '更多操作' });
  fireEvent.click(more);
  fireEvent.click(screen.getByRole('button', { name: '关于 Setsuna Desktop' }));
  const dialog = screen.getByRole('dialog', { name: '关于 Setsuna Desktop' });
  expect(within(dialog).getByText(/^v\d+\.\d+\.\d+/u)).toBeTruthy();
  expect(within(dialog).getByText('Windows')).toBeTruthy();
  expect(within(dialog).getByText('MIT')).toBeTruthy();

  const clickReleaseNotes = async () => {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    await act(async () => { within(dialog).getByRole('link', { name: '更新日志' }).dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
  };
  await clickReleaseNotes();
  expect(openExternal).toHaveBeenCalledWith('https://github.com/Setsuna-Agent/setsuna-desktop/releases');
  expect(screen.getByText(/链接打开失败/u)).toBeTruthy();
  await clickReleaseNotes();
  await waitFor(() => expect(screen.queryByText(/链接打开失败/u)).toBeNull());

  fireEvent.click(within(dialog).getAllByRole('button', { name: '关闭' }).at(-1)!);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement).toBe(more);
});
