import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ColorFamily } from "swatchwatch-shared";
import { contrastRatio, inkOn, paintFor, paintStyle, rackOf } from "./polish-paint";

const color = (hex: string, family: ColorFamily | null = null) => ({ hex, finishes: ["creme"], family });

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

describe("paintStyle", () => {
  it("gives a multichrome two other hues as plain colors, and nothing extra to the rest", () => {
    const style = paintStyle("#C2185B", "multichrome") as Record<string, string>;
    assert.equal(style["--paint"], "#C2185B");
    for (const key of ["--paint-shift-1", "--paint-shift-2"]) assert.match(style[key], /^#[0-9a-f]{6}$/i);
    assert.notEqual(style["--paint-shift-1"], style["--paint-shift-2"]);
    assert.deepEqual(paintStyle("#C2185B", "creme"), { "--paint": "#C2185B" });
  });
});

describe("rackOf", () => {
  it("runs red, green, blue along the columns, light to dark in each, greys last", () => {
    const chart = rackOf(["#888888", "#1E3A9F", "#7A0A0A", "#E05050", "#7FA8F0", "#1F8A3A", "#0F4A1E"].map((hex) => color(hex, hex === "#888888" ? "grey" : null)), 2, 100);
    assert.deepEqual(chart.map((tip) => tip.hex), ["#E05050", "#7A0A0A", "#1F8A3A", "#0F4A1E", "#7FA8F0", "#1E3A9F", "#888888"]);
  });

  it("keeps to the limit and leaves out what is no color", () => {
    assert.equal(rackOf(Array.from({ length: 50 }, () => color("#C2185B")), 3, 20).length, 20);
    assert.equal(rackOf([color("red")], 3, 20).length, 0);
  });
});
