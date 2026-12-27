import type { ArchiveReason, Polish, PolishStatus, PolishUpdateRequest } from "swatchwatch-shared";
import { countsForWear, isUntriedInventory } from "swatchwatch-shared";

/** Display labels for inventory statuses (issue #261). */
export const POLISH_STATUS_LABELS: Record<PolishStatus, string> = {
  owned: "Owned",
  wishlist: "Wishlist",
  destash: "Destash",
  archived: "Archived",
};

/** Statuses in display order (mirrors `POLISH_STATUSES` in swatchwatch-shared). */
export const POLISH_STATUS_OPTIONS: PolishStatus[] = ["owned", "wishlist", "destash", "archived"];

/** True when the polish is in the user's collection. Ownership comes from `status`, never `quantity`. */
export function isOwnedPolish(polish: Pick<Polish, "status">): boolean {
  return polish.status === "owned";
}

/**
 * The PUT body for a quantity-control click (`delta` = +1 / -1).
 *
 * - Adding a polish that is not owned (catalog row, wishlist, destash, archived) makes it
 *   `owned` with at least one bottle.
 * - Decrementing an owned polish to zero bottles archives it (decision D5c): running out is
 *   not wanting it again. The API records the reason (`used_up` unless the toast says
 *   otherwise); moving to the wishlist is a deliberate Rebuy, never automatic.
 */
export function quantityChangeUpdate(
  polish: Pick<Polish, "status" | "quantity">,
  delta: number
): { quantity: number; status: PolishStatus } {
  const current = Math.max(0, polish.quantity ?? 0);
  if (!isOwnedPolish(polish)) {
    return delta > 0
      ? { quantity: Math.max(1, current), status: "owned" }
      : { quantity: current, status: polish.status ?? "wishlist" };
  }
  const quantity = Math.max(0, current + delta);
  return quantity > 0 ? { quantity, status: "owned" } : { quantity: 0, status: "archived" };
}

/** True when an update takes an owned polish to `archived` (show the archive toast). */
export function isArchivingChange(
  before: Pick<Polish, "status">,
  after: Pick<PolishUpdateRequest, "status">
): boolean {
  return isOwnedPolish(before) && after.status === "archived";
}

/**
 * Status the edit form saves: an owned polish saved with 0 bottles is archived (D5c), the same
 * as the − button. Any other combination keeps the chosen status.
 */
export function formStatusForSave(status: PolishStatus, quantity: number): PolishStatus {
  return status === "owned" && quantity <= 0 ? "archived" : status;
}

/** PUT body recording why an archived polish left the collection (the toast's reason buttons). */
export function archiveReasonUpdate(reason: ArchiveReason): PolishUpdateRequest {
  return { status: "archived", archiveReason: reason };
}

/** PUT body for the archive toast's Undo: back to owned with one bottle, reason removed. */
export function undoArchiveUpdate(): PolishUpdateRequest {
  return { status: "owned", quantity: 1, undoArchive: true };
}

/** True when the polish can be rebought (moved to the wishlist on purpose). */
export function canRebuy(polish: Pick<Polish, "status">): boolean {
  return polish.status === "archived";
}

/** PUT body for Rebuy on an archived polish: the only path from archived to the wishlist. */
export function rebuyUpdate(): PolishUpdateRequest {
  return { status: "wishlist" };
}

/** Format a purchase price for display, e.g. `$12.50` (null when no price is recorded). */
export function formatPurchasePrice(
  price: number | null | undefined,
  currency: string | null | undefined
): string | null {
  if (price === null || price === undefined || !Number.isFinite(price)) return null;
  if (currency && /^[A-Z]{3}$/.test(currency)) {
    try {
      return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(price);
    } catch {
      // Unknown ISO code: fall through to the plain format.
    }
  }
  return `${price.toFixed(2)}${currency ? ` ${currency}` : ""}`;
}

/** What the `collection.summary` telemetry event reports (issue #262). */
export interface CollectionSummary {
  /** Owned polishes (`status === "owned"`), base coats and the like included. */
  owned: number;
  /** Owned color polishes and toppers never tried (`isUntriedInventory`). */
  untried: number;
  /** Their share of the owned color polishes and toppers, a whole percent; null when there are none. */
  untriedPercent: number | null;
  /** Wishlist polishes (`status === "wishlist"`), from the API list `total`. */
  wishlist: number;
}

/**
 * The summary of the owned rows the dashboard already loads and the wishlist's size. The numbers on
 * screen come from the collection stats instead; both go by `isUntriedInventory`. Rows that are not
 * owned are ignored, so a stale or mixed list cannot skew the percentage.
 */
export function summarizeCollection(
  ownedRows: ReadonlyArray<Pick<Polish, "status" | "triedAt" | "productCategory">>,
  wishlistTotal: number
): CollectionSummary {
  let owned = 0;
  let wearable = 0;
  let untried = 0;
  for (const row of ownedRows) {
    if (row.status !== "owned") continue;
    owned += 1;
    if (countsForWear(row.productCategory)) wearable += 1;
    if (isUntriedInventory(row)) untried += 1;
  }
  return {
    owned,
    untried,
    untriedPercent: wearable > 0 ? Math.round((untried / wearable) * 100) : null,
    wishlist: Math.max(0, Math.floor(Number.isFinite(wishlistTotal) ? wishlistTotal : 0)),
  };
}

/** The average of the ratings given, and how many there are. Unrated polishes do not count as 0. */
export function averageRating(
  rows: ReadonlyArray<Pick<Polish, "rating">>
): { average: number; count: number } | null {
  const ratings = rows.map((row) => row.rating).filter((rating): rating is number => Boolean(rating));
  if (ratings.length === 0) return null;
  return { average: ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length, count: ratings.length };
}
