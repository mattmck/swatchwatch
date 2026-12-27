import type { Polish, PolishStatus } from "swatchwatch-shared";
import { deletePolish, getNailPhoto, getPolish, updatePolish } from "./api";
import { optimisticPolish, type CollectionActionRequest } from "./collection-actions";

/**
 * Changing a polish from a list that may be out of date (#1016). A list stays open while the polish
 * is added in another tab or on another device. Its old ♡ would then move an owned polish to the
 * wishlist, its Add would set the bottle count back to one, and its + would count from the old number.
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

/**
 * Reads the polish as it is now, and sends what `request` makes of that. Throws `PolishChangedError`
 * when its status is not the one in `shown`: the button that was tapped belongs to another state.
 * Another bottle count is no reason to stop, because the request is made from the current one.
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
  const current = await api.getPolish(shown.id);
  if (
    (current.status ?? null) !== (shown.status ?? null) ||
    (untouched && ((current.quantity ?? 0) !== (shown.quantity ?? 0) || current.updatedAt !== shown.updatedAt))
  ) {
    throw new PolishChangedError(current);
  }
  // A photo is stored apart from the polish, so the check above does not see it.
  if (untouched && current.inventoryItemId && (await api.getNailPhoto(current.inventoryItemId)).photo) {
    throw new PolishChangedError(current);
  }
  const change = request(current);
  if (!change) return current;
  if (change.method === "update") return api.updatePolish(shown.id, change.body);
  await api.deletePolish(shown.id);
  return optimisticPolish(current, { kind: "remove-from-wishlist" });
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
