import { ResizeHandle } from '@setsuna-desktop/renderer-ui';
import { createContext, useContext, type ComponentPropsWithoutRef, type HTMLAttributes, type PointerEvent, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../i18n/I18nProvider.js';

export const AppSidebarPreviewContext = createContext<{
  phase: 'open' | 'closing';
  footerRef?: Ref<HTMLDivElement>;
  regionProps: Pick<HTMLAttributes<HTMLElement>, 'onPointerEnter' | 'onPointerLeave' | 'onPointerDownCapture' | 'onFocusCapture' | 'onBlurCapture'>;
} | null>(null);

/** Portal events follow the owner tree, so register sidebar interactions at this boundary too. */
export function AppSidebarPortal({ container, children }: { container: HTMLElement; children: ReactNode }) {
  const preview = useContext(AppSidebarPreviewContext);
  return createPortal(<div className="app-sidebar-portal" {...preview?.regionProps}>{children}</div>, container);
}

export function AppSidebar({
  as: Element = 'aside',
  className = '',
  children,
  elementRef,
  ...props
}: ComponentPropsWithoutRef<'aside'> & { as?: 'aside' | 'nav'; elementRef?: Ref<HTMLElement> }) {
  const preview = useContext(AppSidebarPreviewContext);
  return (
    <div className="app-sidebar-slot" data-sidebar-preview={preview?.phase} {...preview?.regionProps}
      {...{ inert: preview?.phase === 'closing' ? '' : undefined }}>
      <Element {...props} ref={elementRef} className={`app-sidebar ${className}`}>
        {children}
      </Element>
      {preview?.footerRef ? <div className="app-sidebar-navigation" ref={preview.footerRef} /> : null}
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
