import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { colorDistance, hexToOklab } from "./oklab";
import { dupeDistance } from "./dupe-distance";
import {
  DUPE_STOP_GRADE,
  dupeColorGrade,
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
