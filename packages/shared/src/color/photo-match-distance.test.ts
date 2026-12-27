import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { colorDistance, hexToOklab } from "./oklab";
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
  it("is the plain OKLAB distance where there is color, and in the dark", () => {
    for (const [photo, polish] of [
      ["#E8664D", "#D9534F"],
      ["#1F6FB2", "#2A7FC4"],
      ["#0A0A0A", "#1B1B3D"],
    ]) {
      assert.ok(Math.abs(distance(photo, polish) - colorDistance(photo, polish)) < 1e-9, `${photo} ${polish}`);
    }
  });
});
