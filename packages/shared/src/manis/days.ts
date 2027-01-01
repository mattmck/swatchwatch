/**
 * Calendar days as the mani log and "mark tried" use them (#1088): `YYYY-MM-DD` strings in the user's own time
 * zone, and how they are written on screen. `locale` is left out for the device's own.
 */

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

/** `YYYY-MM-DD` of `date` in the viewer's time zone: what "today" means to them, a date input and the API. */
export function localIsoDate(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Calendar arithmetic (UTC-based, so DST never skips a day); `isoDate` itself when it is not a date. */
export function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  if (!YMD_RE.test(isoDate) || Number.isNaN(date.getTime())) return isoDate;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** True for a real calendar date `YYYY-MM-DD` that is not after `today` (also `YYYY-MM-DD`). */
export function isPastDay(value: string, today: string = localIsoDate()): boolean {
  if (!YMD_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return false;
  return value <= today;
}

/** A calendar day (`YYYY-MM-DD`) or a moment (ISO), as "Dec 27, 2026". */
export function dayText(iso: string, locale?: string): string {
  const isDay = iso.length === 10;
  return new Date(isDay ? `${iso}T00:00:00Z` : iso).toLocaleDateString(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    ...(isDay ? { timeZone: "UTC" } : {}),
  });
}

/** "Today", "Yesterday", or e.g. "Mon, Oct 12" (with the year when it differs from today's). */
export function formatWornOn(isoDate: string, today: string = localIsoDate(), locale?: string): string {
  if (isoDate === today) return "Today";
  if (isoDate === addDays(today, -1)) return "Yesterday";
  const date = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleDateString(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: isoDate.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric",
    timeZone: "UTC",
  });
}
