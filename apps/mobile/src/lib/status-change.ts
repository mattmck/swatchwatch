/**
 * Moving a polish between Owned, Wishlist and the rest (#1013), through the one write path
 * (`polish-write.ts`; taking one off the wishlist is `off-wishlist.ts`): when the polish is no longer what the row said, nothing is sent. An owned bottle
 * must never be moved to the wishlist by an old button.
 */
import type { Polish, PolishStatus } from "swatchwatch-shared";
import type { AddGuardChoice } from "./add-guard";
import { CountChangedError, SIGNED_OUT, type ChangePolish, type PolishWrite } from "./polish-write";
import { statusChangePatch } from "./status";
import type { StatusMove } from "./status-undo";

export type StatusChange =
  | { kind: "cancelled" }
  /** The polish is where the user wanted it, by this write (`move`, for its Undo) or already before it. */
  | { kind: "done"; polish: Polish; move: StatusMove | null }
  /** It was something else than the row said, so nothing was sent; or its bottles changed while an answer was lost. */
  | { kind: "outdated"; polish: Polish; message: string };

const statusOf = (polish: Pick<Polish, "status">): PolishStatus | null => polish.status ?? null;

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

export function createStatusChange(changePolish: ChangePolish, session: () => () => boolean) {
  /**
   * Move `shown` to `target`. `ask` is the add guard, which may choose the wishlist instead or cancel.
   * Rejects when the polish could not be read (nothing was sent) or the write failed.
   */
  return async function changeStatus(
    shown: Polish,
    target: PolishStatus,
    ask?: (id: string, target: "owned" | "wishlist") => Promise<AddGuardChoice>,
  ): Promise<StatusChange> {
    const sameSession = session();
    let to = target;
    if (ask && (target === "owned" || target === "wishlist")) {
      const choice = await ask(shown.id, target);
      if (choice === "cancel") return { kind: "cancelled" };
      if (choice === "wishlist") to = "wishlist";
      if (!sameSession()) throw new Error(SIGNED_OUT);
    }
    let written: PolishWrite;
    try {
      written = await changePolish(shown.id, (now) => {
        if (statusOf(now) === to || statusOf(now) !== statusOf(shown)) return { kind: "nothing" };
        return { kind: "write", patch: statusChangePatch(now, to) };
      });
    } catch (error) {
      if (error instanceof CountChangedError) return { kind: "outdated", polish: error.current, message: error.message };
      throw error;
    }
    const { polish, wrote, before } = written;
    if (!wrote && statusOf(polish) !== to) return { kind: "outdated", polish, message: outdatedMessage(polish) };
    return { kind: "done", polish: keepShownExtras(polish, shown), move: wrote ? { before, now: polish } : null };
  };
}

/** `rows` with what `id` is now. */
export function replaceRow(rows: readonly Polish[], id: string, next: Polish): Polish[] {
  return rows.map((row) => (row.id === id ? keepShownExtras(next, row) : row));
}
