import type { MonthDay, TrendSet } from "swatchwatch-shared";

/** `2026-12-27` as "Dec 27, 2026", the same day in every time zone. */
export function formatTrendDay(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" });
}

/** "Dec 1 to Feb 29" */
export function formatTrendWindow(window: NonNullable<TrendSet["window"]>): string {
  const format = ({ month, day }: MonthDay) =>
    // A leap year, so Feb 29 is a day.
    new Date(Date.UTC(2028, month - 1, day)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return `${format(window.from)} to ${format(window.to)}`;
}
