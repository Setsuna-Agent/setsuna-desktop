// Adapted from beUI Date Range Picker (MIT): https://beui.dev/components/motion/date-range-picker
import { useReducedMotion } from 'motion/react';
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { DAY, dateFormats, iso, monthOf, ordered, parse, shiftMonth, type CalendarSelection } from './date-utils.js';
import { useHoverCapable } from './use-hover-capable.js';

const messages = {
  'zh-CN': {
    chooseMonth: '选择月份', chooseYear: '选择年份', previousMonth: '上个月', nextMonth: '下个月',
    previousYear: '上一年', nextYear: '下一年', previousYears: '前十二年', nextYears: '后十二年',
  },
  'en-US': {
    chooseMonth: 'Choose month', chooseYear: 'Choose year', previousMonth: 'Previous month', nextMonth: 'Next month',
    previousYear: 'Previous year', nextYear: 'Next year', previousYears: 'Previous years', nextYears: 'Next years',
  },
};

export type PickerLocale = keyof typeof messages;
export type CalendarState = ReturnType<typeof useCalendar>;

// The popover mounts a fresh calendar on each open. The cursor is independent
// of the selected value until the user activates a day.
export function useCalendar(value: CalendarSelection | null, locale: PickerLocale) {
  const [today] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  });
  const [active, setCursor] = useState(value?.from ?? today);
  const [preview, setPreview] = useState<string | null>(null);
  const canHover = useHoverCapable();
  const shownRange = value && !value.to && preview ? ordered(value.from, preview) : value;
  const [direction, setDirection] = useState(1);
  const [view, setView] = useState<'days' | 'months' | 'years'>('days');
  const [yearPage, setYearPage] = useState(1);
  const [focusChoices, setFocusChoices] = useState(false);
  const monthTrigger = useRef<HTMLButtonElement>(null);
  const yearTrigger = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<'days' | 'months' | 'years' | undefined>('days');
  const heading = useId();
  const choicesId = useId();
  const reduce = useReducedMotion() ?? false;
  const month = monthOf(active);
  const year = Number(month.slice(0, 4));
  const formats = dateFormats(locale);
  const lastYearPage = 9999 - 11;

  useLayoutEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = undefined;
    const button = target === 'days' ? grid.current?.querySelector<HTMLButtonElement>(':not([inert]) > table button[tabindex="0"]')
      : target === 'months' ? monthTrigger.current : yearTrigger.current;
    button?.focus({ preventScroll: true });
  });

  const navigate = (next: string, focus = false) => {
    // Years outside 0001–9999 cannot be submitted, even via Page Up/Down.
    if (next < '0001-01-01' || next > '9999-12-31' || next === active) return;
    setDirection(next > active ? 1 : -1);
    setCursor(next);
    setPreview(focus && value && !value.to ? next : null);
    if (focus) pendingFocus.current = 'days';
  };
  const onKey = (event: KeyboardEvent<HTMLButtonElement>, date: string) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      navigate(shiftMonth(date, (event.key === 'PageUp' ? -1 : 1) * (event.shiftKey ? 12 : 1)), true);
      return;
    }
    const time = parse(date);
    const weekday = new Date(time).getUTCDay();
    const offsets: Record<string, number> = {
      ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -weekday, End: 6 - weekday,
    };
    if (!Object.hasOwn(offsets, event.key)) return;
    event.preventDefault();
    navigate(iso(time + offsets[event.key] * DAY), true);
  };

  const monthStart = parse(month);
  const leading = new Date(monthStart).getUTCDay();
  const lastDay = new Date(monthStart);
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  // Six rows keep the surface stable while changing months or browsing years.
  const cells = Array.from({ length: 42 }, (_, index) => {
    const offset = index - leading;
    return offset < 0 || offset >= lastDay.getUTCDate() ? null : iso(monthStart + offset * DAY);
  });
  const weeks = Array.from({ length: 6 }, (_, index) => cells.slice(index * 7, index * 7 + 7));

  const closeChoices = () => {
    pendingFocus.current = view;
    setView('days');
  };
  const openChoices = (next: 'months' | 'years') => {
    if (view === next) return closeChoices();
    setPreview(null);
    setFocusChoices(true);
    if (next === 'years') setYearPage(Math.min(lastYearPage, 1 + Math.floor((year - 1) / 12) * 12));
    setView(next);
  };
  const goToMonth = (next: string) => {
    navigate(next);
    closeChoices();
  };
  const previousDisabled = view === 'years' ? yearPage === 1 : view === 'months' ? year === 1 : month === '0001-01-01';
  const nextDisabled = view === 'years' ? yearPage === lastYearPage : view === 'months' ? year === 9999 : month === '9999-12-01';
  const page = (step: -1 | 1) => {
    setFocusChoices(false);
    if (view === 'years') {
      const next = Math.min(lastYearPage, Math.max(1, yearPage + step * 12));
      if (next === 1 || next === lastYearPage) pendingFocus.current = 'years';
      setDirection(step);
      setYearPage(next);
    } else {
      navigate(shiftMonth(active, view === 'months' ? step * 12 : step));
    }
  };
  const choices = view === 'days' ? [] : Array.from({ length: 12 }, (_, index) => {
    if (view === 'years') {
      const id = String(yearPage + index);
      return { id, label: id, short: id };
    }
    const id = `${month.slice(0, 4)}-${String(index + 1).padStart(2, '0')}-01`;
    return { id, label: formats.monthName.format(parse(id)), short: formats.shortMonthName.format(parse(id)) };
  });

  return {
    labels: messages[locale], formats, monthNameFormat: formats.monthName, heading, choicesId, monthTrigger, yearTrigger,
    today, month, year, view, yearPage, yearPageEnd: yearPage + 11, previousDisabled, nextDisabled, page, openChoices,
    direction, reduce, choices, focusChoices, closeChoices, goToMonth, grid, active, weeks, value, setCursor, onKey,
    shownRange, setPreview, canHover,
  };
}
