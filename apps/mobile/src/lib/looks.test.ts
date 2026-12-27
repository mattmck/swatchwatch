import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fillLooks, recommendLooks, DEFAULT_VIBE, type Polish } from "swatchwatch-shared";
import { addSavedLook, applySwaps, catalogGapQueries, maniEntriesFromLook, NO_SWAPS, shoppingItemPriceLine, withSwap, maniEntriesFromSavedLook, nextSeed, parseCachedSkinTone, toSavedLook, TOPPER_QUERY_KEY } from "./looks";

let id = 1;
function polish(hex: string, extra: Partial<Polish> = {}): Polish {
  const n = String(id++);
  return { id: n, shadeId: n, userId: "1", brand: "B", name: `S${n}`, status: "owned", vendorHex: hex, finishes: ["creme"], createdAt: "", updatedAt: "", ...extra } as Polish;
}

describe("catalogGapQueries", () => {
  it("asks the API for the catalog nearest the gaps, one query per family, plus toppers", () => {
    // An empty collection: every step is a template swatch to fill from the catalog.
    const { looks } = recommendLooks({ polishes: [], vibe: DEFAULT_VIBE, seed: 1 });
    const queries = catalogGapQueries(looks);
    assert.ok(queries.length > 0 && queries.length <= 7);
    for (const q of queries) {
      if (q.key === TOPPER_QUERY_KEY) assert.ok(q.filters.finishes?.includes("topper"));
      else {
        assert.equal(q.filters.families?.length, 1);
        assert.ok((q.filters.nearHex?.length ?? 0) > 0);
        assert.match(q.key, /^family:/);
      }
    }
    assert.equal(new Set(queries.map((q) => q.key)).size, queries.length);
  });

  it("needs nothing when every step is owned", () => {
    const owned = [polish("#D8BFAA"), polish("#A8846A"), polish("#F3E6E8", { finishes: ["sheer"] })];
    const { looks } = recommendLooks({ polishes: owned, vibe: { ...DEFAULT_VIBE, ownedOnly: true }, seed: 1 });
    assert.ok(looks.length > 0);
    assert.deepEqual(catalogGapQueries(looks), []);
  });
});

describe("saved looks", () => {
  const owned = [polish("#D8BFAA"), polish("#A8846A")];
  const { looks } = recommendLooks({ polishes: owned, vibe: { ...DEFAULT_VIBE, ownedOnly: true }, seed: 1 });
  const look = looks[0];

  it("snapshots a look with its key, vibe and shade ids", () => {
    const saved = toSavedLook(look, DEFAULT_VIBE, new Date("2026-10-23T00:00:00Z"));
    assert.equal(saved.templateId, look.templateId);
    assert.equal(saved.savedAt, "2026-10-23T00:00:00.000Z");
    assert.ok(saved.id.startsWith(`${look.templateId}:`));
    assert.deepEqual(saved.steps.map((s) => s.shadeId), look.steps.map((s) => s.polish?.id));
  });

  it("dedupes by key, newest first", () => {
    const a = toSavedLook(look, DEFAULT_VIBE, new Date(1));
    const b = { ...a, savedAt: new Date(2).toISOString() };
    assert.deepEqual(addSavedLook([a], b).map((l) => l.savedAt), [b.savedAt]);
  });

  it("builds mani entries from owned steps only, with 'color' for the base", () => {
    const entries = maniEntriesFromLook(look);
    assert.equal(entries[0].role, "color");
    assert.equal(entries.length, look.ownedSteps);
    const fromSaved = maniEntriesFromSavedLook(toSavedLook(look, DEFAULT_VIBE, new Date(1)));
    assert.deepEqual(fromSaved.map((e) => [e.shadeId, e.role]), entries.map((e) => [e.shadeId, e.role]));
  });
});

describe("nextSeed", () => {
  it("never repeats the current seed", () => {
    assert.notEqual(nextSeed(5, () => 4 / 1_000_000), 5);
    assert.ok(nextSeed(1) >= 1);
  });
});

describe("parseCachedSkinTone", () => {
  it("accepts a stored choice, fills a missing axis, and treats junk as none", () => {
    assert.deepEqual(parseCachedSkinTone({ undertone: "warm", depth: "tan" }), { undertone: "warm", depth: "tan" });
    assert.deepEqual(parseCachedSkinTone({ depth: "deep" }), { undertone: "neutral", depth: "deep" });
    assert.equal(parseCachedSkinTone(null), null);
    assert.equal(parseCachedSkinTone("warm"), null);
    assert.equal(parseCachedSkinTone({ undertone: "x", depth: "y" }), null);
  });
});

describe("swaps", () => {
  const owned = [polish("#D8BFAA"), polish("#D2B8A3"), polish("#A8846A"), polish("#F3E6E8", { finishes: ["sheer"] })];
  const { looks } = recommendLooks({ polishes: owned, vibe: { ...DEFAULT_VIBE, ownedOnly: true }, seed: 1 });
  const look = looks[0];
  const stepIndex = look.steps.findIndex((s) => s.alternatives.length > 0);
  const step = look.steps[stepIndex];

  it("swaps an owned alternative in and keeps the old polish as an alternative", () => {
    assert.ok(step, "fixture has a step with alternatives");
    const alt = step.alternatives[0];
    const next = withSwap(NO_SWAPS, "k1", look, stepIndex, alt);
    const [swapped] = applySwaps([look], next, "k1");
    const after = swapped.steps[stepIndex];
    assert.equal(after?.polish?.id, alt.id);
    assert.ok(after?.alternatives.some((a) => a.id === step.polish?.id));
  });

  it("drops swaps made for another recommendation (Shuffle, vibe change)", () => {
    assert.ok(step);
    const next = withSwap(NO_SWAPS, "k1", look, stepIndex, step.alternatives[0]);
    assert.equal(applySwaps([look], next, "k2")[0], look);
    // A swap under a new key starts from scratch instead of merging the stale ones.
    const other = looks[1];
    const again = withSwap(next, "k2", other, 0, other.steps[0].alternatives[0] ?? other.steps[0].polish!);
    assert.deepEqual(Object.keys(again.looks), [other.templateId]);
  });
});

describe("the second pass, with catalog rows", () => {
  const HEXES = ["#E8D5C4", "#D9B8A0", "#F4C2C2", "#111111", "#B22222", "#8B1E3F", "#5B2245", "#1F3A93", "#3AA6B9", "#2E8B57", "#6A0DAD", "#C2185B"];
  const catalog = [...HEXES, "#F06292", "#D4AF37", "#C9A0DC"].map((hex) => polish(hex, { status: undefined }));

  it("fills the looks on screen and never replaces them, also when some owned colors are guesses", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const polishes = HEXES.map((hex, i) => polish(hex, i % 4 === seed % 4 ? { vendorHex: undefined, nameHex: hex } : {}));
      const input = { polishes, vibe: DEFAULT_VIBE, seed, includeToppers: true };
      const first = recommendLooks(input);
      const second = fillLooks(first, { ...input, catalog });
      assert.deepEqual(second.looks.map((l) => l.templateId), first.looks.map((l) => l.templateId), `seed ${seed}`);
    }
  });

  it("lets a swap away from a polish to buy be undone", () => {
    const polishes = [polish("#8B1E3F", { vendorHex: undefined, nameHex: "#8B1E3F" })];
    const input = { polishes, vibe: { ...DEFAULT_VIBE, occasion: "date", mood: "bold" } as const, seed: 1 };
    const { looks } = fillLooks(recommendLooks(input), { ...input, catalog });
    const look = looks.find((l) => l.steps.some((s) => s.source === "catalog" && s.alternatives.length > 0))!;
    assert.ok(look, "setup: a step to buy with an owned guess to swap in");
    const index = look.steps.findIndex((s) => s.source === "catalog" && s.alternatives.length > 0);
    const toBuy = look.steps[index].polish!;
    const once = withSwap(NO_SWAPS, "k", look, index, look.steps[index].alternatives[0]);
    const [swapped] = applySwaps([look], once, "k");
    assert.equal(swapped.steps[index].alternatives[0].id, toBuy.id);
    const [back] = applySwaps([look], withSwap(once, "k", swapped, index, toBuy), "k");
    assert.equal(back.steps[index].polish?.id, toBuy.id);
    assert.equal(back.steps[index].source, "catalog");
  });
});

describe("shoppingItemPriceLine", () => {
  it("formats the brand price with the as-of date, and is null without a price", () => {
    const line = shoppingItemPriceLine({ price: { amount: 14, currency: "USD" }, priceSeenAt: "2026-10-21T12:00:00.000Z" }, "en-US");
    assert.equal(line, "$14.00 · as of Oct 21, 2026");
    assert.equal(shoppingItemPriceLine({ price: null, priceSeenAt: null }), null);
  });
});

describe("catalogGapQueries includeOwned", () => {
  it("also queries the owned steps' colors for the substitutes sheets", () => {
    const owned = [polish("#D8BFAA"), polish("#A8846A"), polish("#F3E6E8", { finishes: ["sheer"] })];
    const { looks } = recommendLooks({ polishes: owned, vibe: { ...DEFAULT_VIBE, ownedOnly: true }, seed: 1 });
    assert.deepEqual(catalogGapQueries(looks), []);
    assert.ok(catalogGapQueries(looks, { includeOwned: true }).length > 0);
  });
});
