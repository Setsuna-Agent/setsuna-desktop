import { ResizeHandle } from '@setsuna-desktop/renderer-ui';
import type { ComponentPropsWithoutRef, PointerEvent, Ref } from 'react';
import { useI18n } from '../i18n/I18nProvider.js';

export function AppSidebar({
  as: Element = 'aside',
  className = '',
  children,
  elementRef,
  ...props
}: ComponentPropsWithoutRef<'aside'> & { as?: 'aside' | 'nav'; elementRef?: Ref<HTMLElement> }) {
  return (
    <div className="app-sidebar-slot">
      <Element {...props} ref={elementRef} className={`app-sidebar ${className}`}>
        {children}
      </Element>
    </div>
  );
}

export function AppSidebarResizeHandle({ width, minWidth, maxWidth, onResizeStart, onResizeStep }: {
  width: number;
  minWidth: number;
  maxWidth: number;
  onResizeStart(event: PointerEvent<HTMLButtonElement>): void;
  onResizeStep(delta: number): void;
}) {
  const { t } = useI18n();
  return (
    <ResizeHandle
      className="desktop-agent-sidebar__resize-handle"
      aria-label={t('sidebar.resize')}
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      aria-valuenow={width}
      title={t('sidebar.resizeHint')}
      onPointerDown={onResizeStart}
      onKeyDown={(event) => {
        const delta = event.key === 'ArrowLeft' ? -16 : event.key === 'ArrowRight' ? 16
          : event.key === 'Home' ? minWidth - width : event.key === 'End' ? maxWidth - width : null;
        if (delta === null) return;
        event.preventDefault();
        onResizeStep(delta);
      }}
    />
  );
}
