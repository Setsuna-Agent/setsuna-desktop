// beUI Alert (MIT): https://beui.dev/components/motion/alert
// Inline feedback is part of the document, so it has no dismiss action or exit state.
import { AlertCircle, CheckCircle2, Info, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../utils.js';

const variants = {
  default: { icon: Info, color: 'bg-background text-foreground' },
  info: { icon: Info, color: 'bg-primary/5 text-primary' },
  success: { icon: CheckCircle2, color: 'bg-green-tint text-green' },
  warning: { icon: TriangleAlert, color: 'bg-orange-tint text-orange' },
  destructive: { icon: AlertCircle, color: 'bg-destructive/5 text-destructive' },
};

export function Alert({ variant = 'default', title, children }: {
  variant?: keyof typeof variants;
  title?: ReactNode;
  children?: ReactNode;
}) {
  const { icon: Icon, color } = variants[variant];
  return (
    <div role={variant === 'warning' || variant === 'destructive' ? 'alert' : 'status'}
      data-slot="alert" data-variant={variant}
      className={cn('relative w-full rounded-control p-3 text-sm transition-colors duration-200', color)}>
      <div className="flex min-w-0 items-start gap-2">
        <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <div data-slot="alert-content" className="min-w-0 flex-1 space-y-1">
          {title && <div data-slot="alert-title" className="font-medium leading-5 text-pretty">{title}</div>}
          {children != null && <div data-slot="alert-description"
            className="text-pretty leading-relaxed text-muted-foreground">{children}</div>}
        </div>
      </div>
    </div>
  );
}
