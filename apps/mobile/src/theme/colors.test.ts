import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildColors, buttonColors, chipColors } from "./colors";

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
const alphaOf = (hex: string) => (hex.length === 9 ? parseInt(hex.slice(7), 16) / 255 : 1);

function luminance(rgb: number[]): number {
  const [r, g, b] = rgb.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast of `fg` on `bg`, with `bg` laid over `under` when it is see-through. */
function contrast(fg: string, bg: string, under: string): number {
  const alpha = bg === "transparent" ? 0 : alphaOf(bg);
  const base = channels(under);
  const fill = bg === "transparent" ? base : channels(bg).map((c, i) => c * alpha + base[i] * (1 - alpha));
  const [low, high] = [luminance(channels(fg)), luminance(fill)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

const MIN_TEXT_CONTRAST = 4.5;

for (const scheme of ["light", "dark"] as const) {
  describe(`text on its fill, ${scheme} theme`, () => {
    const colors = buildColors(scheme);
    const readable = (what: string, fg: string, bg: string) => {
      // Buttons and chips sit on the page and on cards.
      for (const under of [colors.background, colors.card]) {
        const ratio = contrast(fg, bg, under);
        assert.ok(ratio >= MIN_TEXT_CONTRAST, `${what}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
      }
    };

    for (const [variant, { fg, bg }] of Object.entries(buttonColors(scheme, colors))) {
      it(`${variant} button`, () => readable(variant, fg, bg));
    }
    for (const [tone, { fg, bg }] of Object.entries(chipColors(scheme, colors))) {
      it(`${tone} chip`, () => readable(tone, fg, bg));
    }
    it("selected chip", () => readable("selected", colors.primaryForeground, colors.primary));
    it("error banner", () => readable("error", colors.destructive, colors.destructiveSurface));
  });
}

it("the brand button is still the brand pink", () => {
  const colors = buildColors("light");
  assert.equal(buttonColors("light", colors).brand.bg, colors.brand.pink);
});

it("measures as WCAG does: white on the brand pink, the pair this replaced", () => {
  assert.equal(contrast("#ffffff", "#ff4fb8", "#ffffff").toFixed(2), "2.97");
});
