import { Check, Copy, Pin, Plus, RefreshCw, Search, SquarePen, X, type LucideProps } from 'lucide-react';
import { cn } from '../utils.js';
import { IconSwap } from './icon-swap.js';

type GlyphProps = Pick<LucideProps, 'className' | 'size' | 'strokeWidth'>;

/** Opt in for dismiss actions; the same X glyph also represents removal or cancellation. */
export function CloseIcon(props: GlyphProps) {
  return <X {...props} className={cn('sd-close-icon', props.className)} aria-hidden="true" />;
}

export function NewChatIcon({ className, ...props }: GlyphProps) {
  return <SquarePen {...props} className={cn('sd-new-chat-icon', className)} aria-hidden="true" />;
}

export function SearchActionIcon(props: GlyphProps) {
  return <Search {...props} className={cn('sd-search-action-icon', props.className)} aria-hidden="true" />;
}

export function CommandMenuIcon({ open, ...props }: GlyphProps & { open: boolean }) {
  return <Plus {...props} className={cn('sd-command-menu-icon', props.className)} data-open={open} aria-hidden="true" />;
}

/** The button's aria-busy state drives the arrow as well as its accessible feedback. */
export function RefreshIcon(props: GlyphProps) {
  return <RefreshCw {...props} className={cn('sd-refresh-icon', props.className)} aria-hidden="true" />;
}

export function PinActionIcon({ pinned, ...props }: GlyphProps & { pinned: boolean }) {
  return <Pin {...props} className={cn('sd-pin-action-icon', props.className)} fill={pinned ? 'currentColor' : 'none'} aria-hidden="true" />;
}

export function CopyFeedbackIcon({ copied, ...props }: GlyphProps & { copied: boolean }) {
  const Glyph = copied ? Check : Copy;
  return <IconSwap swapKey={copied ? 'copied' : 'copy'}><Glyph {...props} aria-hidden="true" /></IconSwap>;
}
