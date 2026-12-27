import { EARLIEST_CALENDAR_MONTH, addDays, calendarMonthRange, monthOf } from "./mani-log";

/** What `/manis` shows, as it is kept in the address: `?shade=` / `?month=` / `?day=`. */
export interface ManisView {
  /** Only manis with this polish. */
  shade: string | null;
  /** Calendar month, `YYYY-MM`. */
  month: string;
  /** Selected day, `YYYY-MM-DD`; always one the calendar shows for `month`. */
  day: string | null;
}

function validDay(value: string | null, todayIso: string): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value > todayIso) return null;
  // A day that does not exist, such as 2026-02-30, is no date or turns into another one.
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && addDays(value, 0) === value && monthOf(value) >= EARLIEST_CALENDAR_MONTH ? value : null;
}

function validMonth(value: string | null, todayIso: string): string | null {
  if (!value || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return null;
  return value >= EARLIEST_CALENDAR_MONTH && value <= monthOf(todayIso) ? value : null;
}

/** The view an address asks for; anything it says that is not possible falls back to this month, no day. */
export function parseManisView(params: Pick<URLSearchParams, "get">, todayIso: string): ManisView {
  const day = validDay(params.get("day"), todayIso);
  const month = validMonth(params.get("month"), todayIso) ?? monthOf(day ?? todayIso);
  const { from, to } = calendarMonthRange(month);
  return { shade: params.get("shade") || null, month, day: day && day >= from && day <= to ? day : null };
}

/** The address of a view; this month is left out, so the plain page stays `/manis`. */
export function manisHref({ shade, month, day }: ManisView, todayIso: string): string {
  const params = new URLSearchParams();
  if (shade) params.set("shade", shade);
  if (month !== monthOf(todayIso)) params.set("month", month);
  if (day) params.set("day", day);
  const query = params.toString();
  return query ? `/manis?${query}` : "/manis";
}
