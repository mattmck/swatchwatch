/**
 * Storage places (#1117), the rules and the words both apps and the API share. Pure.
 * A place says where a polish is, never whether it is owned.
 */
import type { PolishStatus } from "./types/inventory";
import type { Polish } from "./types/polish";
import type { StoragePlace, StoragePlaceAssignResponse, StoragePlaceRef } from "./types/storage-place";

/** Longest name, in characters as a person counts them (`char_length` in Postgres). */
export const STORAGE_PLACE_NAME_MAX_LENGTH = 40;
/** Most places one user can make. */
export const STORAGE_PLACES_MAX = 100;
/** Most polishes one request moves. */
export const STORAGE_ASSIGN_MAX = 250;
/** Most polishes the Undo of a deleted place carries. */
export const STORAGE_UNDO_DELETE_MAX = 5_000;

/** The statuses of a polish the user has in the hand. Only these have a place that is shown, counted or filtered. */
export const PLACED_STATUSES = ["owned", "destash"] as const satisfies readonly PolishStatus[];

/** Whether a polish with this status can be put somewhere. */
export function canHavePlace(status: PolishStatus | null | undefined): boolean {
  return (PLACED_STATUSES as readonly (PolishStatus | null | undefined)[]).includes(status);
}

/**
 * Where the polish lives, or null. The API sends a place only for `PLACED_STATUSES`; a page that has just
 * archived a polish still holds the old row, so this asks the status too.
 */
export function placeOfPolish(polish: Pick<Polish, "status" | "storagePlace">): StoragePlaceRef | null {
  return canHavePlace(polish.status) ? (polish.storagePlace ?? null) : null;
}

export type StoragePlaceNameResult = { ok: true; name: string } | { ok: false; error: string };

/** A name as it is stored: no spaces around it, single ones inside, no control characters. */
export function parseStoragePlaceName(value: unknown): StoragePlaceNameResult {
  if (typeof value !== "string") return { ok: false, error: "Give the place a name." };
  // Control characters, and the invisible ones that would make two places look the same.
  const name = value
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Zs}\p{Zl}\p{Zp}\u200B\u2060\uFEFF]+/gu, " ")
    .trim();
  if (!name) return { ok: false, error: "Give the place a name." };
  if ([...name].length > STORAGE_PLACE_NAME_MAX_LENGTH) {
    return { ok: false, error: `Use at most ${STORAGE_PLACE_NAME_MAX_LENGTH} characters.` };
  }
  return { ok: true, name };
}

/** Two names that count as the same place: "bin 3" is "Bin 3". */
export function isSamePlaceName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** The place the user already has under this name, however it is written. */
export function findPlaceByName<T extends StoragePlaceRef>(places: readonly T[], name: string): T | undefined {
  return places.find((place) => isSamePlaceName(place.name, name));
}

/** The next free "Bin 4" after "Bin 3": what "New place" starts with. Empty when the last place has no number. */
export function suggestPlaceName(places: readonly StoragePlaceRef[]): string {
  const last = places[places.length - 1];
  const numbered = last && /^(.*?)(\d{1,4})$/.exec(last.name);
  if (!numbered) return "";
  for (let next = Number(numbered[2]) + 1; next < 10_000; next += 1) {
    const name = `${numbered[1]}${next}`;
    if (!findPlaceByName(places, name)) return [...name].length <= STORAGE_PLACE_NAME_MAX_LENGTH ? name : "";
  }
  return "";
}

/** The ids with one of them a step up or down; the same list when it is at the end already. */
export function moveInOrder(ids: readonly string[], id: string, direction: "up" | "down"): string[] {
  const from = ids.indexOf(id);
  const to = direction === "up" ? from - 1 : from + 1;
  if (from < 0 || to < 0 || to >= ids.length) return [...ids];
  const next = [...ids];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** The wanted order over what there really is: unknown ids fall out, places left out follow in their old order. */
export function completeOrder(current: readonly string[], wanted: readonly string[]): string[] {
  const known = new Set(current);
  const first = [...new Set(wanted)].filter((id) => known.has(id));
  const placed = new Set(first);
  return [...first, ...current.filter((id) => !placed.has(id))];
}

/** The value of the Place filter: a place's id, or the polishes that live nowhere. */
export const NO_PLACE = "none";

/** `?place=` → `none`, an id, or null when there is no filter or it cannot be one. */
export function parsePlaceFilter(value: string | null | undefined): string | null {
  const text = value?.trim().toLowerCase() ?? "";
  if (text === NO_PLACE) return NO_PLACE;
  // At most 15 digits: a safe integer, and more than there will ever be places.
  return /^[1-9]\d{0,14}$/.test(text) ? text : null;
}

// --- Words ---------------------------------------------------------------------------------------

export const polishCount = (count: number) => `${count.toLocaleString("en-US")} ${count === 1 ? "polish" : "polishes"}`;

/** Beside a polish: "Lives in: Bin 3". */
export const livesInText = (place: StoragePlaceRef | null) => `Lives in: ${place?.name ?? "no place yet"}`;

/**
 * What to say after a move. `to` null: the place was taken off. A polish that was not moved is named by the
 * reason, so "2 were not moved" never stands alone. `label`: the name of the one polish it was about.
 */
export function movedMessage(
  answer: Pick<StoragePlaceAssignResponse, "moved" | "already" | "skipped">,
  to: StoragePlaceRef | null,
  label?: string
): { title: string; description?: string } {
  const { moved, already, skipped } = answer;
  if (label && moved + already + skipped === 1) {
    if (skipped) return { title: `${label} was not moved`, description: "It is not in your collection, so it has no place." };
    const title = moved ? (to ? `Moved to ${to.name}` : "No place now") : to ? `Already in ${to.name}` : "It had no place";
    return { title, description: label };
  }
  const notes = [
    moved > 0 && already > 0 ? `${polishCount(already)} ${already === 1 ? "was" : "were"} there already.` : null,
    skipped > 0
      ? `${polishCount(skipped)} ${skipped === 1 ? "is" : "are"} not in your collection, so ${skipped === 1 ? "it has" : "they have"} no place.`
      : null,
  ].filter((note) => note !== null);
  const title =
    moved > 0
      ? to
        ? `${polishCount(moved)} moved to ${to.name}`
        : `${polishCount(moved)} ${moved === 1 ? "has" : "have"} no place now`
      : already > 0
        ? to
          ? `Already in ${to.name}`
          : "No place to take off"
        : "Nothing was moved";
  return { title, ...(notes.length > 0 ? { description: notes.join(" ") } : {}) };
}

/** After the Undo of a move. One sent again after a lost answer finds them back already, which is the same. */
export function moveUndoneMessage(answer: Pick<StoragePlaceAssignResponse, "moved" | "already" | "skipped">): {
  title: string;
  description?: string;
} {
  const back = answer.moved + answer.already;
  if (back === 0) {
    return { title: "Nothing was put back", description: "These polishes were moved again since." };
  }
  return {
    title: `${polishCount(back)} put back`,
    ...(answer.skipped > 0
      ? { description: `${polishCount(answer.skipped)} changed since, so ${answer.skipped === 1 ? "it was" : "they were"} left alone.` }
      : {}),
  };
}

/** The question before a place is deleted. */
export function deletePlaceQuestion(place: Pick<StoragePlace, "name" | "count">): { title: string; description: string } {
  return {
    title: `Delete ${place.name}?`,
    description:
      place.count === 0
        ? "No polish lives here."
        : `${polishCount(place.count)} will have no place. ${place.count === 1 ? "It stays" : "They stay"} in your collection.`,
  };
}

/** After a place was deleted. */
export function placeDeletedMessage(deleted: { name: string; count: number }): { title: string; description?: string } {
  return {
    title: `${deleted.name} deleted`,
    ...(deleted.count > 0
      ? { description: `${polishCount(deleted.count)} ${deleted.count === 1 ? "has" : "have"} no place now.` }
      : {}),
  };
}

/** The polishes of a place that a list leaves out, and the list they are on. */
export interface PlacedElsewhere {
  status: PolishStatus;
  count: number;
}

/**
 * A place counts what the user has there, owned and on the Destash list. A list of only one of the two shows fewer,
 * and has to say where the others are. `there`: how many live in the place (or have none); `listed`: how many of
 * them the list has, with no other filter on. No statuses: every polish.
 */
export function placedElsewhere(statuses: readonly PolishStatus[], there: number, listed: number): PlacedElsewhere | null {
  const missing = statuses.length === 0 ? [] : PLACED_STATUSES.filter((status) => !statuses.includes(status));
  const count = there - listed;
  return missing.length === 1 && count > 0 ? { status: missing[0], count } : null;
}

const ON_LIST = (status: PolishStatus) => (status === "destash" ? "on your Destash list" : "in My Collection");

/** Beside the number of a list that has some of them: "3 more are on your Destash list". */
export const moreElsewhereText = ({ status, count }: PlacedElsewhere) =>
  `${count.toLocaleString("en-US")} more ${count === 1 ? "is" : "are"} ${ON_LIST(status)}`;

/** In place of a list that has none of them. `place`: its name, or null for the polishes without one. */
export function allElsewhereMessage(place: string | null, elsewhere: PlacedElsewhere): { title: string; description: string } {
  const listed = elsewhere.status === "destash" ? "owned" : "Destash";
  const others = `${polishCount(elsewhere.count)} ${ON_LIST(elsewhere.status)}`;
  const one = elsewhere.count === 1;
  return place === null
    ? { title: `Every ${listed} polish has a place`, description: `${others} ${one ? "has" : "have"} none.` }
    : { title: `No ${listed} polish lives in ${place}`, description: `${others} ${one ? "does" : "do"}.` };
}
