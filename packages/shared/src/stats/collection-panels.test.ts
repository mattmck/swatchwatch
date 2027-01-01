import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { CollectionStatsResponse } from "../types/stats";
import {
  barPercent,
  currencyKey,
  currencyLabel,
  findCostPerWear,
  findSpend,
  formatMoney,
  formatMonthOf,
  formatWornDate,
  polishCount,
  sharePercent,
  statsCurrencies,
  statsDisplayHex,
} from "./collection-panels";

function stats(overrides: Partial<CollectionStatsResponse> = {}): CollectionStatsResponse {
  return {
    generatedAt: "2026-10-17T12:00:00.000Z",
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

const spendGroup = (currency: string | null) => ({
  currency,
  total: 10,
  itemCount: 1,
  byBrand: [],
  byMonth: [],
});
const cpwGroup = (currency: string | null) => ({
  currency,
  wornCount: 1,
  pricedUnwornCount: 0,
  best: [],
  worst: [],
});

describe("currency helpers", () => {
  it("keys and labels the no-currency group", () => {
    assert.equal(currencyKey(null), "");
    assert.equal(currencyKey("USD"), "USD");
    assert.equal(currencyLabel(null), "No currency");
    assert.equal(currencyLabel("EUR"), "EUR");
  });

  it("lists spend currencies first, then cost-per-wear-only ones, without duplicates", () => {
    const s = stats({
      spend: { currencies: [spendGroup("USD"), spendGroup(null)], months: [], pricedCount: 2, unpricedCount: 0 },
      costPerWear: { currencies: [cpwGroup("GBP"), cpwGroup("USD")], pricedUnwornCount: 0 },
    });
    assert.deepEqual(statsCurrencies(s), ["USD", null, "GBP"]);
    assert.equal(findSpend(s, "")?.currency, null);
    assert.equal(findSpend(s, "GBP"), undefined);
    assert.equal(findCostPerWear(s, "GBP")?.currency, "GBP");
  });
});

describe("formatMoney", () => {
  it("formats an ISO currency with its symbol", () => {
    assert.equal(formatMoney(12.5, "USD", "en-US"), "$12.50");
    assert.equal(formatMoney(1234, "EUR", "en-US"), "€1,234.00");
  });

  it("prints a price without a currency as a plain amount", () => {
    assert.equal(formatMoney(12.5, null), "12.50");
  });

  it("falls back to amount + code for a code that is not ISO-shaped", () => {
    assert.equal(formatMoney(3, "usd"), "3.00 usd");
  });

  it("shows a dash for a non-finite amount", () => {
    assert.equal(formatMoney(Number.NaN, "USD"), "—");
  });
});

describe("bars and shares", () => {
  it("scales bars in exact proportion to the largest", () => {
    assert.equal(barPercent(50, 100), 50);
    assert.equal(barPercent(100, 100), 100);
    assert.equal(barPercent(1, 1000), 0.1);
    assert.equal(barPercent(0, 100), 0);
    assert.equal(barPercent(5, 0), 0);
  });

  it("can keep a small value visible, and never draws past the end", () => {
    assert.equal(barPercent(1, 1000, 2), 2);
    assert.equal(barPercent(0, 100, 2), 0);
    assert.equal(barPercent(Number.NaN, 10, 2), 0);
    assert.equal(barPercent(300, 200), 100);
  });

  it("computes shares", () => {
    assert.equal(sharePercent(2, 3), 67);
    assert.equal(sharePercent(1, 0), null);
  });
});

describe("words", () => {
  it("writes months, and leaves what is no month as it is", () => {
    assert.equal(formatMonthOf("2026-01", undefined, "en-US"), "Jan");
    assert.equal(formatMonthOf("2026-12", { month: "long", year: "numeric" }, "en-US"), "December 2026");
    assert.equal(formatMonthOf("2026-03", { month: "short", year: "numeric" }, "en-GB"), "Mar 2026");
    for (const bad of ["bad", "2026-13", "2026-00", ""]) assert.equal(formatMonthOf(bad), bad);
  });

  it("writes wear dates in UTC", () => {
    assert.equal(formatWornDate("2026-10-10T00:00:00.000Z", "en-US"), "Oct 10, 2026");
    assert.equal(formatWornDate("2026-10-10T00:00:00.000Z", "en-GB"), "10 Oct 2026");
    assert.equal(formatWornDate(null), "—");
    assert.equal(formatWornDate("nope"), "—");
  });

  it("counts polishes", () => {
    assert.deepEqual([polishCount(1), polishCount(0), polishCount(6394, "en-US")], ["1 polish", "0 polishes", "6,394 polishes"]);
  });

  it("picks the display hex vendor > detected > name", () => {
    assert.equal(statsDisplayHex({ vendorHex: "#111111", detectedHex: "#222222", nameHex: null }), "#111111");
    assert.equal(statsDisplayHex({ vendorHex: null, detectedHex: null, nameHex: "#333333" }), "#333333");
    assert.equal(statsDisplayHex({ vendorHex: null, detectedHex: null, nameHex: null }), undefined);
  });
});
