import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { CollectionStatsResponse, Polish } from "swatchwatch-shared";
import {
  barPercent,
  countPolishes,
  currencyKey,
  currencyLabel,
  currencyOptions,
  findCostPerWear,
  findSpend,
  formatMoney,
  formatMonthLong,
  formatMonthShort,
  formatWornDate,
  isEmptyCollection,
  labelledMonths,
  logManiHref,
  polishToLog,
  ringArc,
  sharePercent,
  statsLayout,
  untriedNote,
  untriedSummary,
} from "./collection-stats";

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
    assert.deepEqual(currencyOptions(s), ["USD", null, "GBP"]);
    assert.equal(findSpend(s, "")?.currency, null);
    assert.equal(findSpend(s, "GBP"), undefined);
    assert.equal(findCostPerWear(s, "GBP")?.currency, "GBP");
  });

  it("formats money per currency and never mixes them", () => {
    assert.match(formatMoney(12.5, "USD"), /12\.50/);
    assert.match(formatMoney(12.5, "EUR"), /12\.50/);
    assert.notEqual(formatMoney(12.5, "USD"), formatMoney(12.5, "EUR"));
    assert.equal(formatMoney(3, null), "3.00");
  });
});

describe("chart geometry", () => {
  it("scales bars in exact proportion to the largest", () => {
    assert.equal(barPercent(50, 100), 50);
    assert.equal(barPercent(100, 100), 100);
    assert.equal(barPercent(1, 1000), 0.1);
    assert.equal(barPercent(0, 100), 0);
    assert.equal(barPercent(5, 0), 0);
  });

  it("computes ring arcs and clamps them", () => {
    const half = ringArc(1, 2, 10);
    assert.ok(Math.abs(half.filled - Math.PI * 10) < 1e-9);
    assert.ok(Math.abs(half.filled + half.gap - half.circumference) < 1e-9);
    assert.equal(ringArc(0, 0, 10).filled, 0);
    assert.equal(ringArc(5, 2, 10).gap, 0);
  });

  it("labels the largest month, and the latest one with spend when its label touches nothing", () => {
    const months = (...totals: number[]) => totals.map((total, i) => ({ month: `2026-0${i + 1}`, total }));
    assert.deepEqual([...labelledMonths(months(0, 30, 5, 0, 5, 0))], ["2026-02", "2026-05"]);
    assert.deepEqual([...labelledMonths(months(0, 30, 5, 5, 0))], ["2026-02"]);
    assert.deepEqual([...labelledMonths(months(5, 0, 0, 0, 30))], ["2026-05"]);
    // A taller bar one or two columns before the latest one is where its amount would be printed.
    assert.deepEqual([...labelledMonths(months(100, 0, 0, 0, 80, 10))], ["2026-01"]);
    assert.deepEqual([...labelledMonths(months(100, 0, 0, 80, 0, 10))], ["2026-01"]);
    assert.deepEqual([...labelledMonths(months(100, 0, 80, 0, 0, 10))], ["2026-01", "2026-06"]);
    assert.deepEqual([...labelledMonths(months(100, 0, 0, 0, 10, 80))], ["2026-01", "2026-06"]);
    assert.equal(labelledMonths([{ month: "2026-10", total: 0 }]).size, 0);
  });
});

describe("formatting", () => {
  it("formats months in UTC", () => {
    assert.equal(formatMonthShort("2026-01"), "Jan");
    assert.equal(formatMonthLong("2026-12"), "December 2026");
    assert.equal(formatMonthShort("bad"), "bad");
  });

  it("formats wear dates in UTC", () => {
    assert.equal(formatWornDate("2026-10-10T00:00:00.000Z"), "Oct 10, 2026");
    assert.equal(formatWornDate(null), "—");
    assert.equal(formatWornDate("nope"), "—");
  });

  it("computes shares", () => {
    assert.equal(sharePercent(2, 3), 67);
    assert.equal(sharePercent(0, 0), null);
  });

  it("detects an empty collection", () => {
    assert.equal(isEmptyCollection(stats()), true);
    assert.equal(
      isEmptyCollection(stats({ totals: { byStatus: { owned: 1, wishlist: 0, destash: 0, archived: 0 }, total: 1 } })),
      false
    );
  });
});

describe("untriedSummary", () => {
  it("says the share and what it is a share of", () => {
    const of = (owned: number, untried: number) => untriedSummary(stats({ untried: { owned, untried, percent: null } }));
    assert.deepEqual(of(3, 2), { percent: "67%", detail: "2 of 3 color polishes never tried" });
    assert.deepEqual(of(1, 0), { percent: "0%", detail: "0 of 1 color polish never tried" });
    assert.equal(of(0, 0), null);
  });

  it("counts polishes in words", () => {
    assert.equal(countPolishes(1), "1 polish");
    assert.equal(countPolishes(0), "0 polishes");
  });
});

describe("untriedNote", () => {
  const of = (untried: number, waiting: number) =>
    untriedNote(stats({ untried: { owned: 20, untried, percent: null }, wornVsWaiting: { worn: 20 - waiting, waiting } }));
  it("explains why waiting and untried differ, and says nothing when they agree", () => {
    assert.equal(of(15, 15), null);
    assert.match(of(13, 15)!, /undoing a mani leaves its polishes tried.*Mark as untried/);
    assert.match(of(15, 13)!, /in your mani log are marked as untried/);
  });
});

describe("statsLayout", () => {
  const color = { owned: 5, untried: 5, percent: 100 };
  const worn = { mostWorn: [{}] as CollectionStatsResponse["mostWorn"] };
  const priced = { spend: { ...stats().spend, currencies: [spendGroup("USD")] } };
  const on = { maniLog: true };

  it("a new user gets the worn ring and one list of steps, not five panels", () => {
    assert.deepEqual(statsLayout(stats({ untried: color }), on), {
      spend: false, worn: true, mostWorn: false, costPerWear: false, steps: ["price", "mani"],
    });
  });

  it("each step goes once it is done", () => {
    assert.deepEqual(statsLayout(stats({ untried: color, ...priced }), on).steps, ["mani"]);
    assert.deepEqual(statsLayout(stats({ untried: color, ...worn }), on).steps, ["price"]);
    assert.deepEqual(statsLayout(stats({ untried: color, ...priced, ...worn }), on), {
      spend: true, worn: true, mostWorn: true, costPerWear: true, steps: [],
    });
  });

  it("without a color polish there is nothing to wear yet; with the mani log off nothing about it", () => {
    assert.deepEqual(statsLayout(stats(priced), on).steps, ["polish"]);
    assert.deepEqual(statsLayout(stats({ untried: color, ...worn }), { maniLog: false }), {
      spend: false, worn: false, mostWorn: false, costPerWear: false, steps: ["price"],
    });
  });
});

describe("polishToLog", () => {
  const polish = (id: string, over: Partial<Polish> = {}) => ({ id, status: "owned", wearCount: 0, ...over }) as Polish;

  it("picks the first polish whose wear is counted, never a coat, a tool or one that is not owned", () => {
    const rest = [
      polish("1", { productCategory: "base_coat" }),
      polish("2", { productCategory: "accessory" }),
      polish("3", { status: "archived" }),
    ];
    assert.equal(polishToLog(rest), undefined);
    const found = polishToLog([...rest, polish("4"), polish("5")]);
    assert.equal(found?.id, "4");
    assert.equal(logManiHref(found!), "/manis?log=4");
  });

  it("for a currency, picks one that has a price in it and no wears yet", () => {
    const owned = [
      polish("1"),
      polish("2", { purchasePrice: 9, purchaseCurrency: "EUR" }),
      polish("3", { purchasePrice: 9, purchaseCurrency: "USD", wearCount: 2 }),
      polish("4", { purchasePrice: 9, purchaseCurrency: "USD" }),
      polish("5", { purchasePrice: 9 }),
    ];
    assert.equal(polishToLog(owned, "USD")?.id, "4");
    assert.equal(polishToLog(owned, "")?.id, "5");
    assert.equal(polishToLog(owned, "GBP"), undefined);
  });
});
