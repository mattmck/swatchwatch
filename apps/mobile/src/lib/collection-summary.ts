import { countsForWear, isUntriedInventory, type Polish } from "swatchwatch-shared";

export interface CollectionSummary {
  owned: number;
  /** Owned color polishes and toppers never tried (`isUntriedInventory`, #1003). */
  untried: number;
  /** Their share of the owned color polishes and toppers, 0–100; null when none is owned. */
  untriedPercent: number | null;
  wishlist: number;
}

/**
 * Home counts (web: `summarizeCollection`): built from the owned rows already loaded for
 * "Pick for me" and the wishlist `total` of a one-row `status=wishlist` request. Rows that
 * are not owned are ignored. `owned` is every owned row; untried and its share are about color
 * polishes and toppers only, as on Insights.
 */
export function summarizeCollection(ownedRows: readonly Pick<Polish, "status" | "triedAt" | "productCategory">[], wishlistTotal: number): CollectionSummary {
  const owned = ownedRows.filter((row) => row.status === "owned");
  const wearable = owned.filter((row) => countsForWear(row.productCategory)).length;
  const untried = owned.filter(isUntriedInventory).length;
  return {
    owned: owned.length,
    untried,
    untriedPercent: wearable > 0 ? Math.round((untried / wearable) * 100) : null,
    wishlist: Math.max(0, Math.floor(Number.isFinite(wishlistTotal) ? wishlistTotal : 0)),
  };
}
