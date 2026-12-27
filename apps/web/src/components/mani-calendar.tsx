"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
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
 * and after (#990). Each day shows up to three swatch dots for the polishes worn; days with a mani
 * are highlighted. Future days are inert.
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
        <h2 className="flex-1 text-center font-semibold" aria-live="polite">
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
                    "flex h-12 flex-col items-center justify-between rounded-lg border px-1 py-1.5 text-xs transition-colors",
                    "outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-40",
                    worn
                      ? "border-brand-purple/25 bg-brand-pink-light/40 dark:bg-brand-purple/25"
                      : "border-border/60 hover:bg-muted/50",
                    !day.inMonth && "border-dashed",
                    day.isToday && "border-2 border-brand-purple",
                    selected && "border-brand-purple bg-brand-pink-light/80 dark:bg-brand-purple/45"
                  )}
                >
                  <span className={cn("leading-none", worn || day.isToday ? "font-semibold" : "text-muted-foreground")}>
                    {Number(day.date.slice(8, 10))}
                  </span>
                  <span className="flex h-3 items-center gap-0.5" aria-hidden="true">
                    {day.hexes.slice(0, 3).map((hex) => (
                      <span
                        key={hex}
                        className="inline-block size-2.5 rounded-full border border-black/10"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                    {worn && day.hexes.length === 0 && (
                      <span className="inline-block size-2.5 rounded-full bg-brand-purple/50" />
                    )}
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
