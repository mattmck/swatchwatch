import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Polish } from "../types/polish";
import { createSeededRandom } from "./seeded-random";
import { ACCENT_MIN_CONTRAST, DEFAULT_VIBE, recommendLooks } from "./recommend";
import { PILE_MAX, bestContrastPair, needsPair, noPairText, pileDroppedText, pileIds, pileLeftOver, pileOf, pileParam, pileProblem } from "./pile";

let nextId = 1;
function polish(hex: string | null, extra: Partial<Polish> = {}): Polish {
  const id = String(nextId++);
  return {
    id,
    shadeId: id,
    userId: "1",
    brand: "Brand",
    name: `Shade ${id}`,
    status: "owned",
    vendorHex: hex ?? undefined,
    finishes: ["creme"],
    createdAt: "",
    updatedAt: "",
    ...extra,
  } as Polish;
}
const byId = (polishes: readonly Polish[]) => new Map(polishes.map((p) => [p.id, p]));
const idsOf = (polishes: readonly Polish[]) => polishes.map((p) => p.id);

/** A spread of colors, in an order that says nothing. */
const COLORS = [
  "#E8D5C4", "#8B1E3F", "#1F3A93", "#F4C2C2", "#111111", "#2E8B57", "#C9A0DC", "#D4AF37", "#B22222", "#3AA6B9", "#F7E7EC", "#5B2245",
  "#FF6F61", "#9E7A8B", "#B8B8C8", "#7A3E2B", "#C2185B", "#FFFFFF", "#1B1F4B", "#9FE2D6", "#F06292", "#4A4A4A", "#FFD166", "#D8BFAA",
];

describe("the pile in the address", () => {
  it("keeps the order, and drops repeats and what is no polish id", () => {
    assert.deepEqual(pileIds("48,12,48,0,abc,, 51 ,07,-3,1.5"), ["48", "12", "51"]);
    for (const nothing of [null, undefined, "", ",", "abc"]) assert.deepEqual(pileIds(nothing), []);
    assert.deepEqual(pileIds(pileParam(["9", "3"])), ["9", "3"]);
  });

  it("takes two to twelve, and says why not", () => {
    assert.equal(pileProblem(0), "Tick at least 2 polishes for a pile");
    assert.equal(pileProblem(1), "Tick at least 2 polishes for a pile");
    assert.equal(pileProblem(2), null);
    assert.equal(pileProblem(12), null);
    assert.equal(pileProblem(13), "A pile takes 12 polishes at most");
  });

  it("has only what the user owns, and counts the rest", () => {
    const mine = [polish("#111111"), polish("#FFFFFF")];
    // Ownership is the status, whatever the count says.
    const others = [polish("#B22222", { status: "wishlist", quantity: 1 }), polish("#B22222", { status: "destash", quantity: 1 })];
    const pile = pileOf([mine[1].id, others[0].id, "999999", others[1].id, mine[0].id], byId([...mine, ...others]));
    assert.deepEqual(idsOf(pile.polishes), [mine[1].id, mine[0].id]);
    assert.deepEqual([pile.destash, pile.notOwned, pile.cut], [1, 2, 0]);
  });

  it("is cut after twelve owned ones, not after twelve ids", () => {
    const mine = Array.from({ length: PILE_MAX + 2 }, () => polish("#111111"));
    const pile = pileOf(["999999", ...idsOf(mine)], byId(mine));
    assert.deepEqual(idsOf(pile.polishes), idsOf(mine).slice(0, PILE_MAX));
    assert.deepEqual([pile.notOwned, pile.cut], [1, 2]);
    assert.equal(pileOf(["999999", ...idsOf(mine).slice(2)], byId(mine)).cut, 0);
  });

  it("says what was left out, with how many", () => {
    assert.deepEqual(pileDroppedText({ destash: 0, notOwned: 0, cut: 0 }), []);
    assert.deepEqual(pileDroppedText({ destash: 0, notOwned: 1, cut: 1 }), [
      "1 polish in this pile isn't one you own, so it was left out.",
      "A pile takes 12 polishes at most, so the last one was left out.",
    ]);
    assert.deepEqual(pileDroppedText({ destash: 1, notOwned: 0, cut: 0 }), ["1 polish in this pile is marked Destash, so it was left out."]);
    assert.deepEqual(pileDroppedText({ destash: 2, notOwned: 1, cut: 0 }), [
      "2 polishes in this pile are marked Destash, so they were left out.",
      "1 polish in this pile isn't one you own, so it was left out.",
    ]);
    assert.deepEqual(pileDroppedText({ destash: 0, notOwned: 3, cut: 2 }), [
      "3 polishes in this pile aren't ones you own, so they were left out.",
      "A pile takes 12 polishes at most, so the last 2 were left out.",
    ]);
  });
});

describe("bestContrastPair", () => {
  it("is the two that are furthest apart, in the order of the pile", () => {
    const [grey, white, black] = [polish("#808080"), polish("#FFFFFF"), polish("#000000")];
    assert.deepEqual(idsOf(bestContrastPair([white, grey, black])!.polishes), [white.id, black.id]);
    assert.deepEqual(idsOf(bestContrastPair([black, grey, white])!.polishes), [black.id, white.id]);
  });

  it("asks for the contrast an accent needs", () => {
    assert.equal(bestContrastPair([polish("#C2185B"), polish("#C41C5E")]), null);
    const pair = bestContrastPair([polish("#C2185B"), polish("#F06292")]);
    assert.ok(pair && pair.contrast >= ACCENT_MIN_CONTRAST);
    assert.equal(bestContrastPair([polish("#C2185B")]), null);
  });

  it("leaves out toppers, coats and what has no color", () => {
    const [red, pink] = [polish("#B22222"), polish("#F4C2C2")];
    const others = [
      polish("#FFFFFF", { productCategory: "topper" }),
      polish("#000000", { finishes: ["flake"] }),
      polish("#FFFFFF", { productCategory: "top_coat" }),
      polish(null),
    ];
    assert.deepEqual(idsOf(bestContrastPair([...others, red, pink])!.polishes), [red.id, pink.id]);
    assert.equal(bestContrastPair([...others, red]), null);
  });

  it("uses a guessed color only when no two measured ones stand apart", () => {
    const guess = polish(null, { nameHex: "#000000" });
    const [pale, mid] = [polish("#F4C2C2"), polish("#D96C9A")];
    assert.deepEqual(idsOf(bestContrastPair([guess, pale, mid])!.polishes), [pale.id, mid.id]);
    assert.deepEqual(idsOf(bestContrastPair([guess, pale])!.polishes), [guess.id, pale.id]);
  });

  it("says why there is none", () => {
    assert.match(noPairText([polish("#B22222"), polish(null)]), /needs two colors/);
    assert.match(noPairText([polish("#B22222"), polish("#B32323")]), /close to one color/);
  });

  it("says that the rest of the collection was tried, only when it was", () => {
    for (const pile of [[polish("#B22222")], [polish("#B22222"), polish("#B32323")]]) {
      const alone = noPairText(pile);
      assert.doesNotMatch(alone, /rest of your collection/);
      assert.equal(noPairText(pile, true), `${alone} The rest of your collection makes no look with them either.`);
    }
  });
});

describe("looks from a pile", () => {
  const collection = COLORS.map((hex) => polish(hex));
  const ownedOnly = { ...DEFAULT_VIBE, ownedOnly: true };

  /** `count` piles of `size` bottles, the same on every run. */
  function piles(size: number, count: number): Polish[][] {
    const random = createSeededRandom(size);
    return Array.from({ length: count }, () =>
      collection.map((p) => ({ p, at: random() })).sort((a, b) => a.at - b.at).slice(0, size).map(({ p }) => p)
    );
  }

  it("use nothing else, neither in a step nor as a swap", () => {
    for (const pile of piles(8, 40)) {
      const ids = new Set(idsOf(pile));
      const { looks } = recommendLooks({ polishes: pile, vibe: ownedOnly, seed: 1 });
      assert.ok(looks.length > 0);
      for (const step of looks.flatMap((l) => l.steps)) for (const p of [step.polish!, ...step.alternatives]) assert.ok(ids.has(p.id));
    }
  });

  // The table of the design, on fixed piles: a change to the recommender shows here what it does to small ones.
  it("always put two bottles together from eight on, and below that the pair answers", () => {
    const without = (size: number) => piles(size, 200).filter((pile) => needsPair(recommendLooks({ polishes: pile, vibe: ownedOnly, seed: 1 }).looks));
    assert.ok(without(8).length <= 4, `${without(8).length} of 200 piles of eight`);
    const small = without(3);
    assert.ok(small.length > 20, "small piles need another answer");
    for (const pile of small) assert.ok(bestContrastPair(pile));
  });

  it("asks for a pair when no look has two polishes in it", () => {
    const step = { polish: collection[0] } as never;
    const empty = { polish: null } as never;
    assert.equal(needsPair([]), true);
    assert.equal(needsPair([{ steps: [step] }, { steps: [step, empty] }]), true);
    assert.equal(needsPair([{ steps: [step] }, { steps: [step, step] }]), false);
  });

  it("with the rest of the collection each have a bottle of the pile, and take it before any other", () => {
    let more = 0;
    for (const pile of piles(3, 40)) {
      const ids = new Set(idsOf(pile));
      const alone = recommendLooks({ polishes: pile, vibe: ownedOnly, seed: 1 }).looks;
      const { looks } = recommendLooks({ polishes: collection, vibe: ownedOnly, seed: 1, pile: ids });
      for (const look of looks) assert.ok(look.steps.some((s) => ids.has(s.polish!.id)), look.name);
      assert.ok(looks.length >= alone.length);
      if (looks.length > alone.length) more += 1;
      for (const { polish: p, alternatives } of looks.flatMap((l) => l.steps)) {
        // Whatever of the pile fits a step stands before the rest of the collection: as the choice, then among the swaps.
        const order = [p!, ...alternatives].map((q) => ids.has(q.id));
        assert.deepEqual(order, [...order].sort((a, b) => Number(b) - Number(a)));
      }
      const bases = looks.map((l) => l.steps[0].polish!.id);
      assert.equal(new Set(bases).size, bases.length, "no base twice");
    }
    assert.ok(more > 10);
  });

  // Looks without a pile are guarded by `recommend.test.ts`, which knows nothing of one.
});

describe("pileLeftOver", () => {
  const named = (name: string, hex: string | null, extra: Partial<Polish> = {}) => polish(hex, { name, ...extra });

  it("names a bottle that is in no look, and groups several", () => {
    const pile = [named("Sunday Best", "#111111"), named("High Dive", "#1F3A93"), named("Wine Bar", "#8B1E3F")];
    const said = (shown: Polish[]) => pileLeftOver(pile, shown).map((group) => group.text);
    assert.deepEqual(said(pile), []);
    assert.deepEqual(said(pile.slice(1)), ["Sunday Best is not in these. Try it on its own."]);
    assert.deepEqual(said([pile[0]]), ["High Dive and Wine Bar are not in these. Try each on its own."]);
    assert.deepEqual(said([]), ["Sunday Best, High Dive and Wine Bar are not in these. Try each on its own."]);
  });

  it("does not send a topper, a coat or a polish without a color off on its own", () => {
    const pile = [
      named("Red", "#B22222"),
      named("Starlight", "#FFFFFF", { finishes: ["flake"] }),
      named("Confetti", null, { productCategory: "topper" }),
      named("Sea Glass", null),
      named("Quick Dry", "#FFFFFF", { productCategory: "top_coat" }),
    ];
    assert.deepEqual(
      pileLeftOver(pile, []).map(({ kind, text }) => [kind, text]),
      [
        ["unused", "Red is not in these. Try it on its own."],
        ["topper", "Starlight and Confetti are not in these. Try them over one of the others."],
        ["no-color", "Sea Glass has no color yet, so it can't be in a look."],
        ["not-a-color", "Quick Dry isn't a nail color, so it's in no look."],
      ]
    );
  });
});
