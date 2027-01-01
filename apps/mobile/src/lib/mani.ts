/**
 * Pure helpers for the mani log (#269): the "Log a mani" sheet's entries and date, request
 * building and display formatting. The wear-stat rules live on the server (the mani log
 * recomputes `wearCount` / `lastWornAt` after every write); the client only builds requests.
 */
import {
  countsForWear,
  formatWornOn,
  isManiFormChanged,
  isUntriedInventory,
  localIsoDate,
  maniFormProblem,
  MANICURE_POLISH_ROLES,
  MANICURE_ROLE_LABELS,
  MAX_MANICURE_NOTES_LENGTH,
  MAX_MANICURE_POLISHES,
  type ManicureWearStat,
  type ManiEntry,
  type ManiFormValues,
  type Polish,
} from "swatchwatch-shared";
import type { LostForGood, ManiDelete } from "./fresh-mani";
import { placeNow } from "./status-change";

/** What the log and its sheet share with the web (`packages/shared/src/manis/`). */
export {
  addDays as shiftDate,
  buildManicureRequest as buildManiRequest,
  entryFromManicurePolish,
  entryFromPolish,
  formatWornOn,
  MANICURE_ROLE_LABELS as ROLE_LABELS,
  withWearStat,
  type ManiEntry,
} from "swatchwatch-shared";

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
export interface ManiDraft extends ManiFormValues {
  /** A chosen photo (a data URL). */
  photo: string | null;
}

export function isManiDraftChanged(draft: ManiDraft, start: ManiDraft): boolean {
  return isManiFormChanged(draft, start) || draft.photo !== start.photo;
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

/** Validation message for the sheet's form (`maniFormProblem`), or null when it can be saved. */
export function validateManiForm(input: ManiFormValues, today: string = localIsoDate()): string | null {
  const problem = maniFormProblem(input, today);
  switch (problem?.kind) {
    case undefined:
      return null;
    // The day is typed here.
    case "no-date":
    case "future":
      return "Use a date like 2026-10-18, no later than today.";
    case "no-polishes":
      return "Add at least one polish.";
    case "too-many":
      return `A mani can have at most ${MAX_MANICURE_POLISHES} polishes.`;
    case "twice":
      return `${problem.entry.brand} ${problem.entry.name} is listed twice as ${MANICURE_ROLE_LABELS[problem.entry.role]}.`;
    case "long-notes":
      return `Notes can be at most ${MAX_MANICURE_NOTES_LENGTH} characters.`;
  }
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

/** A day inside a sentence: "today", "Fri, Oct 2". */
function dayInWords(value: string, today: string): string {
  const day = formatWornOn(value, today);
  return day === "Today" || day === "Yesterday" ? day.toLowerCase() : day;
}

/** The polish screen's wear line. Only a polish that can be untried (not a coat or treatment) says so. */
export function wearLine(polish: Pick<Polish, "status" | "wearCount" | "lastWornAt" | "triedAt" | "productCategory">, today: string = localIsoDate()): string {
  return [
    polish.wearCount ? `Worn ${polish.wearCount}×` : "Not worn yet",
    ...(polish.lastWornAt ? [`last worn ${dayInWords(polish.lastWornAt.slice(0, 10), today)}`] : []),
    ...(polish.triedAt ? [`tried ${dayInWords(polish.triedAt.slice(0, 10), today)}`] : isUntriedInventory(polish) ? ["untried"] : []),
  ].join(" · ");
}
