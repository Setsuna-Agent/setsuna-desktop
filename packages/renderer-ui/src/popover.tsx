import { Slot, HoverCard, Popover as Primitive, Tooltip as TooltipPrimitive } from 'radix-ui';
import { forwardRef, useCallback, useEffect, useMemo, useRef, useState, type ComponentPropsWithoutRef, type HTMLAttributes, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { floatingPlacement, overlayContainer, useUiTheme, type Placement } from './portal.js';
import { cn } from './utils.js';

export type PopoverProps = Omit<HTMLAttributes<HTMLElement>, 'children' | 'content'> & Pick<ComponentPropsWithoutRef<typeof Primitive.Content>,
  'onOpenAutoFocus' | 'onCloseAutoFocus' | 'onInteractOutside' | 'hideWhenDetached' | 'sideOffset' | 'avoidCollisions'> & {
  'data-overlay-open'?: '';
  children: ReactElement; content: ReactNode; contentLabel?: string; open?: boolean; onOpenChange?(open: boolean): void;
  /** Keep outside clicks in the host document, including over embedded webviews. */
  modal?: boolean;
  trigger?: 'click' | 'hover'; placement?: Placement; className?: string; style?: CSSProperties;
  mouseEnterDelay?: number; mouseLeaveDelay?: number;
  /** Use a viewport-relative rectangle for click popovers with a custom anchor. */
  getAnchorRect?(trigger: HTMLElement): DOMRect;
};
export const Popover = forwardRef<HTMLElement, PopoverProps>(function Popover({ children, content, contentLabel, open, onOpenChange, modal = false, trigger = 'click', placement, className, style, mouseEnterDelay = 0.15, mouseLeaveDelay = 0.15,
  onOpenAutoFocus, onCloseAutoFocus, onInteractOutside, hideWhenDetached, sideOffset = 6, avoidCollisions, getAnchorRect, ...triggerProps }, ref) {
  const [internalOpen, setInternalOpen] = useState(false);
  const theme = useUiTheme();
  const actualOpen = open ?? internalOpen;
  const triggerElement = useRef<HTMLElement | null>(null);
  const setTrigger = useCallback((node: HTMLElement | null) => {
    triggerElement.current = node;
    if (typeof ref === 'function') ref(node);
    else if (ref) ref.current = node;
  }, [ref]);
  const anchor = useMemo(() => getAnchorRect ? { current: {
    get contextElement() { return triggerElement.current ?? undefined; },
    getBoundingClientRect() { return triggerElement.current ? getAnchorRect(triggerElement.current) : new DOMRect(); },
  } } : undefined, [getAnchorRect]);
  const changeOpen = (next: boolean) => {
    setInternalOpen(next);
    onOpenChange?.(next);
  };
  // Multiple overlays may share a trigger; any open owner keeps that trigger active.
  const overlayOpen = actualOpen ? '' : triggerProps['data-overlay-open'];
  const panel = { ...floatingPlacement(placement), 'data-ui-theme': theme, className: cn('sd-popover', className), style, sideOffset, collisionPadding: 8, hideWhenDetached, avoidCollisions };
  if (trigger === 'hover') return <HoverCard.Root open={actualOpen} onOpenChange={changeOpen} openDelay={mouseEnterDelay * 1000} closeDelay={mouseLeaveDelay * 1000}>
    <HoverCard.Trigger asChild><Slot.Root {...triggerProps} data-overlay-open={overlayOpen} ref={ref}>{children}</Slot.Root></HoverCard.Trigger>
    <HoverCard.Portal container={overlayContainer()}><HoverCard.Content {...panel} hideWhenDetached>{content}</HoverCard.Content></HoverCard.Portal>
  </HoverCard.Root>;
  return <Primitive.Root open={actualOpen} onOpenChange={changeOpen} modal={modal}>
    {anchor ? <Primitive.Anchor virtualRef={anchor} /> : null}
    <Primitive.Trigger asChild><Slot.Root {...triggerProps} data-overlay-open={overlayOpen} ref={anchor ? setTrigger : ref}>{children}</Slot.Root></Primitive.Trigger>
    <Primitive.Portal container={overlayContainer()}><Primitive.Content {...panel} aria-label={contentLabel}
      onOpenAutoFocus={onOpenAutoFocus} onCloseAutoFocus={onCloseAutoFocus} onInteractOutside={onInteractOutside}>{content}</Primitive.Content></Primitive.Portal>
  </Primitive.Root>;
});

/** Mount while open; the owning input retains focus and controls dismissal. */
export function AnchoredPopover({
  getAnchorRect, children, className,
}: {
  getAnchorRect: () => DOMRect;
  children: ReactNode;
  className?: string;
}) {
  const anchorRef = useMemo(() => ({
    current: { getBoundingClientRect: getAnchorRect },
  }), [getAnchorRect]);
  const theme = useUiTheme();

  return (
    <Primitive.Root open modal={false}>
      <Primitive.Anchor virtualRef={anchorRef} />
      <Primitive.Portal container={overlayContainer()}>
        <Primitive.Content
          data-ui-theme={theme}
          className={cn('sd-popover', className)}
          role="presentation"
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          hideWhenDetached
          // Carets move without resizing their editor, including during scroll.
          updatePositionStrategy="always"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
        >
          {children}
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}

export type TooltipProps = Omit<HTMLAttributes<HTMLElement>, 'children' | 'title'> & { children: ReactElement; title: ReactNode; open?: boolean; disabled?: boolean; mouseEnterDelay?: number; placement?: Placement; className?: string };
export const Tooltip = forwardRef<HTMLElement, TooltipProps>(function Tooltip({ children, title, open, disabled = false, mouseEnterDelay = 0.18, placement = 'top', className, ...triggerProps }, ref) {
  const [hoverOpen, setHoverOpen] = useState(false);
  const theme = useUiTheme();
  // Suppress the popup without remounting a nested menu or restoring a stale hover later.
  useEffect(() => { if (disabled || !title) setHoverOpen(false); }, [disabled, title]);
  if (!title) return <Slot.Root {...triggerProps} ref={ref}>{children}</Slot.Root>;
  return <TooltipPrimitive.Provider delayDuration={mouseEnterDelay * 1000}><TooltipPrimitive.Root open={!disabled && (open ?? hoverOpen)} onOpenChange={(next) => setHoverOpen(!disabled && next)}>
    <TooltipPrimitive.Trigger asChild><Slot.Root {...triggerProps} ref={ref}>{children}</Slot.Root></TooltipPrimitive.Trigger>
    <TooltipPrimitive.Portal container={overlayContainer()}><TooltipPrimitive.Content {...floatingPlacement(placement)} data-ui-theme={theme} sideOffset={6} collisionPadding={8} className={cn('sd-tooltip', className)}>{title}</TooltipPrimitive.Content></TooltipPrimitive.Portal>
  </TooltipPrimitive.Root></TooltipPrimitive.Provider>;
});
