// Adapted from beUI Date Range Picker (MIT): https://beui.dev/components/motion/date-range-picker
import { CalendarDays, ChevronDown, Clock3, type LucideIcon } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useState, type ReactNode } from 'react';
import { Button } from '../../button.js';
import { SPRING_LAYOUT } from '../../motion.js';
import { Popover } from '../../popover.js';
import { cn } from '../../utils.js';
import { WheelPicker } from '../../wheel-picker.js';
import { DateRangePickerCalendar } from './calendar.js';
import { DAY, dateFormats, ordered, parse, type CalendarSelection, type DateRange } from './date-utils.js';
import type { PickerLocale } from './use-calendar.js';

type PickerProps<T = string> = {
  label: string;
  locale: PickerLocale;
  value: T;
  onValueChange(value: T): void;
};

function PickerPopover({ label, locale, icon: Icon, summary, open, onOpenChange, children, onClear, onConfirm, className, dayCount }: {
  label: string;
  locale: PickerLocale;
  icon: LucideIcon;
  summary: string;
  open: boolean;
  onOpenChange(open: boolean): void;
  children: ReactNode;
  onClear?: () => void;
  onConfirm?: () => void;
  dayCount?: number;
  className: string;
}) {
  const reduce = useReducedMotion();
  return (
    <Popover open={open} onOpenChange={onOpenChange} contentLabel={label} hideWhenDetached
      className={cn('rounded-2xl! p-3.5! overflow-y-auto overscroll-contain',
        'max-h-[calc(var(--radix-popover-content-available-height)*var(--app-page-scale-inverse,1))]', className)}
      content={<>
        {children}
        <div className="mt-2.5 flex items-center justify-end gap-2 border-t border-border pt-2.5">
          {dayCount !== undefined && <span className="me-auto text-xs text-muted-foreground">
            {locale === 'zh-CN' ? `已选 ${dayCount} 天` : `${dayCount} ${dayCount === 1 ? 'day' : 'days'} selected`}
          </span>}
          <button type="button" disabled={!onClear} onClick={onClear}
            className="rounded-full border-0 bg-transparent px-2.5 py-1 text-xs! text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30">
            {locale === 'zh-CN' ? '清空' : 'Clear'}
          </button>
          {onConfirm && <Button size="small" className="rounded-full!" onClick={onConfirm}>
            {locale === 'zh-CN' ? '确定' : 'Confirm'}
          </Button>}
        </div>
      </>}>
      <motion.button type="button" aria-label={`${label}: ${summary}`} layout={!reduce}
        transition={{ layout: SPRING_LAYOUT }} style={{ borderRadius: 9999 }}
        className="inline-flex h-control w-fit min-w-0 max-w-full items-center gap-1.5 rounded-full border border-solid border-border bg-background px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Icon className="shrink-0 text-muted-foreground" size={15} aria-hidden="true" />
        <motion.span layout={reduce ? false : 'position'} transition={{ layout: SPRING_LAYOUT }} className="min-w-0 truncate tabular-nums">
          {summary}
        </motion.span>
        <ChevronDown size={13} className={cn('shrink-0 text-muted-foreground', open && 'rotate-180')} aria-hidden="true" />
      </motion.button>
    </Popover>
  );
}

/** Controlled calendar date (YYYY-MM-DD), or an empty string. */
export function DatePicker({ label, locale, value, onValueChange }: PickerProps) {
  const [open, setOpen] = useState(false);
  const select = (next: string) => {
    onValueChange(next);
    setOpen(false);
  };
  const summary = value ? dateFormats(locale).short.format(parse(value)) : locale === 'zh-CN' ? '选择日期' : 'Select a date';
  return (
    <PickerPopover label={label} locale={locale} icon={CalendarDays} className="w-80" summary={summary} open={open}
      onOpenChange={setOpen} onClear={value ? () => select('') : undefined}>
      <DateRangePickerCalendar value={value ? { from: value, to: value } : null} locale={locale} onSelect={select} />
    </PickerPopover>
  );
}

function rangeSummary(value: DateRange | null, locale: PickerLocale) {
  if (!value) return locale === 'zh-CN' ? '选择日期范围' : 'Select dates';
  const { from, to } = value;
  const { short, shortNoYear } = dateFormats(locale);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  const start = sameYear && locale === 'en-US' ? shortNoYear : short;
  const end = sameYear && locale === 'zh-CN' ? shortNoYear : short;
  return `${start.format(parse(from))} – ${end.format(parse(to))}`;
}

/** The first click stays local so dismissal cannot submit a half-selected range. */
export function DateRangePicker({ label, locale, value, onValueChange }: PickerProps<DateRange | null>) {
  const [draft, setDraft] = useState<CalendarSelection | null>();
  const commit = (range: DateRange | null) => {
    onValueChange(range);
    setDraft(undefined);
  };
  const select = (day: string) => {
    if (draft && !draft.to) commit(ordered(draft.from, day));
    else setDraft({ from: day });
  };
  return (
    <PickerPopover label={label} locale={locale} icon={CalendarDays} className="w-80" summary={rangeSummary(value, locale)}
      open={draft !== undefined} onOpenChange={open => setDraft(open ? value : undefined)}
      dayCount={draft?.to ? (parse(draft.to) - parse(draft.from)) / DAY + 1 : undefined}
      onClear={draft ? () => commit(null) : undefined}>
      <DateRangePickerCalendar value={draft ?? null} locale={locale} onSelect={select} />
    </PickerPopover>
  );
}

const minutes = Array.from({ length: 60 }, (_, index) => String(index).padStart(2, '0'));
const hours = minutes.slice(0, 24);

/** Commit both wheels together as local HH:mm, including midnight when the field starts empty. */
export function TimePicker({ label, locale, value, onValueChange }: PickerProps) {
  const [draft, setDraft] = useState<string>();
  const time = draft ?? (value || '00:00');
  const [hour, minute] = time.split(':');
  const zh = locale === 'zh-CN';
  const select = (next: string) => {
    onValueChange(next);
    setDraft(undefined);
  };
  return (
    <PickerPopover label={label} locale={locale} icon={Clock3} className="w-52" summary={value || (zh ? '选择时间' : 'Select a time')}
      open={draft !== undefined} onOpenChange={open => setDraft(open ? time : undefined)}
      onClear={value ? () => select('') : undefined} onConfirm={() => select(time)}>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5 rounded-control bg-inset p-2">
        <WheelPicker aria-label={zh ? '小时' : 'Hours'} options={hours} value={hour} onValueChange={next => setDraft(`${next}:${minute}`)} />
        <span className="text-muted-foreground" aria-hidden="true">:</span>
        <WheelPicker aria-label={zh ? '分钟' : 'Minutes'} options={minutes} value={minute} onValueChange={next => setDraft(`${hour}:${next}`)} />
      </div>
    </PickerPopover>
  );
}
