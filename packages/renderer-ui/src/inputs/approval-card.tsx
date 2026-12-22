// Adapted from beUI Approval Card, Questions (MIT): https://beui.dev/components/agents/approval-card
import { ArrowLeft, ArrowRight, CircleHelp, LoaderCircle } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Button, IconButton } from '../button.js';
import { IconSwap } from '../icons/icon-swap.js';
import { SPRING_SWAP } from '../motion.js';
import { Tooltip } from '../popover.js';
import { cn } from '../utils.js';

type ApprovalCardProps = {
  title: ReactNode;
  description?: ReactNode;
  countdown?: ReactNode;
  children: ReactNode;
  step: number;
  total: number;
  status: 'pending' | 'submitting' | 'skipping' | 'expired';
  canContinue: boolean;
  labels: { previousQuestion: string; nextQuestion: string; submit: string; skip: string };
  onStepChange(step: number): void;
  onSubmit(): void;
  onSkip(): void;
  className?: string;
};

function ProgressDots({ current, total }: { current: number; total: number }) {
  const reduce = useReducedMotion();
  return (
    <span aria-hidden="true" className="flex flex-wrap gap-1.5">
      {Array.from({ length: total }, (_, index) => (
        <motion.span
          key={index}
          initial={false}
          animate={{ scale: reduce || index === current ? 1 : 0.75, opacity: index <= current ? 1 : 0.35 }}
          transition={reduce ? { duration: 0 } : SPRING_SWAP}
          className="size-1.5 rounded-full bg-foreground"
        />
      ))}
    </span>
  );
}

/** 控制权留在调用方，切换挂载位置时仍能保留当前题、原生字段值和提交状态。 */
export function ApprovalCard({
  title, description, countdown, children, step, total, status, canContinue, labels,
  onStepChange, onSubmit, onSkip, className,
}: ApprovalCardProps) {
  const reduce = useReducedMotion();
  const previousStep = useRef(step);
  const heading = useRef<HTMLHeadingElement>(null);
  const busy = status === 'submitting' || status === 'skipping';
  const disabled = status !== 'pending';
  const last = step === total - 1;

  useLayoutEffect(() => {
    if (previousStep.current === step) return;
    previousStep.current = step;
    heading.current?.focus({ preventScroll: true });
  }, [step]);

  return (
    <div className={cn('sd-approval-card w-full min-w-0 rounded-2xl border border-border bg-card text-sm text-foreground', className)}>
      <form
        data-state={status}
        aria-busy={busy}
        className="flex min-w-0 items-start gap-3 p-4 [overflow-wrap:anywhere]"
        onSubmit={(event) => {
          event.preventDefault();
          if (disabled || !canContinue) return;
          if (last) onSubmit();
          else onStepChange(step + 1);
        }}
      >
        <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center text-muted-foreground">
          <IconSwap swapKey={busy ? 'busy' : 'ask'}>
            {busy ? <LoaderCircle size={16} className={reduce ? undefined : 'animate-spin'} /> : <CircleHelp size={16} />}
          </IconSwap>
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-3">
            <h3 ref={heading} tabIndex={-1} className="m-0 min-w-0 flex-1 leading-5 outline-none">
              {title}
            </h3>
            {total > 1 && (
              <span className="shrink-0 text-xs leading-5 tabular-nums text-muted-foreground">{step + 1}/{total}</span>
            )}
            {countdown}
          </div>
          {description && <div className="mt-1 whitespace-pre-wrap leading-5 text-muted-foreground">{description}</div>}
          {/* 只在翻题时重置原生控件的校验状态。 */}
          <div key={step} className="mt-3">{children}</div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {total > 1 && (
              <div className="flex min-w-0 items-center gap-3">
                <Tooltip title={labels.previousQuestion}>
                  <IconButton label={labels.previousQuestion} title="" disabled={disabled || step === 0} onClick={() => onStepChange(step - 1)}>
                    <ArrowLeft size={16} aria-hidden="true" />
                  </IconButton>
                </Tooltip>
                <ProgressDots current={step} total={total} />
              </div>
            )}
            <div className="ml-auto flex items-center gap-2">
              <Button variant="secondary" type="button" size="small" disabled={disabled} onClick={onSkip}>
                {labels.skip}
              </Button>
              <Tooltip title={last ? null : labels.nextQuestion}>
                <Button variant="primary" type="submit" size="small" className={last ? undefined : 'sd-icon-button'}
                  aria-label={last ? labels.submit : labels.nextQuestion} disabled={disabled || !canContinue} loading={status === 'submitting'}>
                  {last && labels.submit}
                  {status !== 'submitting' && <ArrowRight size={last ? 14 : 16} aria-hidden="true" />}
                </Button>
              </Tooltip>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
}
