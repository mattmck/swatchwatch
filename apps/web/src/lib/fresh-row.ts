import type { Polish, PolishStatus } from "swatchwatch-shared";
import { deletePolish, getPolish, updatePolish } from "./api";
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

const API = { getPolish, updatePolish, deletePolish };

/**
 * Reads the polish as it is now, and sends what `request` makes of that. Throws `PolishChangedError`
 * when its status is not the one in `shown`: the button that was tapped belongs to another state.
 * Another bottle count is no reason to stop, because the request is made from the current one, unless
 * `sameCount` asks for it.
 */
export async function changeFreshPolish(
  shown: Polish,
  request: (current: Polish) => CollectionActionRequest | null,
  { sameCount = false, api = API }: { sameCount?: boolean; api?: typeof API } = {}
): Promise<Polish> {
  const current = await api.getPolish(shown.id);
  if (
    (current.status ?? null) !== (shown.status ?? null) ||
    (sameCount && (current.quantity ?? 0) !== (shown.quantity ?? 0))
  ) {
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

/** What to tell the user when a list was out of date and nothing was written. */
export function changedElsewhereMessage(current: Pick<Polish, "brand" | "name" | "status">): {
  title: string;
  description: string;
} {
  const now = current.status ? STATUS_NOW[current.status] : "is no longer in your collection or on your wishlist";
  return {
    title: `${current.brand} ${current.name} ${now}`,
    description: "It was changed somewhere else, so nothing was changed here.",
  };
}
