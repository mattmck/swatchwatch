import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { colorDistance, hexToOklab, oklabToHex } from "./oklab";
import { photoMatchDistance } from "./photo-match-distance";
import { confidenceForDistance } from "./thresholds";

const distance = (photo: string, polish: string) => photoMatchDistance(hexToOklab(photo), hexToOklab(polish));
const grade = (photo: string, polish: string) => confidenceForDistance(distance(photo, polish));

describe("photoMatchDistance", () => {
  const PALE_GREY = "#D9D5CC";
  it("does not call a pale pink or a lilac similar to a pale grey", () => {
    for (const polish of ["#F4C2C2", "#F0E6FF"]) {
      assert.equal(confidenceForDistance(colorDistance(PALE_GREY, polish)), "medium", `${polish} was "Similar"`);
      assert.equal(grade(PALE_GREY, polish), "low", polish);
      assert.equal(grade(polish, PALE_GREY), "low", `${polish}, the other way round`);
    }
  });
  it("keeps pale shades of one tint close", () => {
    for (const [photo, polish] of [
      [PALE_GREY, "#D5D5D5"],
      [PALE_GREY, "#E5DCC8"],
      [PALE_GREY, "#EAE0D5"],
      ["#F0E6FF", "#E6E6FA"],
      ["#F4C2C2", "#F5CCCC"],
    ]) {
      assert.equal(grade(photo, polish), "high", `${photo} ${polish}`);
    }
  });
  it("is the plain OKLAB distance where either has real color, and up to mid grey", () => {
    for (const [photo, polish] of [
      [PALE_GREY, "#D01020"],
      [PALE_GREY, "#E8664D"],
      ["#D01020", PALE_GREY],
      ["#808080", "#8F7A7A"],
      ["#818181", "#8F7A7A"],
      ["#E8664D", "#D9534F"],
      ["#1F6FB2", "#2A7FC4"],
      ["#0A0A0A", "#1B1B3D"],
    ]) {
      assert.ok(Math.abs(distance(photo, polish) - colorDistance(photo, polish)) < 1e-9, `${photo} ${polish}`);
    }
  });
  it("never jumps: greys and tints one RGB step apart are about as far from a polish", () => {
    // Beyond plain OKLAB, which has steps of its own next to black.
    const extra = (photo: string, polish: string) => distance(photo, polish) - colorDistance(photo, polish);
    const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    for (const polish of ["#8F7A7A", "#C9B3B3", "#F4C2C2", "#F0E6FF", "#D01020"]) {
      for (let value = 0; value < 255; value += 1) {
        const step = Math.abs(extra(hex(value, value, value), polish) - extra(hex(value + 1, value + 1, value + 1), polish));
        assert.ok(step < 0.005, `${polish} beside grey ${value}: ${step}`);
      }
      // More and more color in the photo, past the chroma where the extra weight ends.
      for (let green = 217; green > 60; green -= 1) {
        const step = Math.abs(extra(hex(217, green, green), polish) - extra(hex(217, green - 1, green - 1), polish));
        assert.ok(step < 0.005, `${polish} beside pink ${green}: ${step}`);
      }
    }
    // The reviewer's pair: one step of grey was "Close match" and "Similar".
    assert.equal(grade("#808080", "#8F7A7A"), grade("#818181", "#8F7A7A"));
  });
  it("takes the lightness from the photo's color only, so one list is measured alike", () => {
    const pale = oklabToHex({ L: 0.86, a: 0.0, b: 0.0 });
    const mid = oklabToHex({ L: 0.6, a: 0.03, b: 0.0 });
    assert.ok(distance(pale, mid) > colorDistance(pale, mid) + 0.005);
    assert.ok(Math.abs(distance(mid, pale) - colorDistance(mid, pale)) < 1e-9);
  });
});
