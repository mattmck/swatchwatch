import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Polish } from "swatchwatch-shared";
import { contrastRatio, familyCounts, inkOn, paintFor, rackOf } from "./polish-paint";

const polish = (id: number, vendorHex: string | null, extra: Partial<Polish> = {}) =>
  ({ id: String(id), vendorHex, finishes: ["creme"], productCategory: "color", ...extra }) as unknown as Polish;

describe("inkOn", () => {
  it("reads at 4.5:1 or better on every color", () => {
    for (let r = 0; r < 256; r += 15) for (let g = 0; g < 256; g += 15) for (let b = 0; b < 256; b += 15) {
      const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
      assert.ok(contrastRatio(hex, inkOn(hex)) >= 4.5, `${hex}: ${contrastRatio(hex, inkOn(hex)).toFixed(2)}`);
    }
  });
});

describe("paintFor", () => {
  it("takes the finish that changes the look most, and creme for the rest", () => {
    assert.equal(paintFor(["glitter", "holographic"]), "holographic");
    assert.equal(paintFor(["sheer"]), "jelly");
    assert.equal(paintFor([]), "creme");
    assert.equal(paintFor(["other"]), "creme");
  });
});

describe("rackOf", () => {
  it("runs red, green, blue along the columns, light to dark in each, greys last", () => {
    const tips = rackOf(
      [
        polish(1, "#888888", { colorFamily: "grey" }),
        polish(2, "#1E3A9F"),
        polish(3, "#7A0A0A"),
        polish(4, "#E05050"),
        polish(5, "#7FA8F0"),
        polish(6, "#1F8A3A"),
        polish(7, "#0F4A1E"),
      ],
      2,
      100
    );
    assert.deepEqual(tips.map((tip) => tip.id), ["4", "3", "6", "7", "5", "2", "1"]);
  });

  it("leaves out toppers and polishes without a color, and keeps to the limit", () => {
    const many = Array.from({ length: 50 }, (_, id) => polish(id, "#C2185B"));
    assert.equal(rackOf(many, 3, 20).length, 20);
    assert.equal(rackOf([polish(1, null), polish(2, "#fff000", { productCategory: "topper" })], 3, 20).length, 0);
  });
});

describe("familyCounts", () => {
  it("counts in the filter's order", () => {
    const rows = ["pink", "red", "pink"].map((colorFamily, id) => polish(id, "#C2185B", { colorFamily } as Partial<Polish>));
    assert.deepEqual(familyCounts(rows), [{ family: "red", count: 1 }, { family: "pink", count: 2 }]);
  });
});
