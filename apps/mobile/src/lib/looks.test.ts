import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fillLooks, lookFillQueries, recommendLooks, DEFAULT_VIBE, type Polish } from "swatchwatch-shared";
import { addSavedLook, applySwaps, fillState, maniEntriesFromLook, NO_SWAPS, shoppingItemPriceLine, withSwap, maniEntriesFromSavedLook, nextSeed, parseCachedSkinTone, stepsOwnedNow, toSavedLook, withoutFailedFills } from "./looks";

let id = 1;
function polish(hex: string, extra: Partial<Polish> = {}): Polish {
  const n = String(id++);
  return { id: n, shadeId: n, userId: "1", brand: "B", name: `S${n}`, status: "owned", vendorHex: hex, finishes: ["creme"], createdAt: "", updatedAt: "", ...extra } as Polish;
}

const byId = (polishes: Polish[]) => new Map(polishes.map((p) => [p.id, p]));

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
    const next = withSwap(NO_SWAPS, "k1", look.templateId, stepIndex, alt);
    const [swapped] = applySwaps([look], next, "k1", byId(owned));
    const after = swapped.steps[stepIndex];
    assert.equal(after?.polish?.id, alt.id);
    assert.ok(after?.alternatives.some((a) => a.id === step.polish?.id));
  });

  it("drops swaps made for another recommendation (Shuffle, vibe change)", () => {
    assert.ok(step);
    const next = withSwap(NO_SWAPS, "k1", look.templateId, stepIndex, step.alternatives[0]);
    assert.equal(applySwaps([look], next, "k2", byId(owned))[0], look);
    // A swap under a new key starts from scratch instead of merging the stale ones.
    const other = looks[1];
    const again = withSwap(next, "k2", other.templateId, 0, other.steps[0].alternatives[0] ?? other.steps[0].polish!);
    assert.deepEqual(again.swaps.map((s) => s.templateId), [other.templateId]);
  });
});

describe("a swap made before the catalog rows arrived", () => {
  it("is still there after them, and can be taken back", () => {
    const mine = ["#D8BFAA", "#D9B8A0", "#F4C2C2", "#E8D5C4"].map((hex) => polish(hex));
    const input = { polishes: mine, vibe: DEFAULT_VIBE, seed: 3, includeToppers: true };
    const first = recommendLooks(input);
    const look = first.looks.find((l) => l.steps.some((s) => s.source === "owned" && s.alternatives.length > 0) && l.missingSteps > 0)!;
    const index = look.steps.findIndex((s) => s.source === "owned" && s.alternatives.length > 0);
    const chosen = look.steps[index].alternatives[0];
    const swaps = withSwap(NO_SWAPS, "k", look.templateId, index, chosen);
    const catalog = look.steps.map((s) => polish(s.targetHex, { status: undefined }));
    const now = (overrides = swaps) => applySwaps(fillLooks(first, { ...input, catalog }).looks, overrides, "k", byId(mine)).find((l) => l.templateId === look.templateId)!;
    assert.equal(now().steps[index].polish?.id, chosen.id);
    const recommended = now(NO_SWAPS).steps[index].polish!;
    assert.equal(now().steps[index].alternatives[0].id, recommended.id);
    assert.equal(now(withSwap(swaps, "k", look.templateId, index, recommended)).steps[index].polish?.id, recommended.id);
  });
});

describe("a swap to a polish that is no longer owned", () => {
  const mine = ["#D8BFAA", "#D9B8A0", "#F4C2C2", "#E8D5C4"].map((hex) => polish(hex));
  const look = recommendLooks({ polishes: mine, vibe: DEFAULT_VIBE, seed: 3 }).looks.find((l) => l.steps.some((s) => s.alternatives.length > 0))!;
  const index = look.steps.findIndex((s) => s.alternatives.length > 0);
  const chosen = look.steps[index].alternatives[0];
  const swaps = withSwap(NO_SWAPS, "k", look.templateId, index, chosen);
  const having = (owned: Polish[]) => applySwaps([look], swaps, "k", byId(owned))[0];

  it("changes nothing: the look is the recommended one again", () => {
    assert.equal(having(mine).steps[index].polish?.id, chosen.id);
    assert.equal(having(mine.filter((p) => p.id !== chosen.id)), look);
  });
});

describe("a look by what is owned now", () => {
  const step = (id: string, source: "owned" | "catalog") => ({ role: "accent" as const, label: "Tip", hex: "#111111", source, shadeId: id, brand: "B", name: id });

  it("follows the collection, and what was moved since even more", () => {
    const steps = [step("1", "owned"), step("2", "catalog"), step("3", "catalog")];
    const sources = (ids: string[] | null, moved = {}) => stepsOwnedNow(steps, ids && new Set(ids), moved).map((s) => s.source);
    assert.deepEqual(sources(["2"]), ["catalog", "owned", "catalog"]);
    assert.deepEqual(sources(null), ["owned", "catalog", "catalog"], "not known yet: the look's own word");
    assert.deepEqual(sources(["1"], { 1: "archived", 3: "owned" }), ["catalog", "catalog", "owned"]);
  });

  it("wears the same polish in the same role once: the API takes a pair only once", () => {
    assert.equal(maniEntriesFromSavedLook({ steps: [step("1", "owned"), step("1", "owned")] }).length, 1);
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
    const once = withSwap(NO_SWAPS, "k", look.templateId, index, look.steps[index].alternatives[0]);
    const [swapped] = applySwaps([look], once, "k", byId(polishes));
    assert.equal(swapped.steps[index].alternatives[0].id, toBuy.id);
    const [back] = applySwaps([look], withSwap(once, "k", look.templateId, index, toBuy), "k", byId(polishes));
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

describe("catalog fills", () => {
  it("come from the shared queries: ranked by the API, toppers too, and only color rows for colors", () => {
    // Every step to fill, across a few seeds, so that toppers come up.
    const looks = Array.from({ length: 10 }, (_, seed) => recommendLooks({ polishes: [], vibe: DEFAULT_VIBE, seed, includeToppers: true }).looks).flat();
    const queries = lookFillQueries(looks);
    assert.ok(queries.some((q) => q.filters.categories?.includes("topper")));
    for (const { filters } of queries) {
      assert.ok((filters.nearHex?.length ?? 0) > 0);
      assert.equal(filters.finishes, undefined);
      assert.ok(filters.categories?.[0] === "color" || filters.categories?.[0] === "topper");
    }
  });

  it("tell loading, failed and empty apart, and list each polish once", () => {
    const row = polish("#112233");
    const queries = [{ key: "a" }, { key: "b" }];
    assert.deepEqual(fillState(queries, {}), { rows: [], loading: true, failed: false });
    assert.deepEqual(fillState(queries, { a: [row], b: [row] }), { rows: [row], loading: false, failed: false });
    assert.deepEqual(fillState(queries, { a: [], b: "failed", c: "failed" }), { rows: [], loading: false, failed: true });
    assert.deepEqual(fillState([], {}), { rows: [], loading: false, failed: false });
  });

  it("asks again only for what failed", () => {
    assert.deepEqual(withoutFailedFills({ a: [], b: "failed" }), { a: [] });
  });
});
