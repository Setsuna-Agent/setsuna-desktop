import { GripVertical } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type PointerEvent } from 'react';
import { getDesktopPlatform } from '../../shared/lib/desktopPlatform.js';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { readBrowserStorageValue, writeBrowserStorageValue } from '../../shared/preferences/browserStorage.js';
import { IconButton } from '../../shared/ui/primitives.js';
import { useToast } from '../providers/ToastProvider.js';
import { SidebarNavigationFooter } from './SidebarNavigationFooter.js';

const STORAGE_KEY = 'setsuna-floating-sidebar-navigation';
type Position = { x: number; y: number };
type Preference = { enabled: boolean; position: Position };
type TitlebarBounds = { left: number; right: number; bottom: number };
const DEFAULT_PREFERENCE: Preference = { enabled: false, position: { x: 0, y: 1 } };

const clamp = (value: number) => Math.min(Math.max(value, 0), 1);

function clearWindowControls(position: Position, bounds: TitlebarBounds | null): Position {
  if (!bounds || position.y >= bounds.bottom) return position;
  if (bounds.left > bounds.right) return { ...position, y: bounds.bottom };
  return { ...position, x: Math.min(Math.max(position.x, bounds.left), bounds.right) };
}

function readPreference(): Preference {
  try {
    const value = JSON.parse(readBrowserStorageValue(STORAGE_KEY) ?? 'null') as Partial<Preference> | null;
    if (!value) return DEFAULT_PREFERENCE;
    const { x, y } = value.position ?? DEFAULT_PREFERENCE.position;
    return { enabled: value.enabled === true, position: {
      x: Number.isFinite(x) ? clamp(x) : DEFAULT_PREFERENCE.position.x,
      y: Number.isFinite(y) ? clamp(y) : DEFAULT_PREFERENCE.position.y,
    } };
  } catch { return DEFAULT_PREFERENCE; }
}

export function useFloatingSidebarNavigation() {
  const [preference, setPreference] = useState(readPreference);
  const { t } = useI18n();
  const toast = useToast();
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY || event.key === null) setPreference(readPreference());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  function update(change: Partial<Preference>) {
    const next = { ...readPreference(), ...change };
    if (!writeBrowserStorageValue(STORAGE_KEY, JSON.stringify(next))) {
      toast.error(t('sidebar.navigationSaveFailed'));
      return false;
    }
    setPreference(next);
    return true;
  }

  return { ...preference, update };
}

export function FloatingSidebarNavigation({ position, onMove, ...footer }: Omit<ComponentProps<typeof SidebarNavigationFooter>, 'dragHandle'> & {
  position: Position;
  onMove(position: Position): void;
}) {
  const { t } = useI18n();
  const layerRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; grabX: number; grabY: number; position?: Position } | null>(null);
  const [draft, setDraft] = useState<Position | null>(null);
  const [titlebarBounds, setTitlebarBounds] = useState<TitlebarBounds | null>(null);
  // Position is a fraction of the free space, so resizing keeps the entire toolbar on screen.
  const displayed = clearWindowControls(draft ?? position, titlebarBounds);

  useLayoutEffect(() => {
    const layer = layerRef.current;
    const toolbar = toolbarRef.current;
    const titlebar = document.querySelector<HTMLElement>('.app-shell > .app-topbar');
    if (!layer || !toolbar || !titlebar) return;
    // The macOS native buttons end before the DOM navigation. Windows renders its window buttons in the titlebar.
    const macControlsEdge = getDesktopPlatform() === 'darwin' ? titlebar.querySelector('.app-topbar__nav') : null;
    const windowControls = titlebar.querySelector('.app-window-controls');
    const measure = () => {
      const area = layer.getBoundingClientRect();
      const bar = toolbar.getBoundingClientRect();
      const horizontalRange = Math.max(1, area.width - bar.width);
      setTitlebarBounds({
        left: macControlsEdge ? (macControlsEdge.getBoundingClientRect().left - area.left) / horizontalRange : 0,
        right: windowControls ? (windowControls.getBoundingClientRect().left - area.left - bar.width) / horizontalRange : 1,
        bottom: clamp((titlebar.getBoundingClientRect().bottom - area.top) / Math.max(1, area.height - bar.height)),
      });
    };
    const observer = new ResizeObserver(measure);
    for (const element of [layer, toolbar, titlebar, macControlsEdge, windowControls]) {
      if (element) observer.observe(element);
    }
    measure();
    return () => observer.disconnect();
  }, []);

  function positionAt(left: number, top: number): Position | undefined {
    const layer = layerRef.current?.getBoundingClientRect();
    const toolbar = toolbarRef.current?.getBoundingClientRect();
    if (!layer || !toolbar) return;
    return clearWindowControls({
      x: clamp((left - layer.left) / Math.max(1, layer.width - toolbar.width)),
      y: clamp((top - layer.top) / Math.max(1, layer.height - toolbar.height)),
    }, titlebarBounds);
  }

  function finish(event: PointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current;
    if (drag?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDraft(null);
    if (event.type === 'pointerup' && drag.position) onMove(drag.position);
  }

  return <div className="app-floating-sidebar-navigation-layer" ref={layerRef}>
    <div className="app-floating-sidebar-navigation" ref={toolbarRef} style={{
      left: `${displayed.x * 100}%`, top: `${displayed.y * 100}%`,
      translate: `${-displayed.x * 100}% ${-displayed.y * 100}%`,
    }}>
      <SidebarNavigationFooter {...footer} dragHandle={(
        <IconButton label={t('sidebar.moveFloatingNavigation')} className="app-shell-icon-control app-navigation__move"
          onPointerDown={(event) => {
            const toolbar = toolbarRef.current?.getBoundingClientRect();
            if (!toolbar || event.button !== 0 || dragRef.current) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            dragRef.current = { pointerId: event.pointerId, grabX: event.clientX - toolbar.left, grabY: event.clientY - toolbar.top };
          }}
          onPointerMove={(event) => {
            const drag = dragRef.current;
            if (!drag || drag.pointerId !== event.pointerId) return;
            drag.position = positionAt(event.clientX - drag.grabX, event.clientY - drag.grabY);
            setDraft(drag.position ?? null);
          }}
          onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
          onKeyDown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            const toolbar = toolbarRef.current?.getBoundingClientRect();
            if (!toolbar || dragRef.current) return;
            const dx = event.key === 'ArrowLeft' ? -16 : event.key === 'ArrowRight' ? 16 : 0;
            const dy = event.key === 'ArrowUp' ? -16 : event.key === 'ArrowDown' ? 16 : 0;
            if (!dx && !dy) return;
            event.preventDefault();
            event.stopPropagation();
            const next = positionAt(toolbar.left + dx, toolbar.top + dy);
            if (next) onMove(next);
          }}>
          <GripVertical size={14} aria-hidden="true" />
        </IconButton>
      )} />
    </div>
  </div>;
}
