import type { Manicure, ManicureCreateRequest, ManicureDeleteResponse, Polish } from "swatchwatch-shared";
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

/**
 * Deletes the mani that was `shown`. Answers null when it was gone already, and throws
 * `ManiChangedError` when it holds something else by now, which nobody asked to delete.
 */
export async function deleteShownMani(shown: Manicure, api = API): Promise<ManicureDeleteResponse | null> {
  try {
    const current = await api.getManicure(shown.id);
    if (!isSameMani(current, shown, { photo: true })) throw new ManiChangedError(current);
    return await api.deleteManicure(shown.id);
  } catch (error) {
    if (isGone(error)) return null;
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
