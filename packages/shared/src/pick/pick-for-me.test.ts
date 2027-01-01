import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createSeededRandom } from "../looks/seeded-random";
import type { Polish } from "../types/polish";
import {
  PICK_HISTORY_SIZE,
  PICK_WEIGHTS,
  describeGapCell,
  formatRestPeriod,
  pickForMe,
  pickFromText,
  pushPickHistory,
  scorePickCandidates,
  visiblePickReasons,
} from "./pick-for-me";

const NOW = Date.parse("2026-10-17T12:00:00.000Z");
const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(NOW - days * DAY).toISOString();

function polish(id: string, extra: Partial<Polish> = {}): Polish {
  return {
    id,
    shadeId: id,
    userId: "1",
    brand: "Brand",
    name: `Shade ${id}`,
    status: "owned",
    triedAt: daysAgo(200),
    lastWornAt: daysAgo(10),
    vendorHex: "#C0392B",
    createdAt: "",
    updatedAt: "",
    ...extra,
  } as Polish;
}

function counts(polishes: Polish[], draws: number, seed = 42): Map<string, number> {
  const random = createSeededRandom(seed);
  const tally = new Map<string, number>(polishes.map((p) => [p.id, 0]));
  for (let i = 0; i < draws; i++) {
    const result = pickForMe(polishes, { now: NOW, random });
    assert.ok(result);
    tally.set(result.polish.id, (tally.get(result.polish.id) ?? 0) + 1);
  }
  return tally;
}

describe("createSeededRandom", () => {
  it("is deterministic per seed and stays in [0, 1)", () => {
    const a = createSeededRandom(7);
    const b = createSeededRandom(7);
    const c = createSeededRandom(8);
    const seqA = Array.from({ length: 50 }, a);
    assert.deepEqual(seqA, Array.from({ length: 50 }, b));
    assert.notDeepEqual(seqA, Array.from({ length: 50 }, c));
    assert.ok(seqA.every((x) => x >= 0 && x < 1));
  });
});

describe("scorePickCandidates", () => {
  it("drops everything that is not owned (wishlist, destash, archived, catalog rows)", () => {
    const scored = scorePickCandidates(
      [
        polish("owned"),
        polish("wish", { status: "wishlist" }),
        polish("destash", { status: "destash" }),
        polish("archived", { status: "archived" }),
        polish("catalog", { status: null }),
      ],
      NOW
    );
    assert.deepEqual(
      scored.map((c) => c.polish.id),
      ["owned"]
    );
  });

  it("multiplies the documented factors", () => {
    // Twelve reds in one cell keep that cell "healthy"; the blue is alone in a thin cell.
    const reds = Array.from({ length: 12 }, (_, i) => polish(`r${i}`, { vendorHex: "#C0392B" }));
    const blue = polish("blue", { vendorHex: "#1F4E9C", triedAt: null, lastWornAt: null });
    const scored = new Map(scorePickCandidates([...reds, blue], NOW).map((c) => [c.polish.id, c]));

    const b = scored.get("blue")!;
    assert.equal(b.factors.tried, PICK_WEIGHTS.untriedMultiplier);
    assert.equal(b.factors.recency, PICK_WEIGHTS.staleMaxMultiplier);
    assert.equal(b.factors.gap, PICK_WEIGHTS.gapThinMultiplier);
    assert.equal(b.weight, 3 * 2 * 2);
    assert.deepEqual(
      b.reasons.map((r) => r.label),
      ["Untried", "Fills a gap: dark blue"]
    );

    const r = scored.get("r0")!;
    assert.equal(r.factors.tried, 1);
    assert.equal(r.factors.gap, 1);
    assert.ok(Math.abs(r.factors.recency - (1 + 10 / 90)) < 1e-9, "recency ramps linearly to 90 days");
    assert.deepEqual(r.reasons, []);
  });

  it("caps recency at staleFullDays and zeroes polishes worn today or yesterday", () => {
    const [old, ancient, today, yesterday, twoDays] = scorePickCandidates(
      [
        polish("old", { lastWornAt: daysAgo(90) }),
        polish("ancient", { lastWornAt: daysAgo(400) }),
        polish("today", { lastWornAt: daysAgo(0) }),
        polish("yesterday", { lastWornAt: daysAgo(1) }),
        polish("two", { lastWornAt: daysAgo(2) }),
      ],
      NOW
    );
    assert.equal(old.factors.recency, PICK_WEIGHTS.staleMaxMultiplier);
    assert.equal(ancient.factors.recency, PICK_WEIGHTS.staleMaxMultiplier);
    assert.equal(today.weight, 0);
    assert.equal(yesterday.weight, 0);
    assert.ok(twoDays.weight > 0);
  });

  it("explains rest periods and gaps in words", () => {
    const [stale, tried] = scorePickCandidates(
      [polish("stale", { lastWornAt: daysAgo(95) }), polish("tried", { lastWornAt: null })],
      NOW
    );
    assert.ok(stale.reasons.some((r) => r.label === "Not worn in 3 months"));
    assert.ok(tried.reasons.some((r) => r.kind === "never-worn"));
    assert.equal(formatRestPeriod(35), "5 weeks");
    assert.equal(formatRestPeriod(5), "5 days");
    assert.equal(describeGapCell({ hueFamily: "blues-teals", lightnessBand: "dark" }, "#0B4F4A"), "deep teal");
    assert.equal(describeGapCell({ hueFamily: "blues-teals", lightnessBand: "light" }, "#B8C8F8"), "pale blue");
    assert.equal(describeGapCell({ hueFamily: "pinks-magentas", lightnessBand: "medium-light" }), "soft pink");
  });
});

describe("pickForMe", () => {
  it("returns null for an empty collection (or one with nothing owned)", () => {
    const random = createSeededRandom(1);
    assert.equal(pickForMe([], { now: NOW, random }), null);
    assert.equal(pickForMe([polish("w", { status: "wishlist" })], { now: NOW, random }), null);
  });

  it("always returns the only polish of a single-item collection, even on re-roll or in cooldown", () => {
    const only = polish("only", { lastWornAt: daysAgo(0) });
    const random = createSeededRandom(3);
    for (let i = 0; i < 5; i++) {
      const result = pickForMe([only], { now: NOW, random, exclude: ["only"] });
      assert.equal(result?.polish.id, "only");
    }
  });

  it("is reproducible with a fixed seed", () => {
    const collection = Array.from({ length: 10 }, (_, i) =>
      polish(`p${i}`, { triedAt: i % 2 ? null : daysAgo(100), vendorHex: i % 3 ? "#C0392B" : "#2E8B57" })
    );
    const run = (seed: number) => {
      const random = createSeededRandom(seed);
      return Array.from({ length: 20 }, () => pickForMe(collection, { now: NOW, random })?.polish.id);
    };
    assert.deepEqual(run(99), run(99));
  });

  it("favors untried polishes, and only weight-0 polishes are never picked", () => {
    // Same hex for everyone so only the tried/recency factors differ.
    const collection = [
      ...Array.from({ length: 5 }, (_, i) => polish(`tried${i}`, { lastWornAt: daysAgo(10) })),
      ...Array.from({ length: 5 }, (_, i) => polish(`untried${i}`, { triedAt: null, lastWornAt: daysAgo(10) })),
      polish("wornToday", { lastWornAt: daysAgo(0) }),
    ];
    const tally = counts(collection, 6000);
    const sum = (prefix: string) =>
      [...tally.entries()].filter(([id]) => id.startsWith(prefix)).reduce((s, [, n]) => s + n, 0);

    const untried = sum("untried");
    const tried = sum("tried");
    // Expected ratio is untriedMultiplier (3); allow generous slack for sampling noise.
    assert.ok(untried / tried > 2.4 && untried / tried < 3.6, `untried/tried = ${untried / tried}`);
    assert.equal(tally.get("wornToday"), 0, "weight 0 is never picked while others exist");
    for (const [id, n] of tally) {
      if (id !== "wornToday") assert.ok(n > 0, `${id} has positive weight and must be pickable`);
    }
  });

  it("spreads picks toward thin gap cells", () => {
    const reds = Array.from({ length: 12 }, (_, i) => polish(`red${i}`, { vendorHex: "#C0392B" }));
    const greens = [polish("green", { vendorHex: "#2E8B57" })];
    const tally = counts([...reds, ...greens], 6500, 5);
    const perRed = [...tally.entries()].filter(([id]) => id.startsWith("red")).reduce((s, [, n]) => s + n, 0) / 12;
    const green = tally.get("green")!;
    assert.ok(green / perRed > 1.6, `green should be ~2× an average red, got ${green / perRed}`);
  });

  it("still picks when the whole collection is tried (and when all are in cooldown)", () => {
    const allTried = [polish("a"), polish("b"), polish("c")];
    const random = createSeededRandom(11);
    const result = pickForMe(allTried, { now: NOW, random });
    assert.ok(result);
    assert.ok(!result.reasons.some((r) => r.kind === "untried"));
    assert.equal(result.reasons.length, 1);
    assert.equal(result.reasons[0].kind, "random", "no standout reason falls back to a random-pick label");

    const allCooldown = [polish("x", { lastWornAt: daysAgo(0) }), polish("y", { lastWornAt: daysAgo(1) })];
    assert.ok(pickForMe(allCooldown, { now: NOW, random }));
  });

  it("never repeats the last 3 picks across re-rolls", () => {
    const collection = Array.from({ length: 6 }, (_, i) => polish(`p${i}`, { triedAt: i === 0 ? null : daysAgo(50) }));
    const random = createSeededRandom(2026);
    let history: string[] = [];
    for (let i = 0; i < 300; i++) {
      const result = pickForMe(collection, { now: NOW, random, exclude: history });
      assert.ok(result);
      assert.ok(!history.includes(result.polish.id), `draw ${i} repeated ${result.polish.id} from ${history}`);
      history = pushPickHistory(history, result.polish.id);
      assert.ok(history.length <= PICK_HISTORY_SIZE);
    }
  });

  it("relaxes to 'not the previous pick' for tiny collections", () => {
    const collection = [polish("a"), polish("b")];
    const random = createSeededRandom(4);
    let last = "a";
    for (let i = 0; i < 20; i++) {
      const result = pickForMe(collection, { now: NOW, random, exclude: ["b", last] });
      assert.ok(result);
      assert.notEqual(result.polish.id, last);
      last = result.polish.id;
    }
  });
});

describe("pushPickHistory", () => {
  it("keeps the last PICK_HISTORY_SIZE unique ids, most recent last", () => {
    let history: string[] = [];
    for (const id of ["a", "b", "c", "d", "c"]) history = pushPickHistory(history, id);
    assert.deepEqual(history, ["b", "d", "c"]);
  });
});

describe("pick for me — product categories (#349, D-C)", () => {
  const collection = [
    polish("color", { vendorHex: "#C0392B" }),
    polish("topper", { productCategory: "topper", vendorHex: "#F4F4F2", finishes: ["glitter"] }),
    polish("top-coat", { productCategory: "top_coat", vendorHex: "#F5F5F5" }),
    polish("base-coat", { productCategory: "base_coat", vendorHex: "#F6F6F6" }),
    polish("treatment", { productCategory: "treatment" }),
    polish("accessory", { productCategory: "accessory" }),
  ];

  it("only ever picks a color polish as the main pick", () => {
    assert.deepEqual(
      scorePickCandidates(collection, NOW).map((candidate) => candidate.polish.id),
      ["color"]
    );
    const random = createSeededRandom(7);
    for (let draw = 0; draw < 20; draw += 1) {
      assert.equal(pickForMe(collection, { now: NOW, random })?.polish.id, "color");
    }
  });

  it("returns null when the user owns only non-color products", () => {
    assert.equal(pickForMe(collection.slice(1), { now: NOW, random: createSeededRandom(1) }), null);
  });
});

describe("visiblePickReasons", () => {
  it("leaves out the reasons about wearing without the mani log", () => {
    const reasons = (["untried", "never-worn", "not-worn", "gap", "random"] as const).map((kind) => ({ kind, label: kind }));
    assert.deepEqual(visiblePickReasons(reasons, true), reasons);
    assert.deepEqual(visiblePickReasons(reasons, false).map((r) => r.kind), ["gap", "random"]);
  });
});

describe("a pick from a pile", () => {
  const reds = Array.from({ length: 12 }, (_, i) => polish(`r${i}`, { vendorHex: "#C0392B" }));
  const blue = polish("blue", { vendorHex: "#1F4E9C" });
  const topper = polish("topper", { productCategory: "topper" });
  const random = createSeededRandom(5);

  it("draws only from the pile, and still by what the whole collection has", () => {
    const among = new Set(["r1", "blue", "topper", "gone"]);
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const pick = pickForMe([...reds, blue, topper], { now: NOW, random, among })!;
      seen.add(pick.polish.id);
      const said = pick.polish.id === "blue" ? "Fills a gap: dark blue" : "A random pick from your pile";
      assert.deepEqual(pick.reasons.map((r) => r.label), [said]);
    }
    assert.deepEqual([...seen].sort(), ["blue", "r1"]);
  });

  it("alternates between two, and has nothing in a pile without a color polish", () => {
    let history: string[] = [];
    for (let i = 0; i < 20; i++) {
      const { polish: next } = pickForMe(reds, { now: NOW, random, among: new Set(["r1", "r2"]), exclude: history })!;
      assert.notEqual(next.id, history.at(-1));
      history = pushPickHistory(history, next.id);
    }
    assert.equal(pickForMe([...reds, topper], { now: NOW, random, among: new Set(["topper"]) }), null);
  });
});

describe("a pick from a filtered list (#1134)", () => {
  it("says where it comes from", () => {
    for (const [scope, text] of [
      [{}, "From your whole collection"],
      [{ place: "Bin 1" }, "From Bin 1"],
      [{ place: null }, "From your polishes without a place"],
      [{ search: true }, "From your search"],
      [{ filters: true }, "From your filtered list"],
      [{ status: "wishlist" }, "From your wishlist"],
      [{ status: "destash", filters: true }, "From your Destash list, with your filters"],
      [{ status: "destash", place: "Bin 1" }, "From Bin 1"],
      [{ status: "archived", search: true }, "From your search"],
      [{ place: "Bin 1", search: true }, "From your search in Bin 1"],
      [{ place: null, search: true }, "From your search in polishes without a place"],
      [{ place: "Bin 1", filters: true }, "From Bin 1, with your filters"],
      [{ search: true, filters: true }, "From your search, with your filters"],
      [{ place: "Bin 1", search: true, filters: true }, "From your search in Bin 1, with your filters"],
    ] as const) {
      assert.equal(pickFromText(scope), text);
    }
  });

  it("does not call the list a pile", () => {
    // As many alike as in the pile's test, so that nothing speaks for one of them.
    const reds = Array.from({ length: 12 }, (_, i) => polish(`r${i}`));
    const pick = pickForMe(reds, { now: NOW, random: () => 0, among: new Set(["r2"]), amongIs: "list" })!;
    assert.equal(pick.polish.id, "r2");
    assert.deepEqual(pick.reasons.map(({ label }) => label), ["A random pick from this list"]);
  });
});
