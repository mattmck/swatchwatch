import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { CollectionStatsResponse } from "swatchwatch-shared";
import {
  barPercent,
  formatMonthShort,
  formatMonthYear,
  nothingBought,
  resolveCurrencyKey,
  untriedLine,
} from "./insights";

function stats(overrides: Partial<CollectionStatsResponse> = {}): CollectionStatsResponse {
  return {
    generatedAt: "2026-10-23T00:00:00.000Z",
    totals: { byStatus: { owned: 0, wishlist: 0, destash: 0, archived: 0 }, total: 0 },
    untried: { owned: 0, untried: 0, percent: null },
    wornVsWaiting: { worn: 0, waiting: 0 },
    spend: { currencies: [], months: [], pricedCount: 0, unpricedCount: 0 },
    mostWorn: [],
    costPerWear: { currencies: [], pricedUnwornCount: 0 },
    wishlist: { count: 0, listPrices: { byCurrency: [], unpricedCount: 0, latestSeenAt: null } },
    ...overrides,
  };
}

describe("currency groups", () => {
  it("keeps a selected currency only while it exists", () => {
    assert.equal(resolveCurrencyKey(["USD", "EUR"], "EUR"), "EUR");
    assert.equal(resolveCurrencyKey(["USD", "EUR"], "GBP"), "USD");
    assert.equal(resolveCurrencyKey(["USD"], null), "USD");
    assert.equal(resolveCurrencyKey([], null), "");
  });
});

describe("barPercent", () => {
  it("keeps small non-zero values visible on a phone, and zero at zero", () => {
    assert.equal(barPercent(1, 1000), 2);
    assert.equal(barPercent(0, 100), 0);
    assert.equal(barPercent(50, 200), 25);
  });
});

describe("dates", () => {
  it("formats months", () => {
    assert.equal(formatMonthShort("2026-10", "en-US"), "Oct");
    assert.equal(formatMonthShort("2026-01", "en-US"), "Jan");
    assert.equal(formatMonthShort("bad"), "bad");
    assert.equal(formatMonthShort("2026-13"), "2026-13");
    assert.equal(formatMonthYear("2026-03", "en-US"), "Mar 2026");
    assert.equal(formatMonthYear("bad"), "bad");
  });
});

describe("misc", () => {
  it("detects a collection with nothing bought (wishlist only)", () => {
    assert.equal(nothingBought(stats()), true);
    assert.equal(
      nothingBought(stats({ totals: { byStatus: { owned: 0, wishlist: 4, destash: 0, archived: 0 }, total: 4 } })),
      true,
    );
    assert.equal(
      nothingBought(stats({ totals: { byStatus: { owned: 0, wishlist: 0, destash: 0, archived: 1 }, total: 1 } })),
      false,
    );
  });
});

describe("untriedLine", () => {
  it("names what it counts, in whole percent and the right number", () => {
    assert.equal(untriedLine({ untried: { owned: 3, untried: 3, percent: 100 } }), "3 of 3 color polishes untried (100%)");
    assert.equal(untriedLine({ untried: { owned: 7, untried: 3, percent: 42.9 } }), "3 of 7 color polishes untried (43%)");
    assert.equal(untriedLine({ untried: { owned: 1, untried: 0, percent: 0 } }), "0 of 1 color polish untried (0%)");
    assert.equal(untriedLine({ untried: { owned: 0, untried: 0, percent: null } }), null);
  });
});
