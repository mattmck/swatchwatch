import {
  expectationOf,
  type Polish,
  type PolishChangedResponse,
  type PolishDetailKind,
  type PolishHasDetailsResponse,
  type PolishStatus,
} from "swatchwatch-shared";
import { heldBottles } from "./inventory-status";
import { askBeforeRemoval, type RemovalQuestion } from "./removal-question";
import { ApiError, deletePolish, getNailPhoto, getPolish, updatePolish } from "./api";
import { optimisticPolish, type CollectionActionRequest } from "./collection-actions";

/**
 * Changing a polish from a page that may be out of date (#1016, #1039, #1071). A list stays open while the polish
 * is added in another tab or on another device. Its old ♡ would then move an owned polish to the
 * wishlist, its Add would set the bottle count back to one, and its + would count from the old number.
 *
 * Every status or bottle count the web writes from a row goes through here; Rapid Add's saves are named and
 * counted on the server instead, and the edit form sends what was typed. The polish is read first, and
 * what was read is sent along as a condition: the API writes only while it still holds.
 */

/** The polish is not as the list showed it; nothing was written. `current` is how it is now. */
export class PolishChangedError extends Error {
  constructor(readonly current: Polish) {
    super("This polish was changed somewhere else.");
    this.name = "PolishChangedError";
  }
}

/**
 * An earlier change of the polish failed, and the row was drawn as if it had worked: a + tapped right after
 * an Add that then failed. Nothing was written, and nobody else changed the polish.
 */
export class EarlierChangeFailedError extends PolishChangedError {
  constructor(current: Polish) {
    super(current);
    this.message = "The change before this one did not go through.";
    this.name = "EarlierChangeFailedError";
  }
}

/** The status each polish really had when a change of it failed. Rows drawn ahead of that change may show another. */
const failedFrom = new Map<string, PolishStatus | null>();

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

/** The last change of a polish that got no answer, and could not be looked up: it may have been written. */
const unsettled = new Map<string, { before: Polish; change: CollectionActionRequest }>();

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
 * A ♡ switched off on a polish with something of the user's own, which was on no list before, asks first
 * (`ask`); "no" leaves it on the wishlist and gives it back as it is.
 *
 * `untouched` is for the Undo of an add, which deletes what is there: it stops when anything about the polish
 * was changed since `shown` (notes, rating, bottles, a wear), or it has a nail photo.
 *
 * `untouchedSince` is for a removal the user said yes to: the polish as it was when they were asked. When
 * anything about it was changed since (a note, a bottle, its nail photo) it stops, because the yes was not about that.
 */
export function changeFreshPolish(
  shown: Polish,
  request: (current: Polish) => CollectionActionRequest | null,
  {
    untouched = false,
    untouchedSince,
    api = API,
    ask = askBeforeRemoval,
  }: { untouched?: boolean; untouchedSince?: Polish; api?: typeof API; ask?: RemovalQuestion } = {}
): Promise<Polish> {
  const { id } = shown;
  return inTurn(id, async () => {
    try {
      const now = await readAndChange(shown, request, untouched, untouched ? shown : untouchedSince, api, ask);
      failedFrom.delete(id);
      return now;
    } catch (error) {
      if (!(error instanceof PolishChangedError)) {
        // The first one counts: what is tapped after it was drawn on top of it.
        if (!failedFrom.has(id)) failedFrom.set(id, shown.status ?? null);
      } else if (!(error instanceof EarlierChangeFailedError)) {
        failedFrom.delete(id);
      }
      throw error;
    }
  });
}

async function readAndChange(
  shown: Polish,
  request: (current: Polish) => CollectionActionRequest | null,
  untouched: boolean,
  untouchedSince: Polish | undefined,
  api: typeof API,
  ask: RemovalQuestion
): Promise<Polish> {
  let current = await api.getPolish(shown.id);
  for (let tries = 1; ; tries += 1) {
    // Tapped again after a change that seemed to fail, and it had been written: this tap is that change.
    // Not once the row shows what was written: the user then means another one.
    const open = unsettled.get(shown.id);
    const isRepeat = open && isSameShown(shown, open.before) && isSameChange(request(open.before), open.change);
    if (isRepeat && isWritten(open.change, open.before, current)) {
      unsettled.delete(shown.id);
      return current;
    }
    const status = current.status ?? null;
    if (status !== (shown.status ?? null)) {
      const isAsBeforeFailure = failedFrom.has(shown.id) && failedFrom.get(shown.id) === status;
      throw isAsBeforeFailure ? new EarlierChangeFailedError(current) : new PolishChangedError(current);
    }
    if (untouchedSince && !(isUnchanged(untouchedSince, current) && isSameShown(untouchedSince, current))) {
      throw new PolishChangedError(current);
    }
    // One whose photo was there already is not the bare polish that the add made.
    if (untouched && current.inventoryItemId && (await api.getNailPhoto(current.inventoryItemId)).photo) {
      throw new PolishChangedError(current);
    }
    const change = request(current);
    if (!change) return current;
    try {
      const written = await send(current, change, api, ask);
      // One still on its way was made from an older polish: the API refuses it now.
      unsettled.delete(shown.id);
      return written;
    } catch (error) {
      const now = changedPolish(error);
      if (!now) return settleUnanswered(error, current, change, api);
      if (tries === MAX_TRIES) throw new PolishChangedError(now);
      current = now;
    }
  }
}

async function send(current: Polish, change: CollectionActionRequest, api: typeof API, ask: RemovalQuestion): Promise<Polish> {
  const expected = expectationOf(current);
  if (change.method === "update") return api.updatePolish(current.id, { ...change.body, expected });
  const offWishlist = current.status === "wishlist" && !change.confirmed;
  const how = change.confirmed ? { confirmed: true } : { offWishlist };
  let answer;
  try {
    answer = await api.deletePolish(current.id, { ...how, expected });
  } catch (error) {
    // The API knows of what the page does not, a nail photo or a wear.
    const details = offWishlist ? detailsInTheWay(error) : null;
    if (!details) throw error;
    if (!(await ask(current, details))) return current;
    answer = await api.deletePolish(current.id, { offWishlist, confirmed: true, expected });
  }
  return answer.polish ?? optimisticPolish(current, { kind: "remove-from-wishlist" });
}

/** The polish as it is now, when the API refused the write because it is not as it was read. */
export function changedPolish(error: unknown): Polish | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const body = error.body as Partial<PolishChangedResponse> | null | undefined;
  return body?.code === "polish_changed" && body.polish ? body.polish : null;
}

/** What the API will not delete without a question; null for any other failure. */
function detailsInTheWay(error: unknown): PolishDetailKind[] | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const body = error.body as Partial<PolishHasDetailsResponse> | null | undefined;
  return body?.code === "polish_has_details" ? (body.details ?? []) : null;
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
  if (!after || isUnchanged(before, after)) {
    unsettled.set(before.id, { before, change });
    throw error;
  }
  if (landed(change, before, after)) return after;
  throw new PolishChangedError(after);
}

const isUnchanged = (before: Polish, after: Polish) =>
  after.updatedAt === before.updatedAt && (after.status ?? null) === (before.status ?? null);

const isSameShown = (shown: Polish, before: Polish) =>
  (shown.status ?? null) === (before.status ?? null) && (shown.quantity ?? 0) === (before.quantity ?? 0);

const isWritten = (change: CollectionActionRequest, before: Polish, now: Polish) =>
  !isUnchanged(before, now) && landed(change, before, now);

const isSameChange = (a: CollectionActionRequest | null, b: CollectionActionRequest) => JSON.stringify(a) === JSON.stringify(b);

function landed(change: CollectionActionRequest, before: Polish, after: Polish): boolean {
  if (change.method === "delete") {
    return before.status === "wishlist" && !change.confirmed ? after.status !== "wishlist" : !after.status;
  }
  const { status, quantity, undoArchive, triedAt } = change.body;
  // The API knows better than the request what the polish was before its archive.
  if (undoArchive) return after.status !== "archived";
  return (
    (status === undefined || after.status === status) &&
    (quantity === undefined || after.quantity === quantity) &&
    // A date is sent as a day and stored with a time.
    (triedAt === undefined || (after.triedAt ?? "").slice(0, 10) === (triedAt ?? "").slice(0, 10))
  );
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

/** What to tell the user when `changeFreshPolish` wrote nothing. */
export function notWrittenMessage(error: PolishChangedError): { title: string; description: string } {
  if (!(error instanceof EarlierChangeFailedError)) return changedElsewhereMessage(error.current);
  const label = `${error.current.brand} ${error.current.name}`;
  return error.current.status
    ? {
        title: `${label} wasn’t changed`,
        description: "The change before this one did not go through, so this one was not made. Try that one again.",
      }
    : { title: `${label} wasn’t added`, description: "The add did not go through, so there is nothing to change yet. Try adding it again." };
}

const BACK_IN: Record<Exclude<PolishStatus, "wishlist">, string> = {
  owned: "Back in your collection",
  destash: "Back in Destash",
  archived: "Back in your archive",
};

/**
 * What became of a polish whose ♡ was switched off. Null when it is on no list now, which is what was asked
 * and what the row shows, and when it stays on the wishlist. Else it is back where it was before the ♡.
 */
export function offWishlistMessage(
  now: Pick<Polish, "brand" | "name" | "status" | "quantity">
): { title: string; description: string } | null {
  if (!now.status || now.status === "wishlist") return null;
  // The count, because it can be from months ago: a collection says how many bottles it got back.
  const held = heldBottles(now);
  return {
    title: held > 0 ? `${BACK_IN[now.status]}, ${held} ${held === 1 ? "bottle" : "bottles"}` : BACK_IN[now.status],
    description: `${now.brand} ${now.name} is off your wishlist, with everything on it.`,
  };
}
