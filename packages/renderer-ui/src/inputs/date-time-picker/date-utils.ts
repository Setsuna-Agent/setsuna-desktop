// Adapted from beUI Date Range Picker (MIT): https://beui.dev/components/motion/date-range-picker
// A first click is local to the open calendar. Only a complete range leaves the picker.
export type CalendarSelection = { from: string; to?: string };
export type DateRange = Required<CalendarSelection>;

export function ordered(a: string, b: string): DateRange {
  return a <= b ? { from: a, to: b } : { from: b, to: a };
}

export const DAY = 86_400_000;
export function parse(date: string) {
  const time = Date.parse(`${date}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(time) ||
    new Date(time).toISOString().slice(0, 10) !== date
  )
    throw new Error(`Invalid calendar date: ${date}. Use YYYY-MM-DD.`);
  return time;
}
export function iso(time: number) {
  return new Date(time).toISOString().slice(0, 10);
}
export function monthOf(date: string) {
  return `${date.slice(0, 7)}-01`;
}
export function shiftMonth(date: string, offset: number) {
  const day = new Date(parse(date));
  const month = new Date(parse(monthOf(date)));
  month.setUTCMonth(month.getUTCMonth() + offset);
  const end = new Date(month);
  end.setUTCMonth(end.getUTCMonth() + 1);
  end.setUTCDate(0);
  month.setUTCDate(Math.min(day.getUTCDate(), end.getUTCDate()));
  return iso(month.getTime());
}

export type DateFormats = ReturnType<typeof buildFormats>;

const cache = new Map<string, DateFormats>();

function buildFormats(locale: string) {
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
  const weekdayLong = format({ weekday: "long" });
  const weekdayShort = format({ weekday: "short" });
  return {
    /** "March 2026": the grid heading. */
    month: format({ month: "long", year: "numeric" }),
    /** "March". */
    monthName: format({ month: "long" }),
    /** "Mar". */
    shortMonthName: format({ month: "short" }),
    /** "Tuesday, March 3, 2026": announced dates. */
    date: format({ weekday: "long", month: "long", day: "numeric", year: "numeric" }),
    /** "Mar 3, 2026". */
    short: format({ month: "short", day: "numeric", year: "numeric" }),
    shortNoYear: format({ month: "short", day: "numeric" }),
    /** Column headings, Sunday first (2026-01-04 was a Sunday). */
    weekdays: Array.from({ length: 7 }, (_, index) => {
      const day = Date.UTC(2026, 0, 4 + index);
      return { long: weekdayLong.format(day), short: weekdayShort.format(day) };
    }),
  };
}

export function dateFormats(locale: string): DateFormats {
  let formats = cache.get(locale);
  if (!formats) {
    formats = buildFormats(locale);
    cache.set(locale, formats);
  }
  return formats;
}
