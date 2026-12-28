import { expectationOf, type Polish, type PolishChangedResponse, type PolishStatus } from "swatchwatch-shared";
import { ApiError, deletePolish, getNailPhoto, getPolish, updatePolish } from "./api";
import { optimisticPolish, type CollectionActionRequest } from "./collection-actions";

/**
 * Changing a polish from a page that may be out of date (#1016, #1039). A list stays open while the polish
 * is added in another tab or on another device. Its old ♡ would then move an owned polish to the
 * wishlist, its Add would set the bottle count back to one, and its + would count from the old number.
 *
 * Every status or bottle count the web writes from a row goes through here. The polish is read first, and
 * what was read is sent along as a condition: the API writes only while it still holds.
 */

/** The polish is not as the list showed it; nothing was written. `current` is how it is now. */
export class PolishChangedError extends Error {
  constructor(readonly current: Polish) {
    super("This polish was changed somewhere else.");
    this.name = "PolishChangedError";
  }
}

/** The last change of each polish that is still on its way. */
const lastChange = new Map<string, Promise<unknown>>();

/**
 * Runs `change` after the changes of the same polish before it, whether they worked or not. Two quick
 * taps on + would else both read one bottle, and both write two.
 */
function inTurn<T>(id: string, change: () => Promise<T>): Promise<T> {
  const run = (lastChange.get(id) ?? Promise.resolve()).then(change, change);
  lastChange.set(id, run);
  const done = () => {
    if (lastChange.get(id) === run) lastChange.delete(id);
  };
  run.then(done, done);
  return run;
}

const API = { getPolish, updatePolish, deletePolish, getNailPhoto };

/** Reads of a polish that keeps changing under the write; more than two in a row is no accident. */
const MAX_TRIES = 3;

/**
 * Reads the polish as it is now, and sends what `request` makes of that. Throws `PolishChangedError`
 * when its status is not the one in `shown`: the button that was tapped belongs to another state.
 * Another bottle count is no reason to stop, because the request is made from the current one. The same
 * when the polish changes between the read and the write: the API refuses, and the request is made again
 * from what it is then.
 *
 * Changes of one polish run one after another, each reading what the one before it wrote.
 *
 * `untouched` is for Undo, which deletes what is there: it stops when anything about the polish was
 * changed since `shown` (notes, rating, bottles, a wear), or a nail photo was added to it.
 */
export function changeFreshPolish(
  shown: Polish,
  request: (current: Polish) => CollectionActionRequest | null,
  { untouched = false, api = API }: { untouched?: boolean; api?: typeof API } = {}
): Promise<Polish> {
  return inTurn(shown.id, () => readAndChange(shown, request, untouched, api));
}

async function readAndChange(
  shown: Polish,
  request: (current: Polish) => CollectionActionRequest | null,
  untouched: boolean,
  api: typeof API
): Promise<Polish> {
  let current = await api.getPolish(shown.id);
  for (let tries = 1; ; tries += 1) {
    if (
      (current.status ?? null) !== (shown.status ?? null) ||
      (untouched && ((current.quantity ?? 0) !== (shown.quantity ?? 0) || current.updatedAt !== shown.updatedAt))
    ) {
      throw new PolishChangedError(current);
    }
    // A photo is stored apart from the polish, so neither the check above nor the API's sees it.
    if (untouched && current.inventoryItemId && (await api.getNailPhoto(current.inventoryItemId)).photo) {
      throw new PolishChangedError(current);
    }
    const change = request(current);
    if (!change) return current;
    try {
      return await send(current, change, api);
    } catch (error) {
      const now = changedPolish(error);
      if (!now) return settleUnanswered(error, current, change, api);
      if (tries === MAX_TRIES) throw new PolishChangedError(now);
      current = now;
    }
  }
}

async function send(current: Polish, change: CollectionActionRequest, api: typeof API): Promise<Polish> {
  const expected = expectationOf(current);
  if (change.method === "update") return api.updatePolish(current.id, { ...change.body, expected });
  // Off the wishlist, the API keeps what is the user's own on the polish: it goes back to where it was.
  const how = change.confirmed ? { confirmed: true } : { offWishlist: current.status === "wishlist" };
  const { polish } = await api.deletePolish(current.id, { ...how, expected });
  return polish ?? optimisticPolish(current, { kind: "remove-from-wishlist" });
}

/** The polish as it is now, when the API refused the write because it is not as it was read. */
export function changedPolish(error: unknown): Polish | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const body = error.body as Partial<PolishChangedResponse> | null | undefined;
  return body?.code === "polish_changed" && body.polish ? body.polish : null;
}

/**
 * The write failed. With an answer it was refused, and that is the end of it. Without one it may have been
 * written all the same, and "wasn't changed" would be false: look again.
 */
async function settleUnanswered(
  error: unknown,
  before: Polish,
  change: CollectionActionRequest,
  api: typeof API
): Promise<Polish> {
  if (error instanceof ApiError && error.status < 500) throw error;
  const after = await api.getPolish(before.id).catch(() => null);
  if (!after || (after.updatedAt === before.updatedAt && (after.status ?? null) === (before.status ?? null))) throw error;
  if (landed(change, before, after)) return after;
  throw new PolishChangedError(after);
}

function landed(change: CollectionActionRequest, before: Polish, after: Polish): boolean {
  if (change.method === "delete") {
    return before.status === "wishlist" && !change.confirmed ? after.status !== "wishlist" : !after.status;
  }
  const { status, quantity, undoArchive } = change.body;
  // The API knows better than the request what the polish was before its archive.
  if (undoArchive) return after.status !== "archived";
  return (status === undefined || after.status === status) && (quantity === undefined || after.quantity === quantity);
}

const STATUS_NOW: Record<PolishStatus, string> = {
  owned: "is already in your collection",
  wishlist: "is on your wishlist",
  destash: "is marked Destash",
  archived: "is archived",
};

/** How a polish is now, after its name: "is archived". */
export function statusNow(status: PolishStatus | null | undefined): string {
  return status ? STATUS_NOW[status] : "is no longer in your collection or on your wishlist";
}

/** What to tell the user when a list was out of date and nothing was written. */
export function changedElsewhereMessage(current: Pick<Polish, "brand" | "name" | "status">): {
  title: string;
  description: string;
} {
  return {
    title: `${current.brand} ${current.name} ${statusNow(current.status)}`,
    description: "It was changed somewhere else, so nothing was changed here.",
  };
}

const OFF_WISHLIST: Record<Exclude<PolishStatus, "wishlist">, string> = {
  owned: "is back in your collection",
  destash: "is marked Destash again",
  archived: "is kept in Archived",
};

/**
 * What became of a polish whose ♡ was switched off. Null when it is on no list now, which is what was asked
 * and what the row shows. Else the API has put it back where it was, because of what the user has on it.
 */
export function offWishlistMessage(now: Pick<Polish, "brand" | "name" | "status">): { title: string; description: string } | null {
  if (!now.status || now.status === "wishlist") return null;
  return {
    title: "Off your wishlist",
    description: `${now.brand} ${now.name} ${OFF_WISHLIST[now.status]}, with everything on it.`,
  };
}
