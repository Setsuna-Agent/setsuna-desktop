import { forwardRef, type HTMLAttributes } from 'react';
import { useUiTheme } from './portal.js';
import { cn } from './utils.js';

/** Shared static menu surface; positioning, focus and selection belong to the owner. */
export const MenuSurface = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(function MenuSurface({
  className, ...props
}, ref) {
  const theme = useUiTheme();
  return <div {...props} ref={ref} data-ui-theme={theme} className={cn('sd-menu-surface', className)} />;
});
