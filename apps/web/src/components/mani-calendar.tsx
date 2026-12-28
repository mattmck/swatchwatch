"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { PolishTip } from "@/components/polish-tip";
import { Button } from "@/components/ui/button";
import {
  EARLIEST_CALENDAR_MONTH,
  addMonths,
  formatDateInWords,
  formatMonth,
  type CalendarDay,
} from "@/lib/mani-log";
import { cn } from "@/lib/utils";

const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
/**
 * Seven 44 px touch targets fit a phone 360 px wide only with next to nothing between them; from
 * `sm` there is room for a gap.
 */
const WEEK_CLASS = "grid grid-cols-7 gap-px sm:gap-1.5";

interface ManiCalendarProps {
  /** `YYYY-MM` shown. */
  month: string;
  /** The month of today: there is nothing to page forward to after it. */
  currentMonth: string;
  onMonthChange: (month: string) => void;
  weeks: CalendarDay[][];
  /** False until this month's manis are in; the days then say nothing about them. */
  loaded: boolean;
  selectedDate: string | null;
  onSelectDay: (day: CalendarDay) => void;
}

/** "Thursday, December 24, 2026: 2 manis"; just the date while the manis are not known. */
function dayLabel(day: CalendarDay, loaded: boolean): string {
  const date = formatDateInWords(day.date);
  if (day.isFuture || !loaded) return date;
  const count = day.manicures.length;
  return `${date}: ${count === 0 ? "no mani" : `${count} ${count === 1 ? "mani" : "manis"}`}`;
}

/**
 * One month of the mani log as a Monday-first grid (issue #269), with buttons for the month before
 * and after (#990). A day with a mani shows the tips of up to three polishes worn, which is all that marks
 * it; the chosen day is filled and today has a frame. Future days are inert.
 */
export function ManiCalendar({
  month,
  currentMonth,
  onMonthChange,
  weeks,
  loaded,
  selectedDate,
  onSelectDay,
}: ManiCalendarProps) {
  const name = formatMonth(month);
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1">
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={`Previous month, ${formatMonth(addMonths(month, -1))}`}
          disabled={month <= EARLIEST_CALENDAR_MONTH}
          onClick={() => onMonthChange(addMonths(month, -1))}
        >
          <ChevronLeft />
        </Button>
        <h2 className="heading-card flex-1 text-center" aria-live="polite">
          {name}
        </h2>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={`Next month, ${formatMonth(addMonths(month, 1))}`}
          disabled={month >= currentMonth}
          onClick={() => onMonthChange(addMonths(month, 1))}
        >
          <ChevronRight />
        </Button>
      </div>
      <div className="space-y-px sm:space-y-1.5" role="group" aria-label={`Mani calendar, ${name}`} aria-busy={!loaded}>
        <div className={WEEK_CLASS} aria-hidden="true">
          {WEEKDAY_LABELS.map((label) => (
            <div key={label} className="text-center text-xs font-medium text-muted-foreground">
              {label}
            </div>
          ))}
        </div>
        {weeks.map((week) => (
          <div key={week[0].date} className={WEEK_CLASS}>
            {week.map((day) => {
              const worn = day.manicures.length > 0;
              const selected = selectedDate === day.date;
              return (
                <button
                  key={day.date}
                  type="button"
                  aria-label={dayLabel(day, loaded)}
                  aria-pressed={selected}
                  aria-current={day.isToday ? "date" : undefined}
                  disabled={day.isFuture}
                  onClick={() => onSelectDay(day)}
                  className={cn(
                    "flex h-12 flex-col items-center justify-between rounded-lg border-2 border-transparent px-0.5 py-1 text-sm transition-colors sm:h-14",
                    "outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-40",
                    day.isToday && "border-foreground/70",
                    selected ? "border-primary bg-accent text-accent-foreground" : "hover:bg-muted"
                  )}
                >
                  <span
                    className={cn(
                      "leading-none",
                      (worn || day.isToday) && "font-semibold",
                      !day.inMonth && !selected && "text-muted-foreground"
                    )}
                  >
                    {Number(day.date.slice(8, 10))}
                  </span>
                  <span className="flex h-4 items-end gap-0.5 sm:h-5" aria-hidden="true">
                    {day.hexes.slice(0, 3).map((hex) => (
                      <PolishTip key={hex} hex={hex} size="xs" className="w-[11px] max-[359px]:w-[9px] sm:w-[13px]" />
                    ))}
                    {/* Worn, but nobody knows its color. */}
                    {worn && day.hexes.length === 0 && <PolishTip size="xs" className="w-[11px] max-[359px]:w-[9px] sm:w-[13px]" />}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
