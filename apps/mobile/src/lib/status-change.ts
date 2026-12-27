/**
 * The one way to move a polish between Owned, Wishlist and the rest (#1013). A row can be older than
 * the collection: the polish was added on its own page, on another device, or while a question was
 * open. So the polish is read again right before the write, and when it is no longer what the row
 * said, nothing is sent: an owned bottle must never be moved to the wishlist by an old button.
 */
import type { Polish, PolishStatus, PolishUpdateRequest } from "swatchwatch-shared";
import type { AddGuardChoice } from "./add-guard";
import { outcomeUnknown } from "./collection-writes";
import { statusChangePatch } from "./status";

/** `null`: off every list (what "Remove from wishlist" does). */
export type StatusTarget = PolishStatus | null;

export type StatusChange =
  | { kind: "cancelled" }
  /** The polish is where the user wanted it, by this write or already before it. */
  | { kind: "done"; polish: Polish }
  /** It was something else than the row said, so nothing was sent. `message` says what it is now. */
  | { kind: "outdated"; polish: Polish; message: string };

export interface StatusChangeApi {
  read: (id: string) => Promise<Polish>;
  write: (id: string, patch: PolishUpdateRequest) => Promise<Polish>;
  remove: (id: string) => Promise<unknown>;
  /** Taken at the start; false once someone else may be signed in, whose collection this is not about. */
  session: () => () => boolean;
}

export const SIGNED_OUT = "You were signed out, so nothing was changed.";

const statusOf = (polish: Pick<Polish, "status">): StatusTarget => polish.status ?? null;

const PLACES: Record<PolishStatus, string> = {
  owned: "is already in your collection",
  wishlist: "is on your wishlist now",
  destash: "is marked for destash now",
  archived: "is archived now",
};

/** Where a polish is now, after its name: "is archived now". */
export function placeNow(status: PolishStatus | null | undefined): string {
  return status ? PLACES[status] : "isn't in your collection or on your wishlist any more";
}

export function outdatedMessage(polish: Pick<Polish, "name" | "status">): string {
  return `${polish.name} ${placeNow(polish.status)}, so nothing was changed.`;
}

/** The answer to a write leaves out the store link, the photos and the distance of a color search: keep what was shown. */
export function keepShownExtras(updated: Polish, shown: Polish): Polish {
  return {
    ...updated,
    swatchImageUrl: updated.swatchImageUrl ?? shown.swatchImageUrl,
    sourceImageUrls: updated.sourceImageUrls ?? shown.sourceImageUrls,
    buyUrl: updated.buyUrl ?? shown.buyUrl,
    buyPrice: updated.buyPrice ?? shown.buyPrice,
    buyCurrency: updated.buyCurrency ?? shown.buyCurrency,
    buyPriceSeenAt: updated.buyPriceSeenAt ?? shown.buyPriceSeenAt,
    colorDistance: updated.colorDistance ?? shown.colorDistance,
  };
}

export function createStatusChange(api: StatusChangeApi) {
  /**
   * Move `shown` to `target`. `ask` is the add guard, which may choose the wishlist instead or cancel.
   * Rejects when the polish could not be read (nothing was sent) or the write failed.
   */
  return async function changeStatus(
    shown: Polish,
    target: StatusTarget,
    ask?: (id: string, target: "owned" | "wishlist") => Promise<AddGuardChoice>,
  ): Promise<StatusChange> {
    const sameSession = api.session();
    let to = target;
    if (ask && (target === "owned" || target === "wishlist")) {
      const choice = await ask(shown.id, target);
      if (choice === "cancel") return { kind: "cancelled" };
      if (choice === "wishlist") to = "wishlist";
    }
    const now = await api.read(shown.id);
    if (!sameSession()) throw new Error(SIGNED_OUT);
    if (statusOf(now) === to) return { kind: "done", polish: now };
    if (statusOf(now) !== statusOf(shown)) return { kind: "outdated", polish: now, message: outdatedMessage(now) };
    try {
      if (to === null) {
        await api.remove(now.id);
        return { kind: "done", polish: await api.read(now.id).catch(() => ({ ...now, status: null })) };
      }
      return { kind: "done", polish: keepShownExtras(await api.write(now.id, statusChangePatch(now, to)), now) };
    } catch (error) {
      // No answer: it may have worked, and then saying that it failed would be wrong.
      const after = outcomeUnknown(error) ? await api.read(now.id).catch(() => null) : null;
      if (after && statusOf(after) === to) return { kind: "done", polish: after };
      throw error;
    }
  };
}

/** `rows` with what `id` is now. */
export function replaceRow(rows: readonly Polish[], id: string, next: Polish): Polish[] {
  return rows.map((row) => (row.id === id ? keepShownExtras(next, row) : row));
}
