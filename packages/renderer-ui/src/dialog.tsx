// beUI's center-modal surface, with Radix owning focus and dismissal.
import { Dialog as Primitive } from 'radix-ui';
import { CloseIcon } from './icons/action-icons.js';
import { useRef, type ClipboardEventHandler, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import { overlayContainer, useUiTheme } from './portal.js';
import { IconButton } from './button.js';
import { useUiLabels } from './locale.js';
import { cn } from './utils.js';

export type DialogProps = {
  open?: boolean;
  title?: ReactNode;
  description?: ReactNode;
  headerActions?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  width?: number | string;
  closeLabel?: string;
  dismissible?: boolean;
  showClose?: boolean;
  onClose(): void;
  'aria-label'?: string;
  onPaste?: ClipboardEventHandler<HTMLElement>;
} & Pick<ComponentPropsWithoutRef<typeof Primitive.Content>, 'onCloseAutoFocus' | 'onEscapeKeyDown' | 'onKeyDown'>;
export function Dialog({ open = true, title, description, headerActions, children, footer, className, width = 640, closeLabel, dismissible = true, showClose = true,
  onClose, onCloseAutoFocus, onEscapeKeyDown, onKeyDown, onPaste, 'aria-label': label }: DialogProps) {
  const labels = useUiLabels();
  const theme = useUiTheme();
  const closeText = closeLabel ?? labels.close;
  const contentRef = useRef<HTMLElement | null>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  // Capture before child autoFocus runs; closed dialogs can stay mounted between uses.
  if (open && !wasOpen.current && typeof document !== 'undefined') previousFocus.current = document.activeElement as HTMLElement | null;
  wasOpen.current = open;
  const heading = <Primitive.Title asChild><div className="sd-dialog__title">{title ?? label ?? closeText}</div></Primitive.Title>;
  return <Primitive.Root open={open} onOpenChange={(next) => { if (!next && dismissible) onClose(); }}>
    <Primitive.Portal container={overlayContainer()}>
      <Primitive.Overlay className="sd-dialog-overlay" data-ui-theme={theme} />
      <Primitive.Content asChild aria-modal="true" aria-label={label} {...(!description ? { 'aria-describedby': undefined } : {})}
        onKeyDown={onKeyDown}
        onOpenAutoFocus={(event) => {
          // Explicit field autoFocus is already respected by Radix; otherwise focus the surface.
          event.preventDefault();
          contentRef.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          if (event.defaultPrevented) return;
          event.preventDefault();
          previousFocus.current?.focus({ preventScroll: true });
        }}
        onEscapeKeyDown={(event) => { onEscapeKeyDown?.(event); if (!dismissible) event.preventDefault(); }}
        onPointerDownOutside={(event) => {
          const target = event.detail.originalEvent.target;
          // Dismissing feedback must not discard the form that reported the failure.
          if (!dismissible || (target instanceof Element && target.closest('[data-toast-region]'))) event.preventDefault();
        }}>
        <section ref={contentRef} data-ui-theme={theme} className={cn('sd-dialog', className)} style={{ width }} onPaste={onPaste}>
          <header className={cn('sd-dialog__header', !title && 'sd-visually-hidden')}>
            {headerActions ? <div className="sd-dialog__header-row">
              {heading}<div className="sd-dialog__header-actions">{headerActions}</div>
            </div> : heading}
            {description ? <Primitive.Description asChild><div className="sd-dialog__description">{description}</div></Primitive.Description> : null}
          </header>
          {showClose ? <Primitive.Close asChild><IconButton className="sd-dialog__close" label={closeText} disabled={!dismissible}><CloseIcon size={16} /></IconButton></Primitive.Close> : null}
          <div className="sd-dialog__body">{children}</div>
          {footer ? <footer className="sd-dialog__footer">{footer}</footer> : null}
        </section>
      </Primitive.Content>
    </Primitive.Portal>
  </Primitive.Root>;
}
