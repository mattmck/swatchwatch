import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

/** Text on the theme's own backgrounds is at least 4.5:1 (WCAG AA), read from `globals.css`. */

type Rgb = [number, number, number];
const css = readFileSync(path.join(__dirname, "../app/globals.css"), "utf8");

/** Linear sRGB of the first `oklch(L C h)` after `start`, cut to what a screen can show. */
function colorAfter(start: string): Rgb {
  const at = css.indexOf(start);
  assert.ok(at >= 0, `globals.css has no "${start}"`);
  const [L, C, h] = /oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/.exec(css.slice(at))!.slice(1).map(Number);
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return linear.map((value) => Math.min(1, Math.max(0, value))) as Rgb;
}

const encode = (value: number) => (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055);
const decode = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function contrast(one: Rgb, other: Rgb): number {
  const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
}

/** `linear-gradient` mixes the encoded values. */
const mix = (from: Rgb, to: Rgb, part: number) =>
  from.map((value, index) => decode(encode(value) * (1 - part) + encode(to[index]) * part)) as Rgb;

const WHITE: Rgb = [1, 1, 1];

describe("theme contrast", () => {
  it("white text anywhere on the brand gradient of buttons", () => {
    assert.match(css, /\.bg-gradient-brand \{\s*background: linear-gradient\(135deg, oklch\([^)]*\) 0%, var\(--brand-purple\) 100%\);/);
    const pink = colorAfter(".bg-gradient-brand {");
    const purple = colorAfter("--brand-purple:");
    for (let step = 0; step <= 20; step += 1) {
      const ratio = contrast(WHITE, mix(pink, purple, step / 20));
      assert.ok(ratio >= 4.5, `${ratio.toFixed(2)} at ${step * 5}%`);
    }
  });

  it("the gradient's pink keeps the hue of the brand's", () => {
    const hue = (start: string) => /oklch\([\d.]+ [\d.]+ ([\d.]+)\)/.exec(css.slice(css.indexOf(start)))![1];
    assert.equal(hue(".bg-gradient-brand {"), hue("--brand-pink:"));
  });

  it("muted text on a muted surface, light", () => {
    const ratio = contrast(colorAfter(":root:not(.dark) .bg-muted {"), colorAfter("--muted:"));
    assert.ok(ratio >= 4.5, ratio.toFixed(2));
  });
});
