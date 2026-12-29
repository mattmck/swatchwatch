import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { colorInWords, colorTitle } from "./color-name";

describe("a color in words", () => {
  it("names colors in words, never by hex", () => {
    const names: Record<string, string> = {
      "#C8102E": "Red",
      "#670102": "Dark red",
      "#1B2A4E": "Dark blue",
      "#A9D3F5": "Pale blue",
      "#F5C518": "Yellow",
      "#E3BC9A": "Nude",
      "#7B4A2D": "Brown",
      "#141414": "Black",
      "#FFFFFF": "White",
    };
    for (const [hex, name] of Object.entries(names)) assert.equal(colorTitle(hex), name, hex);
    for (const bad of [null, undefined, "", "red", "#12"]) assert.equal(colorTitle(bad), "Unknown color", String(bad));
    assert.equal(colorInWords("#1B2A4E"), "dark blue");
  });

  it("calls a clear orange-red coral, and leaves red and orange alone (#1016)", () => {
    for (const hex of ["#E8664D", "#E7674E", "#EC5B45", "#FF7F61"]) assert.equal(colorTitle(hex), "Coral", hex);
    for (const hex of ["#C8102E", "#E34234", "#D9534F", "#CD5C5C", "#FF4500"]) assert.equal(colorTitle(hex), "Red", hex);
    assert.equal(colorTitle("#F28500"), "Light orange");
  });
});
