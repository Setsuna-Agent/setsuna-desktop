import { CloseIcon } from '@setsuna-desktop/renderer-ui';
import { Copy, Minus, PanelLeft, Square, SquarePen } from 'lucide-react';
import type { CSSProperties, ReactNode, Ref } from 'react';
import { getDesktopPlatform } from '../../shared/lib/desktopPlatform.js';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { IconButton } from '../../shared/ui/primitives.js';
import { ShortcutTooltip } from '../../shared/ui/ShortcutTooltip.js';
import { AppSidebarPreviewContext } from '../../shared/ui/AppSidebar.js';
import { appRouteTopbarSlotId } from '../../shared/ui/AppRouteTopbarPortal.js';
import { useSidebarContentTransition, type SidebarLocation } from './useSidebarContentTransition.js';
import { useDesktopWindowState } from './useDesktopWindowState.js';
import type { useSidebarHoverPreview } from '../controller/useSidebarHoverPreview.js';

export function ShellFrame({
  children,
  status,
  rootRef,
  style,
  sidebarCollapsed = false,
  sidebarLocation = null,
  onToggleSidebar,
  showSidebarToggle = true,
  navigation,
  sidebarNavigationRef,
  sidebarPreview,
  navigationActions,
  contentPending,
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
  sidebarLocation?: SidebarLocation;
  onToggleSidebar?: () => void;
  showSidebarToggle?: boolean;
  navigation?: ReactNode;
  sidebarNavigationRef?: Ref<HTMLDivElement>;
  sidebarPreview?: ReturnType<typeof useSidebarHoverPreview>;
  navigationActions?: ReactNode;
  contentPending?: boolean;
  toolbarTitle?: ReactNode;
  workspaceToolbar?: ReactNode;
  actions?: ReactNode;
  onNewChat?: () => void;
  className?: string;
  inspectorOpen?: boolean;
}) {
  const { t } = useI18n();
  const showWindowControls = getDesktopPlatform() === 'win32';
  const windowState = useDesktopWindowState();
  const sidebarTransition = useSidebarContentTransition(sidebarLocation, sidebarCollapsed);
  const windowMaximized = windowState.maximized || windowState.fullScreen;
  const sidebarToggleLabel = t(sidebarCollapsed ? 'shell.sidebar.expand' : 'shell.sidebar.collapse');
  const sidebarToggle = showSidebarToggle && onToggleSidebar ? (
    <ShortcutTooltip commandId="layout.toggleSidebar" label={sidebarToggleLabel} placement="bottom" disabled={Boolean(sidebarPreview?.phase)}>
      <IconButton
        {...sidebarPreview?.triggerProps}
        label={sidebarToggleLabel}
        title=""
        className="app-shell-icon-control app-shell-icon-control--icon-state"
        aria-expanded={!sidebarCollapsed || sidebarPreview?.phase === 'open'}
        onClick={onToggleSidebar}
      >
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
    className,
  ]
    .filter(Boolean)
    .join(' ');
  const routeTopbarSlot = <div className="app-topbar__route-slot" id={appRouteTopbarSlotId} />;
  const contentHeader = (
    <div className="app-topbar__right" {...{ inert: contentPending ? '' : undefined }}>
      {routeTopbarSlot}
      {toolbarTitle ? <div className="chat-toolbar-title">{toolbarTitle}</div> : null}
      {status}
      {actions}
    </div>
  );
  const workspaceHeader = <div className="app-topbar__workspace">{workspaceToolbar}</div>;

  const frame = (
    <div ref={rootRef} className={rootClassName} style={style} data-sidebar-transition={sidebarTransition}>
      <header className="app-topbar">
        <div className="app-topbar__brand">
          <TitlebarNavigation
            actions={navigationActions}
            navigation={navigation}
            sidebarToggle={sidebarToggle}
            onNewChat={sidebarCollapsed && showSidebarToggle ? onNewChat : undefined}
          />
        </div>
        {contentHeader}
        {workspaceHeader}
        {showWindowControls ? <WindowControls maximized={windowMaximized} /> : null}
      </header>
      <div className={`app-workbench ${inspectorOpen ? '' : 'app-workbench--inspector-closed'}`}>
        {children}
        {sidebarNavigationRef && !sidebarPreview?.phase ? <div className="app-sidebar-navigation" ref={sidebarNavigationRef} /> : null}
      </div>
    </div>
  );
  return (
    <AppSidebarPreviewContext.Provider value={sidebarPreview?.phase
      ? { phase: sidebarPreview.phase, regionProps: sidebarPreview.regionProps, footerRef: sidebarNavigationRef }
      : null}>
      {frame}
    </AppSidebarPreviewContext.Provider>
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
      {sidebarToggle}
      {onNewChat ? (
        <ShortcutTooltip commandId="app.newChat" label={t('app.newChat')}>
          <IconButton title="" label={t('app.newChat')} className="app-shell-icon-control" onClick={onNewChat}>
            <SquarePen size={15} aria-hidden="true" />
          </IconButton>
        </ShortcutTooltip>
      ) : null}
      {navigation}
      {actions}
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
      <IconButton
        className="app-shell-icon-control app-window-controls__maximize"
        label={t(maximized ? 'shell.window.restore' : 'shell.window.maximize')}
        onClick={() => void controls?.toggleMaximize()}
      >
        {maximized ? <Copy /> : <Square />}
      </IconButton>
      <IconButton className="app-shell-icon-control" label={t('shell.window.close')} onClick={() => void controls?.close()}>
        <CloseIcon size={14} />
      </IconButton>
    </div>
  );
}
