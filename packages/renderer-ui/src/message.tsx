// Adapted from beUI Message Bubble (MIT): https://beui.dev/components/agents/message-bubble
import type { ReactNode } from 'react';
import { cn } from './utils.js';

export function MessageBubble({ header, content, footer, align = 'start', variant = 'ghost', className }: {
  header?: ReactNode; content: ReactNode; footer?: ReactNode; align?: 'start' | 'end'; variant?: 'soft' | 'ghost'; className?: string;
}) {
  const bubble = <div className={cn('sd-message__content', `sd-message__content--${variant}`)}>{content}</div>;
  return <div className={cn('sd-message', `sd-message--${align}`, className)}>
    <div className="sd-message__body">
      {header ? <div className="sd-message__content-group">{header}{bubble}</div> : bubble}
      {footer ? <div className="sd-message__footer">{footer}</div> : null}
    </div>
  </div>;
}
