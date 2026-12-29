import {
  conflictBody,
  createTurns,
  hasLanded,
  isPolishUnchanged,
  outcomeUnknown,
  statusNotUndoneText,
  writeFromWhatIsThere,
  type Polish,
  type PolishExpectation,
  type PolishHasDetailsResponse,
  type PolishStatus,
  type PolishUpdateRequest,
  type SentPolishChange,
} from "swatchwatch-shared";
import { askBeforeRemoval, type RemovalQuestion } from "./removal-question";
import { deletePolish, getPolish, updatePolish } from "./api";
import { optimisticPolish, type CollectionActionRequest } from "./collection-actions";

/**
 * Changing a polish from a page that may be out of date (#1016, #1039, #1071). A list stays open while the polish
 * is added in another tab or on another device. Its old ♡ would then move an owned polish to the
 * wishlist, its Add would set the bottle count back to one, and its + would count from the old number.
 *
 * Every status or bottle count the web writes from a row goes through here; Rapid Add's saves are named and
 * counted on the server instead, and the edit form sends what was typed (`saveEditedStatus`). The polish is read first, and
 * what was read is sent along as a condition: the API writes only while it still holds. That loop is shared with
 * the Expo app (`packages/shared/src/inventory/polish-write.ts`); what makes a change void is decided here.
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

/** Changes of one polish, one after another. */
const inTurn = createTurns();

/**
 * The last change of a polish that got no answer, and could not be looked up: it may have been written.
 * `saidYes`: the user had agreed to lose their own details with it.
 */
const unsettled = new Map<string, { before: Polish; change: CollectionActionRequest; saidYes: boolean }>();

/** Polishes given back by a change that took the user's own details, after they said yes to that. */
const deletedForGood = new WeakSet<Polish>();

/** The change that gave back this polish deleted the user's own details, so it has no Undo. */
export const isDeletedForGood = (polish: Polish): boolean => deletedForGood.has(polish);

const API = { getPolish, updatePolish, deletePolish };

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
 * `untouchedSince` is for an Undo, and for a removal the user said yes to: the polish as the change left it, or as
 * it was when they were asked. When anything about it was changed since (a note, a bottle, its nail photo) it
 * stops, because neither is about that.
 */
export function changeFreshPolish(
  shown: Polish,
  request: (current: Polish) => CollectionActionRequest | null,
  {
    untouchedSince,
    api = API,
    ask = askBeforeRemoval,
  }: { untouchedSince?: Polish; api?: typeof API; ask?: RemovalQuestion } = {}
): Promise<Polish> {
  const { id } = shown;
  return inTurn(id, async () => {
    try {
      const now = await readAndChange(shown, request, untouchedSince, api, ask);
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

/** A change of a polish, with what the message about it needs for its Undo (`showStatusToast`). */
export interface UndoableChange {
  /** The polish as it was read right before the write, which a row need not show. */
  before: Polish;
  /** The polish as it is now. */
  polish: Polish;
  /** False when something of the user's own was deleted for good (`isDeletedForGood`). */
  canUndo: boolean;
}

/** `changeFreshPolish` for a change that may move the polish to another status: hand the answer to `showStatusToast`. */
export async function changeWithUndo(
  shown: Polish,
  request: (current: Polish) => CollectionActionRequest | null,
  options: { untouchedSince?: Polish; api?: typeof API; ask?: RemovalQuestion } = {}
): Promise<UndoableChange> {
  let before = shown;
  const polish = await changeFreshPolish(
    shown,
    (now) => {
      before = now;
      return request(now);
    },
    options
  );
  return { before, polish, canUndo: !isDeletedForGood(polish) };
}

/**
 * A save of the edit form that sets the status. What was typed is sent whatever the polish is by now, so nothing makes
 * it void; the read before it is for the message and its Undo, which must know the polish right before the write.
 * `lost` holds that one over from a save that got no answer: sent again, the polish can have moved already.
 */
export function saveEditedStatus(
  id: string,
  body: PolishUpdateRequest,
  lost: { before?: Polish },
  api: Pick<typeof API, "getPolish" | "updatePolish"> = API
): Promise<UndoableChange> {
  return inTurn(id, async () => {
    const { before, polish } = await writeFromWhatIsThere(await api.getPolish(id), {
      decide: () => body,
      send: (now, change, expected) => api.updatePolish(now.id, { ...change, expected }),
      failed: (error, now) => {
        if (outcomeUnknown(error) && now.status !== body.status) lost.before = now;
        throw error;
      },
      keepsChanging: (now) => new PolishChangedError(now),
    });
    // The lost one arrived when the polish has the status and the count that it sent, as in `hasLanded`. Another count
    // is somebody else's, and then this save moved nothing.
    const hadArrived = before.status === body.status && before.quantity === body.quantity;
    const from = lost.before && hadArrived ? lost.before : before;
    // The Undo of an add takes the polish off the list, and here with what was just typed on it. The same for a name
    // that made it another polish.
    return { before: from, polish, canUndo: Boolean(from.status) && polish.id === before.id };
  });
}

async function readAndChange(
  shown: Polish,
  request: (current: Polish) => CollectionActionRequest | null,
  untouchedSince: Polish | undefined,
  api: typeof API,
  ask: RemovalQuestion
): Promise<Polish> {
  /** The user agreed to lose their own details with the write sent last. */
  let saidYes = false;
  /** Null: nothing to send. Throws when the button that was tapped belongs to another state. */
  async function decide(current: Polish): Promise<CollectionActionRequest | null> {
    // Tapped again after a change that seemed to fail, and it had been written: this tap is that change.
    // Not once the row shows what was written: the user then means another one.
    const open = unsettled.get(shown.id);
    const isRepeat = open && isSameShown(shown, open.before) && isSameChange(request(open.before), open.change);
    if (isRepeat && hasLanded(sentChange(open.change, open.before), open.before, current)) {
      unsettled.delete(shown.id);
      saidYes = open.saidYes;
      return null;
    }
    const status = current.status ?? null;
    if (status !== (shown.status ?? null)) {
      const isAsBeforeFailure = failedFrom.has(shown.id) && failedFrom.get(shown.id) === status;
      throw isAsBeforeFailure ? new EarlierChangeFailedError(current) : new PolishChangedError(current);
    }
    if (untouchedSince && !isPolishUnchanged(untouchedSince, current)) {
      throw new PolishChangedError(current);
    }
    return request(current);
  }

  const { polish } = await writeFromWhatIsThere(await api.getPolish(shown.id), {
    decide,
    async send(current, change, expected) {
      saidYes = false;
      const written = await send(current, change, expected, api, async (now, details) => (saidYes = await ask(now, details)));
      // One still on its way was made from an older polish: the API refuses it now.
      unsettled.delete(shown.id);
      return written;
    },
    failed: (error, current, change) => settleUnanswered(error, current, change, saidYes, api),
    keepsChanging: (now) => new PolishChangedError(now),
  });
  // One that went back to where it was before the ♡ lost nothing.
  if (saidYes && !polish.status) deletedForGood.add(polish);
  return polish;
}

async function send(
  current: Polish,
  change: CollectionActionRequest,
  expected: PolishExpectation,
  api: typeof API,
  ask: RemovalQuestion
): Promise<Polish> {
  if (change.method === "update") return api.updatePolish(current.id, { ...change.body, expected });
  const offWishlist = current.status === "wishlist" && !change.confirmed;
  const how = change.confirmed ? { confirmed: true } : { offWishlist };
  let answer;
  try {
    answer = await api.deletePolish(current.id, { ...how, expected });
  } catch (error) {
    // The API knows of what the page does not, a nail photo or a wear.
    const refused = offWishlist ? conflictBody<PolishHasDetailsResponse>(error, "polish_has_details") : null;
    if (!refused) throw error;
    if (!(await ask(current, refused.details ?? []))) return current;
    answer = await api.deletePolish(current.id, { offWishlist, confirmed: true, expected });
  }
  return answer.polish ?? optimisticPolish(current, { kind: "remove-from-wishlist" });
}

/**
 * The write failed. With an answer it was refused, and that is the end of it. Without one it may have been
 * written all the same, and "wasn't changed" would be false: look again.
 */
async function settleUnanswered(
  error: unknown,
  before: Polish,
  change: CollectionActionRequest,
  saidYes: boolean,
  api: typeof API
): Promise<Polish> {
  if (!outcomeUnknown(error)) throw error;
  const after = await api.getPolish(before.id).catch(() => null);
  if (!after || isPolishUnchanged(before, after)) {
    unsettled.set(before.id, { before, change, saidYes });
    throw error;
  }
  if (hasLanded(sentChange(change, before), before, after)) return after;
  throw new PolishChangedError(after);
}

const isSameShown = (shown: Polish, before: Polish) =>
  (shown.status ?? null) === (before.status ?? null) && (shown.quantity ?? 0) === (before.quantity ?? 0);

const isSameChange = (a: CollectionActionRequest | null, b: CollectionActionRequest) => JSON.stringify(a) === JSON.stringify(b);

const sentChange = (change: CollectionActionRequest, before: Polish): SentPolishChange =>
  change.method === "update"
    ? { kind: "update", patch: change.body }
    : { kind: before.status === "wishlist" && !change.confirmed ? "off-wishlist" : "remove" };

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

/**
 * What to tell the user when an Undo wrote nothing. `left` is the polish as the change to be undone left it: with
 * the same status now, something else about it was changed since.
 */
export function notUndoneMessage(error: PolishChangedError, left: Pick<Polish, "status">): { title: string; description: string } {
  const isStillThere = (error.current.status ?? null) === (left.status ?? null);
  return isStillThere && !(error instanceof EarlierChangeFailedError) ? statusNotUndoneText(error.current) : notWrittenMessage(error);
}
