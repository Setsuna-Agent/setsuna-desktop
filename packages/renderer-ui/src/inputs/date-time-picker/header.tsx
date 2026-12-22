// Adapted from beUI Date Range Picker (MIT): https://beui.dev/components/motion/date-range-picker
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import type { CalendarState } from "./use-calendar.js";
import { Tooltip } from "../../popover.js";
import { cn } from "../../utils.js";
import { parse } from "./date-utils.js";

const iconClass =
  "inline-flex size-8 border-0 bg-transparent p-0 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-30";

export function DateRangePickerHeader({
  monthTrigger,
  yearTrigger,
  view,
  choicesId,
  openChoices,
  monthNameFormat,
  month,
  yearPage,
  yearPageEnd,
  year,
  previousDisabled,
  nextDisabled,
  page,
  labels,
}: CalendarState) {
  const previousLabel = view === "years" ? labels.previousYears : view === "months" ? labels.previousYear : labels.previousMonth;
  const nextLabel = view === "years" ? labels.nextYears : view === "months" ? labels.nextYear : labels.nextMonth;
  return (
    <div className="mb-2 flex items-center justify-between gap-1">
      <div className="flex min-w-0 items-center gap-0.5">
        <button
          ref={monthTrigger}
          type="button"
          aria-label={labels.chooseMonth}
          aria-expanded={view === "months"}
          aria-controls={view === "months" ? choicesId : undefined}
          onClick={() => openChoices("months")}
          className={cn(
            "inline-flex items-center border-0 bg-transparent gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40",
            view === "years" && "hidden",
          )}
        >
          {monthNameFormat.format(parse(month))}
          <ChevronDown
            size={12}
            aria-hidden="true"
            className={cn(
              "text-muted-foreground",
              view === "months" && "rotate-180",
            )}
          />
        </button>
        <button
          ref={yearTrigger}
          type="button"
          aria-label={labels.chooseYear}
          aria-expanded={view === "years"}
          aria-controls={view === "years" ? choicesId : undefined}
          onClick={() => openChoices("years")}
          className="inline-flex items-center border-0 bg-transparent gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium tabular-nums text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
        >
          {view === "years" ? `${yearPage}–${yearPageEnd}` : year}
          <ChevronDown
            size={12}
            aria-hidden="true"
            className={cn(view === "years" && "rotate-180")}
          />
        </button>
      </div>
      <div className="flex shrink-0 gap-0.5">
        <Tooltip title={previousLabel}>
          <button
            type="button"
            aria-label={previousLabel}
            disabled={previousDisabled}
            className={iconClass}
            onClick={() => page(-1)}
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
        </Tooltip>
        <Tooltip title={nextLabel}>
          <button
            type="button"
            aria-label={nextLabel}
            disabled={nextDisabled}
            hidden={view === "years" && nextDisabled}
            className={cn(
              iconClass,
              view === "years" && nextDisabled && "hidden",
            )}
            onClick={() => page(1)}
          >
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}
