import { Button } from '@setsuna-desktop/renderer-ui';
import { ArrowLeft, ArrowRight, ExternalLink, House, RefreshCw, SquareDashedMousePointer, X } from 'lucide-react';
import type { ComponentProps, MouseEvent, ReactNode, RefObject } from 'react';
import { BrowserWindowMenu, type BrowserToolbarAction } from './BrowserWindowMenu.js';
import { BrowserFavoritesIcon } from './records/recordIcons.js';

export function BrowserToolbar({ compact, navigationInMenu, tabId, navigation, bookmark, annotation, onOpenExternal,
  addressBar, passwords, extensions, records, menu,
}: {
  compact: boolean;
  navigationInMenu: boolean;
  tabId: string;
  navigation: {
    canGoBack: boolean;
    canGoForward: boolean;
    loading: boolean;
    reloadDisabled: boolean;
    reloadMenuOpen: boolean;
    home?: { active: boolean; onOpen(): void };
    onHistory(direction: 'back' | 'forward'): void;
    onReload(): void;
    onReloadMenu(event: MouseEvent<HTMLButtonElement>): void;
  };
  bookmark: { active: boolean; disabled: boolean; url: string; iconRef: RefObject<SVGSVGElement>; onToggle(): void };
  annotation: { open: boolean; disabled: boolean; onToggle(): void };
  onOpenExternal?: () => void;
  addressBar: ReactNode;
  passwords: ReactNode;
  extensions: ReactNode;
  records: ReactNode;
  menu: Omit<ComponentProps<typeof BrowserWindowMenu>, 'toolbarActions' | 'onReload' | 'onReloadMenu'>;
}) {
  const t = menu.translate;
  const backAction: BrowserToolbarAction = {
    id: 'back', label: t('feature.browser.back'), icon: <ArrowLeft size={14} />,
    disabled: !navigation.canGoBack, onSelect: () => navigation.onHistory('back'),
  };
  const forwardAction: BrowserToolbarAction = {
    id: 'forward', label: t('feature.browser.forward'), icon: <ArrowRight size={14} />,
    disabled: !navigation.canGoForward, onSelect: () => navigation.onHistory('forward'),
  };
  const homeAction: BrowserToolbarAction | undefined = navigation.home ? {
    id: 'home', label: t('feature.browser.home'), icon: <House size={13} />,
    pressed: navigation.home.active, onSelect: navigation.home.onOpen,
  } : undefined;
  const bookmarkAction: BrowserToolbarAction = {
    id: 'bookmark', label: t(bookmark.active ? 'feature.browser.removeBookmark' : 'feature.browser.addBookmark'),
    icon: <BrowserFavoritesIcon key={bookmark.url} ref={bookmark.iconRef} aria-hidden="true" fill={bookmark.active ? 'currentColor' : 'none'} size={13} />,
    disabled: bookmark.disabled, pressed: bookmark.active, onSelect: bookmark.onToggle,
  };
  const annotationAction: BrowserToolbarAction = {
    id: 'annotation', label: t('feature.browser.annotation.label'), icon: <SquareDashedMousePointer size={13} />,
    disabled: annotation.disabled, pressed: annotation.open, onSelect: annotation.onToggle,
  };
  const toolbarActions = compact ? [
    navigationInMenu ? backAction : undefined, forwardAction, homeAction, bookmarkAction,
    { ...annotationAction, label: t(annotation.open ? 'feature.browser.annotation.close' : 'feature.browser.annotation.label') },
    onOpenExternal ? { id: 'external', label: t('feature.browser.openExternal'), icon: <ExternalLink size={13} />, onSelect: onOpenExternal } : undefined,
  ].filter((action) => action !== undefined) : undefined;

  return (
    <header className="desktop-browser-navigation sd-panel-toolbar" data-compact={compact || undefined}>
      {navigationInMenu ? null : <div className="desktop-browser-navigation__controls sd-panel-toolbar__surface">
        <BrowserToolbarButton action={backAction} />
        {!compact ? <BrowserToolbarButton action={forwardAction} /> : null}
        <Button variant="ghost" className="desktop-browser-navigation__button" type="button" disabled={navigation.reloadDisabled}
          aria-label={t(navigation.loading ? 'feature.browser.stop' : 'feature.browser.refresh')} onClick={navigation.onReload}
          onContextMenu={navigation.onReloadMenu} data-overlay-open={navigation.reloadMenuOpen ? '' : undefined}>
          {navigation.loading ? <X size={13} /> : <RefreshCw size={13} />}
        </Button>
        {!compact && homeAction ? <BrowserToolbarButton action={homeAction} /> : null}
      </div>}
      {addressBar}
      <div className={`desktop-browser-navigation__tools${compact ? ' sd-panel-toolbar__surface sd-panel-toolbar__actions' : ''}`}>
        <div className="desktop-browser-navigation__actions sd-panel-toolbar__surface sd-panel-toolbar__actions">
          {!compact ? <>
            <BrowserToolbarButton action={bookmarkAction} />
            <BrowserToolbarButton action={annotationAction} />
          </> : null}
          {passwords}
        </div>
        <div className="desktop-browser-navigation__actions sd-panel-toolbar__surface sd-panel-toolbar__actions">
          {extensions}
          {records}
          <BrowserWindowMenu key={tabId} {...menu} toolbarActions={toolbarActions}
            onReload={navigation.onReload} onReloadMenu={navigation.onReloadMenu} />
        </div>
      </div>
    </header>
  );
}

function BrowserToolbarButton({ action }: { action: BrowserToolbarAction }) {
  return (
    <Button variant="ghost" className={`desktop-browser-navigation__button${action.pressed ? ' is-active' : ''}`}
      type="button" aria-label={action.label} aria-pressed={action.pressed} title={action.label}
      disabled={action.disabled} onClick={action.onSelect}>
      {action.icon}
    </Button>
  );
}
