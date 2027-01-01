import {
  isSameMani,
  maniMatchesRequest,
  outcomeUnknown,
  type Manicure,
  type ManicureCreateRequest,
  type ManicureWearStat,
  type Polish,
} from "swatchwatch-shared";
import { ApiError, deleteManicure, getManicure } from "./api";
import { statusNow } from "./fresh-row";

/** What is the same mani, and what could not be put back: shared with the Expo app (`packages/shared/src/manis/mani.ts`). */
export { findNotLoggable, isSameMani, restoreRequest, whatIsLostForGood } from "swatchwatch-shared";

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
    if (!outcomeUnknown(error)) throw error;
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

/** "OPI Big Apple Red is archived, so it can't be logged as worn." An owned one that can't be is an accessory. */
export function notLoggableText(polish: Pick<Polish, "brand" | "name" | "status">): string {
  const now = polish.status === "owned" ? "is marked as an accessory" : statusNow(polish.status);
  return `${polish.brand} ${polish.name} ${now}, so it can't be logged as worn.`;
}
