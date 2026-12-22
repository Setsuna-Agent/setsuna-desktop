// Adapted from beUI Date Range Picker (MIT): https://beui.dev/components/motion/date-range-picker
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import type { ReactNode } from "react";
import { EASE_OUT, SPRING_PRESS } from "../../motion.js";
import { cn } from "../../utils.js";
import { CalendarChoices } from "./calendar-choices.js";
import { parse, type CalendarSelection } from "./date-utils.js";
import { DateRangePickerHeader } from "./header.js";
import { useCalendar, type CalendarState, type PickerLocale } from "./use-calendar.js";

// The departing month's grid must leave the tab order as soon as exit begins.
function CalendarPresence({ children }: { children: ReactNode }) {
  const present = useIsPresent();
  return <div {...{ inert: present ? undefined : "" }} aria-hidden={!present || undefined}>{children}</div>;
}

const monthVariants = {
  enter: ({ direction, reduce }: { direction: number; reduce: boolean }) => ({
    opacity: 0,
    x: reduce ? 0 : direction * 12,
  }),
  exit: ({ direction, reduce }: { direction: number; reduce: boolean }) => ({
    opacity: 0,
    x: reduce ? 0 : direction * -8,
    transition: { duration: 0.12, ease: EASE_OUT },
  }),
};

export function DateRangePickerCalendar({ value, locale, onSelect }: {
  value: CalendarSelection | null;
  locale: PickerLocale;
  onSelect(date: string): void;
}) {
  const calendar = useCalendar(value, locale);
  return (
    <>
      <h3 id={calendar.heading} aria-live="polite" className="sr-only">
        {calendar.formats.month.format(parse(calendar.month))}
      </h3>
      <DateRangePickerHeader {...calendar} />
      <DateRangePickerGrid {...calendar} select={onSelect} />
    </>
  );
}

function DateRangePickerGrid({
  view, month, yearPage, year, direction, reduce, choicesId, choices, focusChoices, closeChoices,
  goToMonth, grid, heading, active, weeks, value, formats, today, select, setCursor, onKey, labels,
  canHover, shownRange, setPreview,
}: CalendarState & { select(date: string): void }) {
  return (
    <div ref={grid} className="relative overflow-hidden" onPointerLeave={() => setPreview(null)}>
      <AnimatePresence
        initial={false}
        mode="popLayout"
        custom={{ direction, reduce }}
      >
        <motion.div
          key={
            view === "days"
              ? month
              : `${view}-${view === "years" ? yearPage : year}`
          }
          custom={{ direction, reduce }}
          variants={monthVariants}
          initial="enter"
          animate={{ opacity: 1, x: 0 }}
          exit="exit"
          transition={{ duration: reduce ? 0.1 : 0.18, ease: EASE_OUT }}
        >
          <CalendarPresence>
            {view !== "days" ? (
              <CalendarChoices
                id={choicesId}
                label={view === "months" ? labels.chooseMonth : labels.chooseYear}
                choices={choices}
                selected={view === "months" ? month : String(year)}
                focusOnMount={focusChoices}
                reduce={reduce}
                onClose={closeChoices}
                onSelect={(id) =>
                  goToMonth(
                    view === "months"
                      ? id
                      : `${id.padStart(4, "0")}-${month.slice(5, 7)}-01`,
                  )
                }
              />
            ) : (
              <table
                role="grid"
                aria-labelledby={heading}
                className="w-full table-fixed select-none border-separate border-spacing-x-0 border-spacing-y-1"
              >
                <thead>
                  <tr>
                    {formats.weekdays.map((day) => (
                      <th
                        key={day.long}
                        scope="col"
                        abbr={day.long}
                        className="h-6 p-0 pb-1.5 text-center text-[11px] font-medium text-muted-foreground"
                      >
                        {day.short}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {weeks.map((week, index) => (
                    <tr key={index}>
                      {week.map((date, dayIndex) => {
                        const inRange = Boolean(
                          date &&
                            shownRange &&
                            date >= shownRange.from &&
                            date <= (shownRange.to ?? shownRange.from),
                        );
                        const endpoint = Boolean(
                          date &&
                            value &&
                            (date === value.from || date === value.to),
                        );
                        return (
                          <td
                            role="gridcell"
                            key={date ?? `empty-${dayIndex}`}
                            aria-selected={
                              date
                                ? Boolean(
                                    value &&
                                      date >= value.from &&
                                      date <= (value.to ?? value.from),
                                  )
                                : undefined
                            }
                            onPointerEnter={(event) => {
                              if (
                                canHover &&
                                event.pointerType !== "touch" &&
                                date &&
                                value &&
                                !value.to
                              )
                                setPreview(date);
                            }}
                            className={cn(
                              "relative h-8 p-0 text-center",
                              inRange &&
                                (dayIndex === 0 || date === shownRange?.from) &&
                                "rounded-l-full",
                              inRange &&
                                (dayIndex === 6 ||
                                  date === shownRange?.to ||
                                  !shownRange?.to) &&
                                "rounded-r-full",
                            )}
                          >
                            {inRange && (
                              <span
                                aria-hidden="true"
                                // Range scrubbing follows immediately: independent cell
                                // fades leave stale highlights behind a moving pointer.
                                className="pointer-events-none absolute inset-y-0 rounded-[inherit] bg-primary/10"
                                style={{
                                  left:
                                    endpoint &&
                                    (date === shownRange?.from ||
                                      !week[dayIndex - 1])
                                      ? "50%"
                                      : 0,
                                  right:
                                    endpoint &&
                                    (date ===
                                      (shownRange?.to ?? shownRange?.from) ||
                                      !week[dayIndex + 1])
                                      ? "50%"
                                      : 0,
                                }}
                              />
                            )}
                            {date && (
                              <motion.button
                                type="button"
                                aria-label={formats.date.format(parse(date))}
                                aria-current={
                                  date === today ? "date" : undefined
                                }
                                tabIndex={date === active ? 0 : -1}
                                whileTap={reduce ? undefined : { scale: 0.9 }}
                                transition={SPRING_PRESS}
                                onClick={() => select(date)}
                                onFocus={() => {
                                  setCursor(date);
                                  if (value && !value.to) setPreview(date);
                                }}
                                onKeyDown={(event) => onKey(event, date)}
                                className={cn(
                                  "relative mx-auto flex h-8 w-full max-w-8 items-center justify-center rounded-full border-0 p-0 text-xs! tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-muted-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                                  endpoint
                                    ? "bg-primary font-medium text-primary-foreground"
                                    : "bg-transparent text-foreground",
                                  canHover && !inRange && "hover:bg-muted",
                                  date === today &&
                                    !endpoint &&
                                    "font-medium after:absolute after:bottom-1 after:size-0.75 after:rounded-full after:bg-current",
                                )}
                              >
                                {new Date(parse(date)).getUTCDate()}
                              </motion.button>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CalendarPresence>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
