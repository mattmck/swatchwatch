import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { colorDistance, hexToOklab, type OKLab } from "./oklab";
import { dupeDistance } from "./dupe-distance";
import {
  DUPE_CLOSE_MAX_DISTANCE,
  DUPE_SIMILAR_MAX_DISTANCE,
  DUPE_STOP_GRADE,
  dupeColorGrade,
  dupeFinishes,
  findDupes,
  isStoppingDupe,
  prepareDupeCandidates,
  prepareDupeShade,
  summarizeDupes,
  type DupeShade,
} from "./dupes";
import { confidenceForDistance } from "./thresholds";

const distance = (a: string, b: string) => dupeDistance(hexToOklab(a), hexToOklab(b));
const colorGrade = (a: string, b: string) => dupeColorGrade(distance(a, b));

/** The best dupe grade of adding `target` while owning `owned`, or null. */
function grade(target: Omit<DupeShade, "shadeId">, owned: Omit<DupeShade, "shadeId">) {
  const prepared = prepareDupeShade({ shadeId: "new", ...target });
  assert.ok(prepared);
  return findDupes(prepared, prepareDupeCandidates([{ shadeId: "1", ...owned }])).dupes[0]?.grade ?? null;
}
const creme = (vendorHex: string) => ({ vendorHex, finishes: ["creme"] });

/** Pairs of catalog colors judged by eye, side by side (#1041). */
const LOOK_THE_SAME: [string, string][] = [
  ["#1A3E5D", "#1B3A5D"],
  ["#1B3A3D", "#1B3A34"],
  ["#003B5C", "#0D3B66"],
  ["#D6C3E0", "#D8BFD8"],
  ["#D8C8D3", "#D6C1D0"],
  ["#B0B3B5", "#B7B9B7"],
  ["#D18F9B", "#D68A9D"],
  ["#A76D3D", "#A76D2D"],
  ["#A7A8AA", "#AFAFAF"],
  ["#A8D94B", "#B3D94C"],
  ["#F76B30", "#FF6F20"],
  ["#39B54A", "#00B140"],
  ["#9B1B2A", "#9B1B30"],
  ["#A3C6E0", "#A3C1E0"],
  ["#E0E0E0", "#D3D3D3"],
];
/** The same, and every one of them within the old 0.05 or 0.10 of plain OKLAB distance. */
const LOOK_DIFFERENT: [string, string, string][] = [
  ["dusty rose, lavender (the audit's pair)", "#D4A0A0", "#B4A7D6"],
  ["pale pink, pale grey", "#F1D3D3", "#D3D3D3"],
  ["grey, pale lilac", "#D7D9DB", "#E6D8E6"],
  ["grey, lilac", "#D1D1D1", "#D6C3D6"],
  ["pink, peach", "#EAB8C8", "#F1B2B2"],
  ["pink, lilac", "#E8C8D4", "#D6CDE6"],
  ["silver, pale blue", "#C0C0C0", "#A8C8D4"],
  ["beige, sage", "#B7B09D", "#A8B8B0"],
  ["navy, near black", "#1A1A2E", "#1B1B1B"],
  ["navy, black", "#1A1E3F", "#0A0A0A"],
  ["navy, charcoal", "#1A1E3F", "#1C1C1C"],
  ["dark plum, dark brown", "#4B1F3D", "#4B2C2C"],
  ["burgundy, near-black brown", "#4B1F24", "#3B2A2A"],
  ["taupe grey, olive", "#7D7B6D", "#8B7B5B"],
  ["red, orange-red", "#FF3C3C", "#FF5733"],
  ["mint, turquoise", "#4ED1B5", "#3DD6D6"],
  ["brown, red", "#7B4B3A", "#9B1B30"],
];

describe("dupeDistance (#1041)", () => {
  it("calls colors close that look the same side by side", () => {
    for (const [a, b] of LOOK_THE_SAME) {
      assert.equal(colorGrade(a, b), "high", `${a} ${b} is ${distance(a, b).toFixed(3)}`);
    }
  });

  it("never calls colors close that plainly differ, all of which plain OKLAB graded a dupe or nearly", () => {
    for (const [what, a, b] of LOOK_DIFFERENT) {
      assert.ok(colorDistance(a, b) < 0.13, what);
      assert.notEqual(colorGrade(a, b), "high", `${what}: ${distance(a, b).toFixed(3)}`);
    }
  });

  it("does not even call pale colors of another tint similar", () => {
    assert.equal(colorGrade("#D1D1D1", "#D6C3D6"), "low", "grey, lilac");
    assert.equal(colorGrade("#F1D3D3", "#D3D3D3"), "low", "pale pink, pale grey");
    assert.equal(colorGrade("#F1C6D2", "#F1D3D3"), "medium", "two pale pinks are similar");
  });

  it("does not even call the audit's lavender similar to its dusty rose", () => {
    assert.equal(confidenceForDistance(colorDistance("#D4A0A0", "#B4A7D6")), "medium", "what it was");
    assert.equal(colorGrade("#D4A0A0", "#B4A7D6"), "low");
  });

  it("knows a black creme from another store's hex, which plain OKLAB puts far apart", () => {
    assert.equal(confidenceForDistance(colorDistance("#000000", "#0A0A0A")), "low", "what it was");
    assert.equal(colorGrade("#000000", "#0A0A0A"), "high");
  });

  it("is the same both ways round, and 0 for one color", () => {
    for (const [, a, b] of LOOK_DIFFERENT) assert.equal(distance(a, b), distance(b, a));
    assert.equal(distance("#C4113C", "#C4113C"), 0);
  });
});

/**
 * Catalog colors at the edge of a grade, each of which moves when the constant it is named for does.
 * A change of a constant is a change of the rule: judge pairs by eye first (docs/agents/color.md).
 */
const PINNED: [holds: string, a: string, b: string, grade: string][] = [
  ["the extra weight of a pale tint: rose white, grey blue", "#E8D3D0", "#D7D9E0", "low"],
  ["the extra weight of a pale tint: ivory, pale mauve", "#EAE8D5", "#EAE6E9", "low"],
  ["the weight of tint, not less: blue, slate", "#4B3D5B", "#5C3A4D", "low"],
  ["the weight of tint, not less: two oranges", "#C76A3D", "#D95F0E", "low"],
  ["the weight of tint, not more: two blues", "#3B8DBF", "#5B8DB1", "medium"],
  ["the weight of tint, not more: two navies", "#1E1E4F", "#1A1E3B", "medium"],
  ["where dark begins, not lower: two dark reds", "#4A0000", "#5B1F1F", "medium"],
  ["where dark begins, not higher: plum, dark plum", "#5B2E6D", "#3B0B4D", "low"],
  ["lightness between blacks counts little", "#0A0A0A", "#1F1F1F", "high"],
  ["but it counts: black, charcoal black", "#000000", "#1C1C1C", "medium"],
  ["the close limit, just inside", "#5B3F8D", "#5B4B9A", "high"],
  ["the close limit, just outside", "#E0E0E0", "#D7D1D1", "medium"],
  ["the similar limit, just inside", "#7C2A2A", "#8B1A1A", "medium"],
  ["the similar limit, just outside", "#4B4B4B", "#4B5B4E", "low"],
];

describe("the constants of dupeDistance and its limits", () => {
  for (const [holds, a, b, expected] of PINNED) {
    it(`${holds}: ${a} ${b} is ${expected}`, () => assert.equal(colorGrade(a, b), expected, distance(a, b).toFixed(4)));
  }

  it("has pairs close to each limit on both sides", () => {
    const near = (limit: number) => PINNED.map(([, a, b]) => distance(a, b) - limit).filter((d) => Math.abs(d) < 0.001);
    for (const limit of [DUPE_CLOSE_MAX_DISTANCE, DUPE_SIMILAR_MAX_DISTANCE]) {
      assert.ok(near(limit).some((d) => d <= 0) && near(limit).some((d) => d > 0), String(limit));
    }
  });

  it("agrees with the 80 pairs judged by eye: nothing different is close, and what it misses is similar", () => {
    const { pairs } = JSON.parse(readFileSync(new URL("../../testdata/dupe-judged-pairs.json", import.meta.url), "utf8")) as {
      pairs: { a: string; b: string; judged: "same" | "unsure" | "different" }[];
    };
    const count = (judged: string, grade?: string) =>
      pairs.filter((pair) => pair.judged === judged && (!grade || colorGrade(pair.a, pair.b) === grade)).length;
    assert.deepEqual([count("same"), count("unsure"), count("different")], [20, 14, 46]);
    assert.equal(count("different", "high"), 0);
    assert.equal(count("same", "high"), 16);
    assert.equal(count("same", "medium"), 4);
  });
});

describe("dupeDistance has no jumps", () => {
  const color = (L: number, C: number, degrees: number): OKLab => {
    const h = (degrees * Math.PI) / 180;
    return { L, a: C * Math.cos(h), b: C * Math.sin(h) };
  };

  it("changes by at most 6 times what a color moved, over all of lightness and chroma", () => {
    const step = 0.002;
    for (const [bL, bC, bh] of [[0.05, 0.01, 0], [0.29, 0.05, 280], [0.31, 0.05, 20], [0.6, 0.12, 150], [0.75, 0.03, 330], [0.9, 0.02, 90]]) {
      const b = color(bL, bC, bh);
      for (const hue of [0, 90, 200, 300]) {
        for (let at = 0; at <= 1; at += step) {
          for (const fixed of [0.005, 0.03, 0.119, 0.2]) {
            const overL = Math.abs(dupeDistance(color(at, fixed, hue), b) - dupeDistance(color(at + step, fixed, hue), b));
            assert.ok(overL <= 6 * step, `lightness ${at.toFixed(3)}, chroma ${fixed}, hue ${hue}: ${overL}`);
          }
          if (at > 0.3) continue;
          for (const fixed of [0.1, 0.299, 0.68, 0.75, 0.82, 0.95]) {
            const overC = Math.abs(dupeDistance(color(fixed, at, hue), b) - dupeDistance(color(fixed, at + step, hue), b));
            assert.ok(overC <= 6 * step, `chroma ${at.toFixed(3)}, lightness ${fixed}, hue ${hue}: ${overC}`);
          }
        }
      }
    }
  });

  it("grades two colors one RGB step apart alike, except right at a limit", () => {
    // Fixed numbers, so that a failure can be repeated.
    let seed = 1041;
    const next = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
    const hex = (rgb: number[]) => `#${rgb.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
    let changes = 0;
    for (let i = 0; i < 20_000; i++) {
      const a = [next(256), next(256), next(256)];
      const b = a.map((value) => Math.min(255, Math.max(0, value + next(41) - 20)));
      const moved = [...a];
      const channel = next(3);
      moved[channel] += moved[channel] < 255 ? 1 : -1;
      const [before, after] = [distance(hex(a), hex(b)), distance(hex(moved), hex(b))];
      const stepSize = colorDistance(hex(a), hex(moved));
      assert.ok(Math.abs(before - after) <= 6 * stepSize + 1e-12, `${hex(a)} ${hex(moved)} ${hex(b)}`);
      if (dupeColorGrade(before) === dupeColorGrade(after)) continue;
      changes += 1;
      const atLimit = [DUPE_CLOSE_MAX_DISTANCE, DUPE_SIMILAR_MAX_DISTANCE].some((limit) => Math.abs(before - limit) <= 6 * stepSize);
      assert.ok(atLimit, `${hex(a)} ${hex(moved)} ${hex(b)}`);
    }
    assert.ok(changes > 50, `only ${changes} pairs were near a limit`);
  });
});

describe("the dupe rule, with finish (#1041)", () => {
  it("stops an add only for the closest grade", () => {
    assert.equal(DUPE_STOP_GRADE, "high");
    assert.equal(isStoppingDupe({ grade: "high" }), true);
    assert.equal(isStoppingDupe({ grade: "medium" }), false);
    assert.equal(isStoppingDupe(null), false);
  });

  it("still stops at a true dupe", () => {
    assert.equal(grade(creme("#9B1B2A"), creme("#9B1B30")), "high");
    assert.equal(grade(creme("#000000"), creme("#0A0A0A")), "high");
    assert.equal(grade(creme("#D5006D"), { vendorHex: "#D5006D", finishes: ["jelly"] }), "high");
    assert.equal(
      grade({ vendorHex: "#A76B9A", finishes: ["flake", "jelly"] }, { vendorHex: "#A76D9A", finishes: ["flake"] }),
      "high",
      "a see-through or solid base is not an effect"
    );
    assert.equal(
      grade({ vendorHex: "#A76B9A", finishes: ["shimmer", "magnetic"] }, { vendorHex: "#A76B9A", finishes: ["magnetic"] }),
      "high",
      "a magnetic polish shimmers, listed or not"
    );
  });

  it("does not hide a dupe because a finish is not known", () => {
    assert.equal(grade(creme("#9B1B2A"), { vendorHex: "#9B1B30", finishes: [] }), "high");
  });

  it("never stops for another finish of the same color", () => {
    for (const finishes of [["glitter"], ["holographic"], ["matte"], ["thermal"], ["shimmer", "creme"], ["creme", "glitter"]]) {
      assert.equal(grade(creme("#B0303A"), { vendorHex: "#B0303A", finishes }), "medium", finishes.join("+"));
    }
    assert.equal(
      grade({ vendorHex: "#A77BCA", finishes: ["shimmer"] }, { vendorHex: "#A77BCA", finishes: ["holographic", "shimmer"] }),
      "medium",
      "one of the two is holographic"
    );
    for (const finish of ["magnetic", "multichrome", "duochrome"]) {
      assert.equal(grade({ vendorHex: "#4B0082", finishes: ["shimmer"] }, { vendorHex: "#4B0082", finishes: [finish, "shimmer"] }), "medium", finish);
    }
  });

  it("compares finishes as sets: the order a shop lists them in changes nothing", () => {
    const of = (a: string[], b: string[]) => grade({ vendorHex: "#4B0082", finishes: a }, { vendorHex: "#4B0082", finishes: b });
    // Decided on purpose: the same visible effect is the same look, whatever base it lies in.
    const decided: [string[], string[], string][] = [
      [["glitter", "creme"], ["flake"], "high"],
      [["creme", "glitter"], ["flake"], "high"],
      [["jelly", "flake"], ["glitter"], "high"],
      [["creme", "shimmer"], ["metallic"], "high"],
      [["creme"], ["glitter", "creme"], "medium"],
      [["shimmer", "holographic"], ["shimmer"], "medium"],
      [["glitter", "holographic"], ["holographic"], "medium"],
    ];
    for (const [a, b, expected] of decided) {
      for (const left of [a, [...a].reverse()]) {
        for (const right of [b, [...b].reverse()]) {
          assert.equal(of(left, right), expected, `${left} / ${right}`);
          assert.equal(of(right, left), expected, `${right} / ${left}`);
          assert.deepEqual(dupeFinishes(left, right), dupeFinishes(a, b));
        }
      }
    }
  });

  it("names how the finishes relate", () => {
    const relation = (a: string[], b: string[]) => dupeFinishes(a, b).compatibility;
    assert.equal(relation(["holographic", "shimmer"], ["shimmer", "holographic"]), "same");
    assert.equal(relation(["creme"], ["jelly"]), "compatible");
    assert.equal(relation(["shimmer"], ["holographic", "shimmer"]), "compatible", "a finish in common");
    assert.equal(relation(["shimmer"], ["magnetic"]), "compatible", "one family");
    assert.equal(relation(["creme"], ["jelly", "glitter"]), "different", "a solid base is nothing in common");
    assert.equal(relation(["creme"], []), "unknown");
    assert.equal(relation(["creme"], ["velvet"]), "unknown", "a finish without a family");
  });

  it("never takes a topper for a dupe of a color, whichever field says it is one", () => {
    const silver = creme("#E0E0E0");
    assert.equal(grade(silver, { vendorHex: "#E0E0E0", productCategory: "topper", finishes: ["glitter"] }), null);
    assert.equal(grade({ vendorHex: "#E0E0E0", finishes: ["flake"] }, { vendorHex: "#E0E0E0", finishes: ["topper"] }), null);
    assert.equal(
      grade({ vendorHex: "#E0E0E0", finishes: ["topper"] }, { vendorHex: "#E0E0E0", productCategory: "topper", finishes: ["topper"] }),
      "high",
      "two toppers"
    );
  });

  it("counts apart what stops an add and what is only similar", () => {
    const target = prepareDupeShade({ shadeId: "new", ...creme("#9B1B2A") });
    assert.ok(target);
    const { dupes } = findDupes(
      target,
      prepareDupeCandidates([
        { shadeId: "1", ...creme("#9B1B30") },
        { shadeId: "2", vendorHex: "#9B1B2A", finishes: ["glitter"] },
        { shadeId: "3", ...creme("#7B4B3A") },
      ])
    );
    const hint = summarizeDupes("new", dupes);
    assert.deepEqual([hint.dupeCount, hint.highCount], [2, 1]);
  });
});
