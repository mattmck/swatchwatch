import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Polish } from "../types/polish";
import type { LookStepRole } from "../types/looks";
import { oklabToHex } from "../color/oklab";
import { describeHexColor } from "./color-words";
import { describeLook, stepColorWord } from "./describe";
import { applyStepSwap, DEFAULT_VIBE, LOOK_TEMPLATES, recommendLooks } from "./recommend";

const step = (label: string, hex: string, extra: { targetHex?: string; targetName?: string } = {}) => {
  const role: LookStepRole = label === "Base" ? "base" : label === "Topper" ? "topper" : "accent";
  return { role, label, hex, ...extra };
};

describe("describeLook", () => {
  it("names the colors of the polishes in the look (the second audit's Pink Sparkle, Berry Gradient and Milk Bath)", () => {
    assert.equal(
      describeLook([step("Base", "#C8A2C8"), step("Accent nail", "#F0E6FF"), step("Tip", "#E8734A"), step("Topper", "#C0C0C0")]),
      "Light purple nails with coral tips and one pale purple accent nail, under a topper."
    );
    assert.equal(
      describeLook([step("Base", "#9B111E"), step("Gradient", "#C4113C"), step("Accent nail", "#4A0000")]),
      "Dark red melting into red, with one deeper red accent nail."
    );
    assert.doesNotMatch(describeLook([step("Base", "#F5F0EB"), step("Accent nail", "#F4C2C2"), step("Tip", "#D4A0A0"), step("Topper", "#C0C0C0")]), /sage|green|flakes/);
  });

  it("says where each color goes, for every style", () => {
    assert.equal(describeLook([step("Base", "#000000")]), "Black nails.");
    assert.equal(describeLook([step("Base", "#000000"), step("Tip", "#FFFFFF")]), "Black nails with white tips.");
    assert.equal(
      describeLook([step("Base", "#1B1F4B"), step("Fade", "#5B2A86"), step("Nebula", "#A8307A"), step("Topper", "#C9C9FF")]),
      "Dark blue melting into dark purple and pink, under a topper."
    );
    assert.equal(
      describeLook([step("Base", "#1E4D3A"), step("Accent nail", "#F4C2C2"), step("Second accent", "#1F3A93")]),
      "Dark green on most nails, with pale pink and dark blue in between."
    );
    assert.equal(describeLook([step("Tip", "#FFFFFF")]), "");
    // A saved label is text a client sent: any other one is a nail of its own.
    for (const label of ["Pinky", "constructor", "__proto__"]) {
      assert.equal(describeLook([step("Base", "#000000"), step(label, "#FFFFFF")]), "Black nails with one white accent nail.");
    }
  });

  it("tells two steps of the same word apart by which is lighter", () => {
    assert.equal(describeLook([step("Base", "#F4C2C2"), step("Tip", "#FBDDE0")]), "Pale pink nails with lighter pink tips.");
    assert.equal(describeLook([step("Base", "#A5385C"), step("Gradient", "#C2185B")]), "Pink melting into a lighter pink.");
  });

  it("never says one word for two colors, whichever steps they are", () => {
    const same = (word: string, ...hexes: string[]) => assert.deepEqual(new Set(hexes.map(describeHexColor)), new Set([word]), "setup");
    const [blue, deeperBlue] = [oklabToHex({ L: 0.55, a: -0.03, b: -0.18 }), oklabToHex({ L: 0.5, a: -0.03, b: -0.18 })];
    same("blue", blue, deeperBlue);
    assert.equal(
      describeLook([step("Base", "#000000"), step("Tip", blue), step("Accent nail", deeperBlue)]),
      "Black nails with blue tips and one deeper blue accent nail."
    );
    // As light as each other.
    const [brown, other] = [oklabToHex({ L: 0.5, a: 0.05, b: 0.05 }), oklabToHex({ L: 0.5, a: 0.01, b: 0.08 })];
    same("brown", brown, other);
    assert.equal(describeLook([step("Base", brown), step("Tip", other)]), "Brown nails with tips in another brown.");
    assert.equal(describeLook([step("Base", brown), step("Accent nail", other)]), "Brown nails with one accent nail in another brown.");
    assert.equal(describeLook([step("Base", brown), step("Gradient", other)]), "Brown melting into another brown.");
    const reds = [0.58, 0.53, 0.48].map((L) => oklabToHex({ L, a: 0.17, b: 0.08 }));
    same("red", ...reds);
    assert.equal(
      describeLook([step("Base", reds[0]), step("Tip", reds[1]), step("Accent nail", reds[2])]),
      "Red nails with deeper red tips and one even deeper red accent nail."
    );
  });

  it("uses a set's own name only while the color still counts as that one", () => {
    const wanted = { targetHex: "#12161F", targetName: "midnight black" };
    assert.equal(stepColorWord(step("Tip", "#050505", wanted)), "midnight black");
    assert.equal(stepColorWord(step("Tip", "#E8734A", wanted)), "coral");
  });

  it("follows the chosen polishes, in every look, and a swap", () => {
    const hexes = ["#C4113C", "#F4C2C2", "#008080", "#C9A0DC", "#3B1F2B", "#B4A7D6", "#4A0000", "#F5F0EB", "#0A0A0A", "#E8734A", "#C8A2C8", "#98FF98", "#D4A0A0"];
    const owned = hexes.map((vendorHex, i) => ({ id: String(i + 1), brand: "B", name: `S${i}`, vendorHex, finishes: ["creme"], status: "owned" }) as Polish);
    let accents = 0;
    for (const template of LOOK_TEMPLATES) {
      const { looks } = recommendLooks({ polishes: owned, vibe: DEFAULT_VIBE, seed: 1, templateIds: [template.id] });
      for (const look of looks) {
        for (const s of look.steps.filter((s) => s.role !== "topper")) {
          const word = describeHexColor(s.hex).replace(/^(pale|light|dark|deep) /, "");
          assert.match(look.description.toLowerCase(), new RegExp(word), `${look.name}: ${look.description}`);
          accents++;
        }
        const swapped = applyStepSwap(look, 0, { ...owned[2], id: "99" });
        assert.match(swapped.description, /^Teal/, look.name);
      }
    }
    assert.ok(accents > 30, "setup");
  });
});
