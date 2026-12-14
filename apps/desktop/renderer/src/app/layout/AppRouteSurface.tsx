import { lazy, Suspense, useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { shellRouteSlot, type RendererAppRouteId } from '@setsuna-desktop/renderer-contracts/shell';
import { DesignRouteBusyContext } from '../../composition/design/DesignChatHost.js';
import { BrowserWindowFeatureBoundary } from '../../composition/BrowserWorkspaceFeatureBoundary.js';
import { useRendererOwnedSlots } from '../../kernel/renderer-plugins/RendererKernelProvider.js';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { isConversationView } from '../mainViews.js';
import { PluginRouteAdapter, type PluginRouteAdapterProps } from './PluginRouteAdapter.js';
import { PageSessionProvider } from '@setsuna-desktop/renderer-ui';

const WorkspaceBrowserPanelLayer = lazy(async () => ({
  default: (await import('./workspace/WorkspaceBrowserPanelLayer.js')).WorkspaceBrowserPanelLayer,
}));

export function AppRouteSurface({ activeView, loadingChat, browserPanels, pluginProps, renderDefault }: Readonly<{
  activeView: RendererAppRouteId;
  loadingChat?: boolean;
  browserPanels?: Omit<ComponentProps<typeof WorkspaceBrowserPanelLayer>, 'conversationVisible'>;
  pluginProps: Omit<PluginRouteAdapterProps, 'active'>;
  renderDefault(routeId: Exclude<RendererAppRouteId, 'plugin'>): ReactNode;
}>) {
  const slots = useRendererOwnedSlots();
  const { t } = useI18n();
  const pluginActive = activeView === 'plugin';
  const designActive = activeView === 'design';
  const conversationActive = isConversationView(activeView);
  const conversationVisible = conversationActive && !loadingChat;
  const [designBusy, setDesignBusy] = useState(false);
  const [pluginOpened, setPluginOpened] = useState(pluginActive);
  useEffect(() => { if (pluginActive) setPluginOpened(true); }, [pluginActive]);
  const renderRoute = (routeId: Exclude<RendererAppRouteId, 'plugin'>) => slots.keyed(shellRouteSlot, routeId, {
    routeId, renderDefault: () => renderDefault(routeId),
  });
  const visibleThreadId = conversationVisible ? browserPanels?.currentThread?.id ?? null : null;
  return <BrowserWindowFeatureBoundary visibleThreadId={visibleThreadId}><PageSessionProvider>
    {/* Keep inline edits and uploads alive until a different conversation actually commits. */}
    <div className={conversationActive ? 'app-conversation-content app-conversation-content--active' : 'app-conversation-content'}
      aria-hidden={loadingChat || undefined} {...{ inert: loadingChat ? '' : undefined }}>
      {browserPanels?.instances.length ? <Suspense fallback={null}>
        <WorkspaceBrowserPanelLayer {...browserPanels} conversationVisible={conversationVisible} />
      </Suspense> : null}
      {conversationActive ? renderRoute(activeView) : null}
    </div>
    {loadingChat ? (
      <main className="app-route-loading" aria-busy="true">
        <span className="sd-spinner" role="status" aria-label={t('common.loading')} />
      </main>
    ) : null}
    {pluginActive || designActive || conversationActive ? null : renderRoute(activeView)}
    {designActive || designBusy ? <div className="app-design-route-layer" aria-hidden={!designActive || undefined}
      {...{ inert: designActive ? undefined : '' }}>
      <DesignRouteBusyContext.Provider value={setDesignBusy}>
        {renderRoute('design')}
      </DesignRouteBusyContext.Provider>
    </div> : null}
    {/* Keep the route owner and its DOM in place after the first visit. Reparenting
        an iframe would reload it even if React retained the component state. */}
    {pluginActive || pluginOpened ? <div className="plugin-route-layer" hidden={!pluginActive}>
      {slots.keyed(shellRouteSlot, 'plugin', {
        routeId: 'plugin',
        renderDefault: () => <PluginRouteAdapter {...pluginProps} active={pluginActive} />,
      })}
    </div> : null}
  </PageSessionProvider></BrowserWindowFeatureBoundary>;
}
