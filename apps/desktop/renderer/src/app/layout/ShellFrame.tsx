import { Copy, Minus, PanelLeft, Plus, Square, X } from 'lucide-react';
import type { CSSProperties, ReactNode, Ref } from 'react';
import { getDesktopPlatform } from '../../shared/lib/desktopPlatform.js';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { IconButton } from '../../shared/ui/primitives.js';
import { ShortcutTooltip } from '../../shared/ui/ShortcutTooltip.js';
import { appRouteTopbarSlotId } from '../../shared/ui/AppRouteTopbarPortal.js';
import { useDesktopWindowState } from './useDesktopWindowState.js';

export function ShellFrame({
  children,
  status,
  rootRef,
  style,
  sidebarCollapsed = false,
  onToggleSidebar,
  showSidebarToggle = true,
  navigation,
  sidebarNavigationRef,
  navigationActions,
  applicationMenu,
  toolbarTitle,
  workspaceToolbar,
  actions,
  onNewChat,
  className = '',
  inspectorOpen = true,
}: {
  children?: ReactNode;
  status?: ReactNode;
  rootRef?: Ref<HTMLDivElement>;
  style?: CSSProperties;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  showSidebarToggle?: boolean;
  navigation?: ReactNode;
  sidebarNavigationRef?: Ref<HTMLDivElement>;
  navigationActions?: ReactNode;
  applicationMenu?: ReactNode;
  toolbarTitle?: ReactNode;
  workspaceToolbar?: ReactNode;
  actions?: ReactNode;
  onNewChat?: () => void;
  className?: string;
  inspectorOpen?: boolean;
}) {
  const { t } = useI18n();
  const showWindowControls = getDesktopPlatform() === 'win32';
  const insetHeaders = showWindowControls && Boolean(applicationMenu);
  const windowState = useDesktopWindowState();
  const windowMaximized = windowState.maximized || windowState.fullScreen;
  const sidebarToggleLabel = t(sidebarCollapsed ? 'shell.sidebar.expand' : 'shell.sidebar.collapse');
  const sidebarToggle = showSidebarToggle && onToggleSidebar ? (
    <ShortcutTooltip commandId="layout.toggleSidebar" label={sidebarToggleLabel} placement="bottom">
      <IconButton label={sidebarToggleLabel} title="" className="app-shell-icon-control" onClick={onToggleSidebar}>
        <PanelLeft size={16} />
      </IconButton>
    </ShortcutTooltip>
  ) : null;
  const rootClassName = [
    'app-shell',
    'desktop-agent-page',
    windowMaximized ? 'app-shell--window-maximized' : '',
    windowState.fullScreen ? 'app-shell--window-fullscreen' : '',
    windowState.focused ? 'app-shell--window-focused' : '',
    inspectorOpen ? 'app-shell--inspector-open' : '',
    insetHeaders ? 'app-shell--inset-headers' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  const routeTopbarSlot = <div className="app-topbar__route-slot" id={appRouteTopbarSlotId} />;
  const contentHeader = (
    <div className={insetHeaders ? 'app-content-header' : 'app-topbar__right'}>
      {routeTopbarSlot}
      {toolbarTitle ? <div className="chat-toolbar-title">{toolbarTitle}</div> : null}
      {status}
      {actions}
    </div>
  );
  const workspaceHeader = (
    <div className={insetHeaders ? 'app-workspace-header' : 'app-topbar__workspace'}>{workspaceToolbar}</div>
  );

  return (
    <div ref={rootRef} className={rootClassName} style={style}>
      <header className="app-topbar">
        <div className="app-topbar__brand">
          <TitlebarNavigation
            actions={navigationActions}
            navigation={navigation}
            sidebarToggle={sidebarToggle}
            onNewChat={sidebarCollapsed && showSidebarToggle ? onNewChat : undefined}
          />
        </div>
        {insetHeaders ? applicationMenu : contentHeader}
        {insetHeaders ? null : workspaceHeader}
        {showWindowControls ? <WindowControls maximized={windowMaximized} /> : null}
        <div className="app-topbar__drag-region" aria-hidden="true" />
      </header>
      <div className={`app-workbench ${inspectorOpen ? '' : 'app-workbench--inspector-closed'}`}>
        {insetHeaders ? contentHeader : null}
        {insetHeaders ? workspaceHeader : null}
        {children}
        {sidebarNavigationRef ? <div className="app-sidebar-navigation" ref={sidebarNavigationRef} /> : null}
      </div>
    </div>
  );
}

function TitlebarNavigation({
  actions,
  navigation,
  onNewChat,
  sidebarToggle,
}: {
  actions?: ReactNode;
  navigation?: ReactNode;
  onNewChat?: () => void;
  sidebarToggle?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="app-topbar__nav">
      {actions}
      {sidebarToggle}
      {onNewChat ? (
        <ShortcutTooltip commandId="app.newChat" label={t('app.newChat')}>
          <IconButton title="" label={t('app.newChat')} className="app-shell-icon-control" onClick={onNewChat}>
            <Plus size={15} />
          </IconButton>
        </ShortcutTooltip>
      ) : null}
      {navigation}
    </div>
  );
}

function WindowControls({ maximized }: { maximized: boolean }) {
  const controls = window.setsunaDesktop?.windowControls;
  const { t } = useI18n();

  return (
    <div className="app-window-controls" aria-label={t('shell.window.controls')}>
      <IconButton className="app-shell-icon-control" label={t('shell.window.minimize')} onClick={() => void controls?.minimize()}>
        <Minus size={14} />
      </IconButton>
      <IconButton className="app-shell-icon-control" label={t(maximized ? 'shell.window.restore' : 'shell.window.maximize')} onClick={() => void controls?.toggleMaximize()}>
        {maximized ? <Copy size={14} /> : <Square size={14} />}
      </IconButton>
      <IconButton className="app-shell-icon-control app-window-controls__close" label={t('shell.window.close')} onClick={() => void controls?.close()}>
        <X size={14} />
      </IconButton>
    </div>
  );
}
