import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HUE_FAMILY_ORDER, LIGHTNESS_BAND_ORDER, type GapCellSupply, type Polish } from "swatchwatch-shared";
import { buildGapMap, placePolishes, readableTextOn, squaresToFill } from "./gaps";

function polish(id: string, extra: Partial<Polish> = {}): Polish {
  return { id, shadeId: id, userId: "1", brand: "B", name: `P${id}`, status: "owned", createdAt: "", updatedAt: "", ...extra } as Polish;
}
const squares = (hexes: string[]) => buildGapMap(hexes).rows.flatMap((row) => row.squares);

describe("placePolishes", () => {
  it("counts every owned color polish once, two of the same color too", () => {
    const { placed, hexes, withoutColor } = placePolishes([
      polish("a", { vendorHex: "#c0392b" }),
      polish("same", { vendorHex: "#C0392B" }),
      polish("topper", { vendorHex: "#00AA00", productCategory: "topper" }),
      polish("wish", { vendorHex: "#0000FF", status: "wishlist" }),
      polish("bad", { vendorHex: "nope" }),
      polish("none"),
    ]);
    assert.deepEqual(placed.map((p) => p.polish.id), ["a", "same"]);
    assert.deepEqual(hexes, ["#C0392B", "#C0392B"]);
    assert.equal(withoutColor, 2);
  });

  it("uses the display color, and says when it is only a guess from the name", () => {
    const { placed, hexes } = placePolishes([
      polish("1", { nameHex: "#0000FF", detectedHex: "#C0392B" }),
      polish("2", { nameHex: "#0000FF" }),
    ]);
    assert.deepEqual(hexes, ["#C0392B", "#0000FF"]);
    assert.deepEqual(placed.map((p) => p.estimated), [false, true]);
  });
});

describe("buildGapMap", () => {
  it("has a row per hue family and a square per lightness, that add up to the collection", () => {
    const { placed, hexes } = placePolishes(["#C0392B", "#C0392B", "#008B8B", "#FFFFFF"].map((vendorHex, i) => polish(String(i), { vendorHex })));
    const map = buildGapMap(hexes);
    assert.equal(map.rows.length, HUE_FAMILY_ORDER.length);
    assert.ok(map.rows.every((row) => row.squares.length === LIGHTNESS_BAND_ORDER.length));
    for (const square of map.byKey.values()) {
      assert.equal(square.count, placed.filter((p) => p.squareKey === square.key).length, square.key);
    }
    assert.equal([...map.byKey.values()].reduce((sum, s) => sum + s.count, 0), 4);
    assert.equal(map.noneCount + map.fewCount + squares(hexes).filter((s) => s.state === "covered").length, 40);
  });

  it("names each square for a screen reader, with the right plural", () => {
    const labels = squares(["#C0392B", "#008B8B", ...Array.from({ length: 30 }, () => "#000000")]).map((s) => s.label);
    assert.ok(labels.includes("Reds, medium: 1 polish, just a few"), labels.join("\n"));
    assert.ok(labels.includes("Neutrals, dark: 30 polishes"));
    assert.ok(labels.includes("Greens, dark: none yet"));
  });
});

describe("squaresToFill", () => {
  const supply = (cells: Record<string, GapCellSupply>) => cells;

  it("names only squares the catalog can fill with a measured color", () => {
    const map = buildGapMap(["#C0392B"]);
    const names = squaresToFill(
      map,
      supply({
        "blues-teals:dark": { available: 40, measured: 30 },
        "greens:dark": { available: 5, measured: 0 },
        "pinks-magentas:light": { available: 90, measured: 80 },
      }),
    ).map((s) => s.name);
    assert.deepEqual(names, ["Light pinks/magentas", "Dark blues/teals"]);
  });

  it("names nothing when the catalog has nothing", () => {
    assert.deepEqual(squaresToFill(buildGapMap([]), {}), []);
  });
});

describe("readableTextOn", () => {
  it("picks black on light and white on dark", () => {
    assert.equal(readableTextOn("#FFFFFF"), "#000000");
    assert.equal(readableTextOn("#1A0A0A"), "#FFFFFF");
  });
});
