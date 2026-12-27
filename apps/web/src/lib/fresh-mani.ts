import type { Manicure, ManicureCreateRequest, ManicureWearStat, Polish } from "swatchwatch-shared";
import { ApiError, deleteManicure, getManicure, getPolish } from "./api";
import { canLogPolish, maniMatchesRequest } from "./mani-log";

/**
 * Acting on a mani, or on a polish to wear, from a page that may be out of date (#1017): the log stays
 * open while the mani is edited or deleted in another tab or on another device. Read first, and write
 * nothing when it is not as it was shown.
 */

/** The mani is not as the page showed it; nothing was written. `current` is how it is now. */
export class ManiChangedError extends Error {
  constructor(readonly current: Manicure) {
    super("This mani was changed somewhere else.");
    this.name = "ManiChangedError";
  }
}

/** The mani was deleted somewhere else. */
export class ManiGoneError extends Error {
  constructor() {
    super("This mani was deleted somewhere else.");
    this.name = "ManiGoneError";
  }
}

/** The mani could not be read, so nothing was sent to change it. `cause` is why. */
export class ManiUnreadError extends Error {
  constructor(cause: unknown) {
    super("This mani could not be read.", { cause });
    this.name = "ManiUnreadError";
  }
}

export interface ManiDeleteOutcome {
  /** False when somebody else had deleted it already. */
  byUs: boolean;
  /** The wear stats of its polishes now; null when no answer had them. */
  wearStats: ManicureWearStat[] | null;
}

const isGone = (error: unknown) => error instanceof ApiError && error.status === 404;

const asRequest = (mani: Manicure): ManicureCreateRequest => ({
  wornOn: mani.wornOn,
  notes: mani.notes,
  polishes: [...mani.polishes].sort((a, b) => a.position - b.position).map(({ shadeId, role }) => ({ shadeId, role })),
});

/** Same date, notes and polishes. The photo is left out: `photo: true` compares that too. */
export function isSameMani(a: Manicure, b: Manicure, { photo = false } = {}): boolean {
  return maniMatchesRequest(a, asRequest(b)) && (!photo || a.photoImageId === b.photoImageId);
}

const API = { getManicure, deleteManicure };

/** Deletes sent without an answer, by mani: one that is gone later on was deleted by them. */
const unanswered = new Set<string>();

/**
 * Deletes the mani that was `shown`. Throws `ManiChangedError` when it holds something else by now, which
 * nobody asked to delete, and `ManiUnreadError` when that could not be found out: nothing was sent then.
 * When the answer to the delete is lost it looks again, and throws only if that does not settle it.
 */
export async function deleteShownMani(shown: Manicure, api = API): Promise<ManiDeleteOutcome> {
  let current: Manicure;
  try {
    current = await api.getManicure(shown.id);
  } catch (error) {
    if (isGone(error)) return { byUs: unanswered.has(shown.id), wearStats: null };
    // After a delete that got no answer nobody can say that nothing was sent.
    throw unanswered.has(shown.id) ? error : new ManiUnreadError(error);
  }
  if (!isSameMani(current, shown, { photo: true })) throw new ManiChangedError(current);
  try {
    return { byUs: true, wearStats: (await api.deleteManicure(shown.id)).wearStats };
  } catch (error) {
    if (isGone(error)) return { byUs: unanswered.has(shown.id), wearStats: null };
    if (error instanceof ApiError && error.status < 500) throw error;
    unanswered.add(shown.id);
    const nowGone = await api.getManicure(shown.id).then(() => false, isGone);
    if (nowGone) return { byUs: true, wearStats: null };
    throw error;
  }
}

/**
 * The mani as it is now. Throws when it is gone, or differs from both `shown` and everything in `sent`,
 * this form's own tries.
 */
export async function readForUpdate(
  shown: Manicure,
  sent: readonly ManicureCreateRequest[],
  api: Pick<typeof API, "getManicure"> = API
): Promise<Manicure> {
  const current = await api.getManicure(shown.id).catch((error: unknown) => {
    throw isGone(error) ? new ManiGoneError() : error;
  });
  if (isSameMani(current, shown) || sent.some((request) => maniMatchesRequest(current, request))) return current;
  throw new ManiChangedError(current);
}

/**
 * The request that puts a deleted mani back as it was, or null when that cannot be done: its photo is
 * deleted with it, and only polishes that are still owned can be logged. `loggable` is false for a
 * polish that is not, or that is not known to be.
 */
export function restoreRequest(mani: Manicure, loggable: (shadeId: string) => boolean): ManicureCreateRequest | null {
  if (mani.photoImageId || !mani.polishes.every((polish) => loggable(polish.shadeId))) return null;
  return { ...asRequest(mani), ...(mani.look ? { look: mani.look } : {}) };
}

/** After the API refused to log these polishes: the first that cannot be worn as it is now, null when that is not why. */
export async function findNotLoggable(shadeIds: readonly string[], read = getPolish): Promise<Polish | null> {
  const now = await Promise.all(shadeIds.map((id) => read(id))).catch(() => []);
  return now.find((polish) => !canLogPolish(polish)) ?? null;
}

/** "OPI Big Apple Red is archived now, so it can't be logged as worn." */
export function notLoggableText(polish: Pick<Polish, "brand" | "name" | "status">): string {
  const now = {
    owned: "is marked as an accessory",
    wishlist: "is on your wishlist now",
    destash: "is marked Destash now",
    archived: "is archived now",
    none: "isn't in your collection any more",
  }[polish.status ?? "none"];
  return `${polish.brand} ${polish.name} ${now}, so it can't be logged as worn.`;
}
