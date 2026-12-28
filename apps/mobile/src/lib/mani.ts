/**
 * Pure helpers for the mani log (#269): the "Log a mani" sheet's entries and date, request
 * building and display formatting. The wear-stat rules live on the server (the mani log
 * recomputes `wearCount` / `lastWornAt` after every write); the client only builds requests.
 */
import {
  countsForWear,
  DEFAULT_MANICURE_POLISH_ROLE,
  isUntriedInventory,
  MANICURE_POLISH_ROLES,
  MAX_MANICURE_NOTES_LENGTH,
  MAX_MANICURE_POLISHES,
  resolvePolishFinishes,
  resolveDisplayHex,
  type ExtraColor,
  type ManicureCreateRequest,
  type ManicurePolish,
  type ManicurePolishRole,
  type ManicureWearStat,
  type Polish,
} from "swatchwatch-shared";
import type { LostForGood, ManiDelete } from "./fresh-mani";
import { localIsoDate } from "./status";
import { placeNow } from "./status-change";

export interface ManiEntry {
  shadeId: string;
  role: ManicurePolishRole;
  brand: string;
  name: string;
  hex?: string;
  extraColors?: ExtraColor[];
}

export const ROLE_LABELS: Record<ManicurePolishRole, string> = {
  base: "Base",
  color: "Color",
  accent: "Accent",
  topper: "Topper",
  other: "Other",
};

/** Toppers default to the topper role, everything else to color (web: `defaultRoleFor`). */
export function defaultRoleFor(polish: Pick<Polish, "finish" | "finishes">): ManicurePolishRole {
  return resolvePolishFinishes(polish).some((f) => f.toLowerCase() === "topper") ? "topper" : DEFAULT_MANICURE_POLISH_ROLE;
}

/** The other color of a labeled thermal, to draw it (#1070). */
const withExtra = ({ extraColors }: Pick<Polish, "extraColors">) => (extraColors ? { extraColors } : {});

export function entryFromPolish(polish: Polish, role: ManicurePolishRole = defaultRoleFor(polish)): ManiEntry {
  return { shadeId: polish.id, role, brand: polish.brand, name: polish.name, hex: resolveDisplayHex(polish), ...withExtra(polish) };
}

export function entryFromManicurePolish(polish: ManicurePolish): ManiEntry {
  return {
    shadeId: polish.shadeId,
    role: polish.role,
    brand: polish.brand,
    name: polish.name,
    hex: polish.vendorHex ?? polish.detectedHex ?? polish.nameHex ?? undefined,
    ...withExtra(polish),
  };
}

/** What a dot of the entry shows. */
export const dotOf = ({ hex, extraColors }: ManiEntry) => ({ hex, extraColors });

/** Add an entry unless the same polish already has that role, or the cap is reached. */
export function addEntry(entries: readonly ManiEntry[], entry: ManiEntry): ManiEntry[] {
  if (entries.length >= MAX_MANICURE_POLISHES) return [...entries];
  if (entries.some((e) => e.shadeId === entry.shadeId && e.role === entry.role)) return [...entries];
  return [...entries, entry];
}

export function removeEntry(entries: readonly ManiEntry[], index: number): ManiEntry[] {
  return entries.filter((_, i) => i !== index);
}

/** What is filled in on the "Log a mani" sheet. */
export interface ManiDraft {
  entries: readonly ManiEntry[];
  wornOn: string;
  notes: string;
  /** A chosen photo (a data URL). */
  photo: string | null;
}

export function isManiDraftChanged(draft: ManiDraft, start: ManiDraft): boolean {
  const entries = (d: ManiDraft) => d.entries.map((e) => `${e.shadeId}:${e.role}`).join();
  return draft.wornOn !== start.wornOn || draft.notes.trim() !== start.notes.trim() || draft.photo !== start.photo || entries(draft) !== entries(start);
}

/**
 * What to ask before the sheet closes, or null when nothing would be lost (web: `mani-log-form.tsx`).
 * `unconfirmed`: a save got no answer, so the mani may be in the log. `photoLost`: it is, without its photo.
 */
export function closeManiQuestion(state: { changed: boolean; unconfirmed: boolean; photoLost: boolean }): { title: string; message: string; confirm: string } | null {
  if (state.photoLost) {
    return { title: "Leave without the photo?", message: "The mani is in your log, but its photo isn't saved.", confirm: "Leave" };
  }
  if (state.unconfirmed) {
    return {
      title: "Leave without an answer?",
      message: "The last try got no answer, so this mani may already be in your log. Try again to be sure, or leave and check the log.",
      confirm: "Leave",
    };
  }
  if (state.changed) return { title: "Discard this mani?", message: "What you entered here will be lost.", confirm: "Discard" };
  return null;
}

/** Next role in display order, skipping one that would duplicate (same polish, same role). */
export function cycleRole(entries: readonly ManiEntry[], index: number): ManiEntry[] {
  const current = entries[index];
  if (!current) return [...entries];
  const start = MANICURE_POLISH_ROLES.indexOf(current.role);
  for (let step = 1; step <= MANICURE_POLISH_ROLES.length; step += 1) {
    const role = MANICURE_POLISH_ROLES[(start + step) % MANICURE_POLISH_ROLES.length];
    if (!entries.some((e, i) => i !== index && e.shadeId === current.shadeId && e.role === role)) {
      return entries.map((e, i) => (i === index ? { ...e, role } : e));
    }
  }
  return [...entries];
}

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar date `YYYY-MM-DD` that is not after `today`. */
export function isValidWornOn(value: string, today: string = localIsoDate()): boolean {
  if (!YMD_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return false;
  return value <= today;
}

/** `value` shifted by `days` calendar days (`YYYY-MM-DD`), or `value` when it isn't a date. */
export function shiftDate(value: string, days: number): string {
  if (!YMD_RE.test(value)) return value;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Validation message for the sheet's form, or null when it can be saved. */
export function validateManiForm(input: { entries: readonly ManiEntry[]; wornOn: string; notes: string }, today: string = localIsoDate()): string | null {
  if (input.entries.length === 0) return "Add at least one polish.";
  if (!isValidWornOn(input.wornOn, today)) return "Use a date like 2026-10-18, no later than today.";
  if (input.notes.length > MAX_MANICURE_NOTES_LENGTH) return `Notes can be at most ${MAX_MANICURE_NOTES_LENGTH} characters.`;
  return null;
}

export function buildManiRequest(input: { entries: readonly ManiEntry[]; wornOn: string; notes: string }): ManicureCreateRequest {
  const notes = input.notes.trim();
  return {
    wornOn: input.wornOn,
    notes: notes || null,
    polishes: input.entries.slice(0, MAX_MANICURE_POLISHES).map((e) => ({ shadeId: e.shadeId, role: e.role })),
  };
}

/** "Today", "Yesterday", or "Sat, Oct 17" for a `YYYY-MM-DD` date. */
export function formatWornOn(value: string, today: string = localIsoDate()): string {
  if (value === today) return "Today";
  if (value === shiftDate(today, -1)) return "Yesterday";
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

/** What the screens say once a mani is in the log. */
export function maniLoggedText(wornOn: string, options: { withoutPhoto?: boolean; today?: string } = {}): string {
  const day = formatWornOn(wornOn, options.today ?? localIsoDate());
  const what = day === "Today" || day === "Yesterday" ? `Logged ${day.toLowerCase()}'s mani` : `Logged the mani from ${day}`;
  return `${what}${options.withoutPhoto ? ", without its photo" : ""}.`;
}

/**
 * What the screens say after an Undo. The log marks a polish as tried and an undo leaves that
 * (`docs/agents/inventory-and-wear.md`), so one that was untried before does not look it again. Only for a polish that can be untried.
 */
export function maniUndoneText(stat: Pick<ManicureWearStat, "wearCount" | "triedAt"> | undefined, category: Polish["productCategory"]): string {
  return stat?.triedAt && !stat.wearCount && countsForWear(category) ? "Mani log undone. This polish still counts as tried." : "Mani log undone.";
}

/** The question before a mani that could not come back as it was is deleted. */
export function deleteManiQuestion(wornOn: string, why: LostForGood, today: string = localIsoDate()): string {
  const reason =
    why.kind === "photo"
      ? "Its photo is deleted with it, so this can't be undone."
      : why.kind === "polish"
        ? `${whatItIs(why.polish)}, so the mani can't be put back: this can't be undone.`
        : "Whether it could be put back couldn't be checked, so you may not be able to undo this.";
  return `${formatWornOn(wornOn, today)}. ${reason}`;
}

/** "OPI Big Apple Red is archived now, so it can't be logged as worn." An owned one that can't be is an accessory. */
export function notLoggableText(polish: Pick<Polish, "brand" | "name" | "status">): string {
  return `${whatItIs(polish)}, so it can't be logged as worn.`;
}

const whatItIs = (polish: Pick<Polish, "brand" | "name" | "status">) =>
  `${polish.brand} ${polish.name} ${polish.status === "owned" ? "is marked as an accessory" : placeNow(polish.status)}`;

const reasonOf = (error: unknown) => (error instanceof Error && error.message) || "Try again.";

/** What the log says when a mani was not (or maybe not) deleted. */
export function maniNotDeletedText(result: Extract<ManiDelete, { kind: "changed" | "kept" | "unclear" }>): string {
  switch (result.kind) {
    case "changed":
      return "The mani wasn't deleted: it was changed somewhere else. Look at how it is now, then delete it if you still want to.";
    case "kept":
      return `The mani wasn't deleted. ${reasonOf(result.error)}`;
    case "unclear":
      return `The mani may not be deleted. ${reasonOf(result.error)}`;
  }
}

/** An Undo that came too late: somebody, or another screen, had deleted the mani. */
export const MANI_ALREADY_REMOVED = "That mani was already removed.";

/** The same for the Undo of a one-tap log. */
export function maniNotUndoneText(result: Extract<ManiDelete, { kind: "changed" | "kept" | "unclear" }>): string {
  if (result.kind === "changed") return "That mani was changed since, so it wasn't undone. You can delete it in the mani log.";
  return `The mani ${result.kind === "kept" ? "wasn't" : "may not be"} undone. ${reasonOf(result.error)}`;
}

/** The polish with the wear stats a mani write answered; without one for it, as it was. */
export function withWearStat(polish: Polish, stats: readonly ManicureWearStat[]): Polish {
  const stat = stats.find((s) => s.shadeId === polish.id);
  if (!stat) return polish;
  const next = { ...polish, wearCount: stat.wearCount, lastWornAt: stat.lastWornAt, triedAt: stat.triedAt };
  return { ...next, isUntried: isUntriedInventory(next) };
}

/** A day inside a sentence: "today", "Fri, Oct 2", and with its year when that is another one. */
function dayInWords(value: string, today: string): string {
  const day = formatWornOn(value, today);
  if (day === "Today" || day === "Yesterday") return day.toLowerCase();
  return value.slice(0, 4) === today.slice(0, 4) ? day : `${day}, ${value.slice(0, 4)}`;
}

/** The polish screen's wear line. Only a polish that can be untried (not a coat or treatment) says so. */
export function wearLine(polish: Pick<Polish, "status" | "wearCount" | "lastWornAt" | "triedAt" | "productCategory">, today: string = localIsoDate()): string {
  return [
    polish.wearCount ? `Worn ${polish.wearCount}×` : "Not worn yet",
    ...(polish.lastWornAt ? [`last worn ${dayInWords(polish.lastWornAt.slice(0, 10), today)}`] : []),
    ...(polish.triedAt ? [`tried ${dayInWords(polish.triedAt.slice(0, 10), today)}`] : isUntriedInventory(polish) ? ["untried"] : []),
  ].join(" · ");
}
