import { IconButton, ResizeHandle } from '@setsuna-desktop/renderer-ui';
import { X } from 'lucide-react';
import { useLayoutEffect, useRef, type CSSProperties, type RefObject } from 'react';
import { DESKTOP_BROWSER_PARTITION, type BrowserDesktopBridge, type BrowserExtension, type BrowserExtensionPanel, type BrowserExtensionPanelOpener } from '../../contracts/index.js';
import type { BrowserTranslate } from '../messages.js';
import { useBrowserExtensionPanelResize } from './useBrowserExtensionPanelResize.js';
import './side-panel.css';

type SetOpener = BrowserDesktopBridge['setExtensionPanelOpener'];

export function BrowserExtensionSidePanel({ panel, extensions, contentRef, visible, position, translate, onClose, onWidthChange, opener = null, setOpener }: {
  panel: BrowserExtensionPanel | null;
  extensions: readonly BrowserExtension[];
  contentRef: RefObject<HTMLDivElement | null>;
  visible: boolean;
  position: CSSProperties;
  translate: BrowserTranslate;
  onClose(): void;
  onWidthChange(width: number): void;
  opener?: BrowserExtensionPanelOpener;
  setOpener?: SetOpener;
}) {
  const extension = extensions.find(({ id, enabled }) => enabled && id === panel?.id);
  const resize = useBrowserExtensionPanelResize(Boolean(extension && panel && visible), contentRef);
  useLayoutEffect(() => onWidthChange(resize.width), [onWidthChange, resize.width]);
  if (!extension || !panel) return null;
  return <aside ref={resize.panelRef} className={`browser-extension-panel browser-extension-panel--window${visible ? '' : ' is-hidden'}`}
    aria-label={extension.name} aria-hidden={!visible || undefined} {...(!visible ? { inert: '' } : {})}
    style={{ ...position, width: resize.width }}>
    <ResizeHandle {...resize.handleProps}
      className={`browser-extension-panel__resize-handle${resize.resizing ? ' is-resizing' : ''}`}
      aria-label={translate('feature.browser.extension.resizePanel')}
      title={translate('feature.browser.extension.resizePanel')}
      aria-valuemin={resize.minWidth} aria-valuemax={resize.maxWidth} aria-valuenow={resize.width} />
    <div className="browser-extension-panel__header">
      {extension.icon ? <img src={extension.icon} alt="" /> : null}
      <span>{extension.name}</span>
      <IconButton label={translate('feature.browser.extension.closePanel')} onClick={onClose}><X size={14} /></IconButton>
    </div>
    <ExtensionPanelGuest key={`${panel.id}:${panel.webContentsId ?? 'window'}:${panel.url}`} url={panel.url}
      opener={opener} setOpener={setOpener} />
  </aside>;
}

function ExtensionPanelGuest({ url, opener, setOpener }: { url: string; opener: BrowserExtensionPanelOpener; setOpener?: SetOpener }) {
  const ref = useRef<Electron.WebviewTag>(null);
  useLayoutEffect(() => {
    const guest = ref.current;
    if (!guest || !setOpener) return;
    const bind = () => {
      try { void setOpener(guest.getWebContentsId(), opener).catch(() => undefined); }
      catch { /* Electron exposes the guest ID after attachment. */ }
    };
    guest.addEventListener('dom-ready', bind);
    bind();
    return () => { guest.removeEventListener('dom-ready', bind); };
  }, [opener, setOpener]);
  return <webview ref={ref} className="browser-extension-panel__content" src={url}
    partition={DESKTOP_BROWSER_PARTITION} allowpopups={'true' as unknown as boolean} />;
}
