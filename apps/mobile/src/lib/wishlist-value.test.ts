import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Polish } from "swatchwatch-shared";
import { isInventoryCacheKey } from "./api-cache";
import { slimWishlistRows, WISHLIST_VALUE_CACHE_KEY, wishlistStatsView } from "./wishlist-value";

describe("slimWishlistRows", () => {
  it("keeps only the price fields", () => {
    const rows = [{ id: "1", brand: "A", name: "B", buyPrice: 9, buyCurrency: "USD", buyPriceSeenAt: "2026-10-21T00:00:00Z" }] as unknown as Polish[];
    assert.deepEqual(slimWishlistRows(rows), [{ buyPrice: 9, buyCurrency: "USD", buyPriceSeenAt: "2026-10-21T00:00:00Z" }]);
  });

  it("is dropped with the other inventory caches", () => {
    assert.equal(isInventoryCacheKey(WISHLIST_VALUE_CACHE_KEY), true);
  });
});

it("the totals the server added up are shown like the rows'", () => {
  const listPrices = { byCurrency: [{ currency: "USD", total: 22.5, count: 2 }], unpricedCount: 1, latestSeenAt: "2026-10-21T12:00:00Z" };
  assert.equal(wishlistStatsView({ count: 3, listPrices }, "en-US").line, "3 polishes · $22.50 (2 priced) · 1 without a price");
});
