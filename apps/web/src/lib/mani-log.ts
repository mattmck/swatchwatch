import type {
  Manicure,
  ManicureCreateRequest,
  ManicurePolish,
  ManicurePolishRole,
  ManicureWearStat,
  Polish,
} from "swatchwatch-shared";
import {
  MANICURE_POLISH_ROLES,
  MAX_MANICURE_NOTES_LENGTH,
  MAX_MANICURE_POLISHES,
  canLogAsWorn,
  resolveDisplayHex,
  manicureRoleForCategory,
  resolvePolishFinishes,
} from "swatchwatch-shared";
import { loadErrorMessage } from "./offline";

/** Display labels for manicure polish roles (issue #269). */
export const MANICURE_ROLE_LABELS: Record<ManicurePolishRole, string> = {
  base: "Base",
  color: "Color",
  accent: "Accent",
  topper: "Topper",
  other: "Other",
};

export const MANICURE_ROLE_OPTIONS: ManicurePolishRole[] = [...MANICURE_POLISH_ROLES];

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** `YYYY-MM-DD` of `date` in the browser's local timezone (what "today" means to the user). */
export function toLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Calendar arithmetic on `YYYY-MM-DD` strings (UTC-based, so DST never skips a day). */
export function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Monday of the week containing `isoDate`. */
export function startOfWeek(isoDate: string): string {
  const weekday = new Date(`${isoDate}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(isoDate, -((weekday + 6) % 7));
}

/** Earliest month the calendar goes back to: the API takes no date before 1900-01-01 (a Monday). */
export const EARLIEST_CALENDAR_MONTH = "1900-01";

/** The month (`YYYY-MM`) a date is in. */
export function monthOf(isoDate: string): string {
  return isoDate.slice(0, 7);
}

/** `month` (`YYYY-MM`) moved by `count` months, back when negative. */
export function addMonths(month: string, count: number): string {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(Date.UTC(year, monthNumber - 1 + count, 1)).toISOString().slice(0, 7);
}

/** "December 2026". */
export function formatMonth(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Dates the calendar shows for a month: the whole weeks (Monday to Sunday) it touches. */
export function calendarMonthRange(month: string): { from: string; to: string } {
  const lastDay = addDays(`${addMonths(month, 1)}-01`, -1);
  return { from: startOfWeek(`${month}-01`), to: addDays(startOfWeek(lastDay), 6) };
}

export interface CalendarDay {
  date: string;
  /** False for the days of the months before and after that fill up the first and last week. */
  inMonth: boolean;
  isToday: boolean;
  isFuture: boolean;
  manicures: Manicure[];
  /** Display hexes of the day's polishes (color/accent first), for the tips on the day. */
  hexes: string[];
}

/** The weeks (Monday to Sunday) of `month` with the manicures worn on each day. */
export function buildCalendarMonth(manicures: Manicure[], month: string, todayIso: string): CalendarDay[][] {
  const byDate = new Map<string, Manicure[]>();
  for (const manicure of manicures) {
    const list = byDate.get(manicure.wornOn) ?? [];
    list.push(manicure);
    byDate.set(manicure.wornOn, list);
  }
  const { from, to } = calendarMonthRange(month);
  const weeks: CalendarDay[][] = [];
  for (let monday = from; monday <= to; monday = addDays(monday, 7)) {
    weeks.push(
      Array.from({ length: 7 }, (_, offset) => {
        const date = addDays(monday, offset);
        const dayManicures = byDate.get(date) ?? [];
        return {
          date,
          inMonth: monthOf(date) === month,
          isToday: date === todayIso,
          isFuture: date > todayIso,
          manicures: dayManicures,
          hexes: Array.from(new Set(dayManicures.flatMap(manicureHexes))),
        };
      })
    );
  }
  return weeks;
}

/** Newest first, as the API lists them. */
function newestFirst(a: Manicure, b: Manicure): number {
  return a.wornOn === b.wornOn ? Number(b.id) - Number(a.id) : a.wornOn < b.wornOn ? 1 : -1;
}

/**
 * Every row of a paged list, or the first `limit`, one request when the first page has them all. A row
 * that moves between pages while they load is kept once.
 */
export async function allPages<T extends { id: string }>(
  loadPage: (page: number) => Promise<{ rows: T[]; total: number }>,
  limit = Infinity
): Promise<T[]> {
  const byId = new Map<string, T>();
  for (let page = 1, seen = 0; ; page += 1) {
    const { rows, total } = await loadPage(page);
    for (const row of rows) byId.set(row.id, row);
    seen += rows.length;
    if (rows.length === 0 || seen >= Math.min(total, limit)) return [...byId.values()].slice(0, limit);
  }
}

/** The log in months, in the order it has. */
export function byMonth(manicures: readonly Manicure[]): { month: string; manicures: Manicure[] }[] {
  const months: { month: string; manicures: Manicure[] }[] = [];
  for (const manicure of manicures) {
    const month = monthOf(manicure.wornOn);
    const last = months.at(-1);
    if (last?.month === month) last.manicures.push(manicure);
    else months.push({ month, manicures: [manicure] });
  }
  return months;
}

/** `manicures` with the just-saved one put in (or replaced), or taken out when `keep` refuses it. */
export function withSavedManicure(
  manicures: readonly Manicure[],
  saved: Manicure,
  keep: (manicure: Manicure) => boolean = () => true
): Manicure[] {
  const others = manicures.filter((manicure) => manicure.id !== saved.id);
  return keep(saved) ? [...others, saved].sort(newestFirst) : others;
}

const ROLE_DISPLAY_ORDER: Record<ManicurePolishRole, number> = {
  color: 0,
  accent: 1,
  topper: 2,
  other: 3,
  base: 4,
};

/** Display hex of a manicure polish (vendor > detected > name, like `resolveDisplayHex`). */
export function manicurePolishHex(polish: Pick<ManicurePolish, "vendorHex" | "detectedHex" | "nameHex">): string | undefined {
  return polish.vendorHex || polish.detectedHex || polish.nameHex || undefined;
}

/** Display hexes of a manicure's polishes, color/accent first, base coats last. */
export function manicureHexes(manicure: Pick<Manicure, "polishes">): string[] {
  return [...manicure.polishes]
    .sort((a, b) => ROLE_DISPLAY_ORDER[a.role] - ROLE_DISPLAY_ORDER[b.role] || a.position - b.position)
    .map(manicurePolishHex)
    .filter((hex): hex is string => typeof hex === "string" && hex.length > 0);
}

/** "Today", "Yesterday", or e.g. "Mon, Oct 12" (with the year when it differs from today's). */
export function formatWornOn(isoDate: string, todayIso: string): string {
  if (isoDate === todayIso) return "Today";
  if (isoDate === addDays(todayIso, -1)) return "Yesterday";
  const date = new Date(`${isoDate}T00:00:00Z`);
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: isoDate.slice(0, 4) === todayIso.slice(0, 4) ? undefined : "numeric",
    timeZone: "UTC",
  });
}

/** Names one mani by its day in a sentence: "today's mani", "the mani from Mon, Oct 12". */
export function maniOf(isoDate: string, todayIso: string): string {
  if (isoDate === todayIso) return "today's mani";
  if (isoDate === addDays(todayIso, -1)) return "yesterday's mani";
  return `the mani from ${formatWornOn(isoDate, todayIso)}`;
}

/** "Thursday, December 24, 2026": a date in words, for screen readers and headings. */
export function formatDateInWords(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** One polish picked in the "Log a mani" form. */
export interface ManiFormEntry {
  shadeId: string;
  role: ManicurePolishRole;
  brand: string;
  name: string;
  hex?: string;
}

/**
 * Role a polish gets when first picked, from its product category (#349,
 * `manicureRoleForCategory`): base coats and treatments as `base`, toppers and top coats as
 * `topper`, accessories as `other`. A color polish with a `topper` finish is a `topper` too
 * (catalogs not yet re-classified); every other color polish is `color`.
 */
export function defaultRoleFor(polish: Pick<Polish, "finish" | "finishes" | "productCategory">): ManicurePolishRole {
  const byCategory = manicureRoleForCategory(polish.productCategory) ?? "other";
  if (byCategory !== "color") return byCategory;
  return resolvePolishFinishes(polish).some((finish) => finish.toLowerCase() === "topper") ? "topper" : "color";
}

export function entryFromPolish(polish: Polish, role: ManicurePolishRole = defaultRoleFor(polish)): ManiFormEntry {
  return { shadeId: polish.id, role, brand: polish.brand, name: polish.name, hex: resolveDisplayHex(polish) };
}

export function entryFromManicurePolish(polish: ManicurePolish): ManiFormEntry {
  return {
    shadeId: polish.shadeId,
    role: polish.role,
    brand: polish.brand,
    name: polish.name,
    hex: manicurePolishHex(polish),
  };
}

/** Polishes offered by the picker: those that can be logged (`canLogPolish`), brand then name. */
export function pickablePolishes(polishes: Polish[]): Polish[] {
  return polishes
    .filter(canLogPolish)
    .sort((a, b) => a.brand.localeCompare(b.brand) || a.name.localeCompare(b.name));
}

/** Case-insensitive match on brand + name (every whitespace-separated term must match). */
export function filterPickable(polishes: Polish[], search: string): Polish[] {
  const terms = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return polishes;
  return polishes.filter((polish) => {
    const haystack = `${polish.brand} ${polish.name}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

/** The polishes with the wear stats a mani write answered with, so what is on screen follows it. */
export function applyWearStats(polishes: Polish[], stats: readonly ManicureWearStat[]): Polish[] {
  const byShade = new Map(stats.map((stat) => [stat.shadeId, stat]));
  return polishes.map((polish) => {
    const stat = byShade.get(polish.id);
    return stat
      ? { ...polish, wearCount: stat.wearCount, lastWornAt: stat.lastWornAt, triedAt: stat.triedAt }
      : polish;
  });
}

const QUICK_PICKS_PER_GROUP = 4;

/**
 * Polishes the mani form offers before anything is typed (#1017): the last worn, then the newest in the
 * collection. One that is picked, or in the first group, is not offered again.
 */
export function quickPicks(
  pickable: readonly Polish[],
  picked: ReadonlySet<string>
): { title: string; polishes: Polish[] }[] {
  const offered = new Set(picked);
  const newest = (dateOf: (polish: Polish) => string | null | undefined) => {
    const group = pickable
      .filter((polish) => dateOf(polish) && !offered.has(polish.id))
      .sort((a, b) => dateOf(b)!.localeCompare(dateOf(a)!))
      .slice(0, QUICK_PICKS_PER_GROUP);
    for (const polish of group) offered.add(polish.id);
    return group;
  };
  return [
    { title: "Worn last", polishes: newest((polish) => polish.lastWornAt) },
    { title: "Newest in your collection", polishes: newest((polish) => polish.createdAt) },
  ].filter((group) => group.polishes.length > 0);
}

export interface ManiFormValues {
  wornOn: string;
  entries: ManiFormEntry[];
  notes: string;
}

/** Client-side check mirroring the API rules; returns an error message or null. */
export function validateManiForm(values: ManiFormValues, todayIso: string): string | null {
  if (!ISO_DATE_RE.test(values.wornOn)) return "Pick the date you wore it.";
  if (values.wornOn > todayIso) return "The date can't be in the future.";
  if (values.entries.length === 0) return "Pick at least one polish.";
  if (values.entries.length > MAX_MANICURE_POLISHES) return `A mani can have at most ${MAX_MANICURE_POLISHES} polishes.`;
  const seen = new Set<string>();
  for (const entry of values.entries) {
    const key = `${entry.shadeId}:${entry.role}`;
    if (seen.has(key)) return `${entry.brand} ${entry.name} is listed twice as ${MANICURE_ROLE_LABELS[entry.role]}.`;
    seen.add(key);
  }
  if (values.notes.trim().length > MAX_MANICURE_NOTES_LENGTH) {
    return `Notes can be at most ${MAX_MANICURE_NOTES_LENGTH} characters.`;
  }
  return null;
}

/** Request body for create (and update: the polish list is replaced, notes cleared when blank). */
export function buildManicureRequest(values: ManiFormValues): ManicureCreateRequest {
  const notes = values.notes.trim();
  return {
    wornOn: values.wornOn,
    notes: notes.length > 0 ? notes : null,
    polishes: values.entries.map((entry) => ({ shadeId: entry.shadeId, role: entry.role })),
  };
}

/** True when `manicure` already is what `request` asks for, so there is nothing to send. */
export function maniMatchesRequest(manicure: Manicure, request: ManicureCreateRequest): boolean {
  const polishes = [...manicure.polishes].sort((a, b) => a.position - b.position);
  return (
    manicure.wornOn === request.wornOn &&
    manicure.notes === (request.notes ?? null) &&
    polishes.length === request.polishes.length &&
    polishes.every((polish, i) => polish.shadeId === String(request.polishes[i].shadeId) && polish.role === request.polishes[i].role)
  );
}

/** Everything the mani form holds. */
export interface ManiDraft extends ManiFormValues {
  photo: ManiPhotoDraft;
}

/** True when closing the form would lose something: `draft` differs from what it `start`ed with. */
export function isManiDraftChanged(draft: ManiDraft, start: ManiDraft): boolean {
  const picked = (values: ManiFormValues) => values.entries.map((entry) => `${entry.shadeId}:${entry.role}`).join();
  return (
    draft.wornOn !== start.wornOn ||
    draft.notes.trim() !== start.notes.trim() ||
    picked(draft) !== picked(start) ||
    draft.photo.kind === "pending" ||
    draft.photo.kind !== start.photo.kind
  );
}

/**
 * The id sent with every attempt to log one mani (`ManicureCreateRequest.clientRequestId`).
 * `crypto.randomUUID` exists only on a secure origin; a phone on `http://<lan-ip>` has none.
 */
export function newClientRequestId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

/** Text for a mani request that failed; "signal timed out" is the browser's wording, not ours. */
export function maniErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.name === "TimeoutError") {
    return "That took too long. Check your connection and try again.";
  }
  return loadErrorMessage(error, fallback);
}

/** An extra polish logged alongside the main one (e.g. a "Pick for me" pairing). */
export interface QuickLogCompanion {
  id: string;
  role: ManicurePolishRole;
}

/**
 * One-tap "Log today's mani" body for a polish, plus optional companions (pairings) in order.
 * Duplicate `shadeId:role` pairs are dropped, and the list is capped at `MAX_MANICURE_POLISHES`.
 */
export function quickLogRequest(
  polish: Pick<Polish, "id" | "finish" | "finishes">,
  todayIso: string,
  companions: readonly QuickLogCompanion[] = []
): ManicureCreateRequest {
  const seen = new Set<string>();
  const polishes: ManicureCreateRequest["polishes"] = [];
  for (const entry of [{ id: polish.id, role: defaultRoleFor(polish) }, ...companions]) {
    const key = `${entry.id}:${entry.role}`;
    if (seen.has(key)) continue;
    seen.add(key);
    polishes.push({ shadeId: entry.id, role: entry.role });
  }
  return { wornOn: todayIso, polishes: polishes.slice(0, MAX_MANICURE_POLISHES) };
}

/** Whether a polish can be logged as worn: the API's rule (`canLogAsWorn`), so no control offers what it refuses. */
export function canLogPolish(polish: Pick<Polish, "status" | "productCategory">): boolean {
  return canLogAsWorn(polish);
}

/**
 * Photo state of the mani form (#327): the manicure's saved photo, a freshly prepared upload
 * (JPEG data URL, already HEIC-converted and metadata-free, see `prepareNailPhotoUpload`), one the
 * user took off, or none. `none` is not a wish to have none: another device may add a photo meanwhile.
 * The photo is saved after the manicure itself through `PUT`/`DELETE /api/manicures/{id}/photo`.
 */
export type ManiPhotoDraft =
  | { kind: "none" }
  | { kind: "removed" }
  | { kind: "saved"; imageId: string; url: string | null }
  | { kind: "pending"; dataUrl: string };

export function initialManiPhotoDraft(manicure?: Pick<Manicure, "photoImageId" | "photoUrl"> | null): ManiPhotoDraft {
  return manicure?.photoImageId
    ? { kind: "saved", imageId: manicure.photoImageId, url: manicure.photoUrl }
    : { kind: "none" };
}

/** What saving the form has to do with the photo once the manicure is written. */
export type ManiPhotoSaveAction = { kind: "keep" } | { kind: "upload"; dataUrl: string } | { kind: "delete" };

/** `uploadUnconfirmed`: an upload got no answer, so the mani may have a photo that `saved` does not know of. */
export function maniPhotoSaveAction(
  draft: ManiPhotoDraft,
  saved?: Pick<Manicure, "photoImageId"> | null,
  uploadUnconfirmed = false
): ManiPhotoSaveAction {
  if (draft.kind === "pending") return { kind: "upload", dataUrl: draft.dataUrl };
  if (draft.kind === "removed" && (saved?.photoImageId || uploadUnconfirmed)) return { kind: "delete" };
  return { kind: "keep" };
}
