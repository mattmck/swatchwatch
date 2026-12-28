import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

/** Text on the theme's own backgrounds is at least 4.5:1 (WCAG AA), read from `globals.css`. */

type Rgb = [number, number, number];
const css = readFileSync(path.join(__dirname, "../app/globals.css"), "utf8");

/** The tokens of one theme: the block of that selector that holds `--background`. */
function theme(selector: ":root" | ".dark"): string {
  const start = css.indexOf(`\n${selector} {`);
  const block = css.slice(start, css.indexOf("\n}", start));
  assert.ok(start >= 0 && block.includes("--background:"), `globals.css has no theme in "${selector}"`);
  return block;
}

/** Linear sRGB of an opaque token, cut to what a screen can show. */
function color(block: string, token: string): Rgb {
  const value = new RegExp(`--${token}: oklch\\(([\\d.]+) ([\\d.]+) ([\\d.]+)\\)`).exec(block);
  assert.ok(value, `no opaque --${token}`);
  const [L, C, h] = value.slice(1).map(Number);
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

const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function contrast(one: Rgb, other: Rgb): number {
  const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
}

/** Text, and the surfaces it stands on. */
const PAIRS: [text: string, surfaces: string[]][] = [
  ["foreground", ["background", "card", "muted", "accent"]],
  // On `accent`: the date of the look that is chosen to be replaced.
  ["muted-foreground", ["background", "card", "muted", "accent"]],
  ["primary", ["background", "card"]],
  // The one solid color of buttons, which took the place of the brand gradient.
  ["primary-foreground", ["primary"]],
  ["secondary-foreground", ["secondary"]],
  ["accent-foreground", ["accent"]],
  ["popover-foreground", ["popover"]],
  ["destructive", ["background", "card"]],
];

for (const [name, selector] of [["light", ":root"], ["dark", ".dark"]] as const) {
  describe(`theme contrast, ${name}`, () => {
    const block = theme(selector);
    for (const [text, surfaces] of PAIRS) {
      it(`${text} on ${surfaces.join(", ")}`, () => {
        for (const surface of surfaces) {
          const ratio = contrast(color(block, text), color(block, surface));
          assert.ok(ratio >= 4.5, `${ratio.toFixed(2)} on ${surface}`);
        }
      });
    }
  });
}

describe("theme", () => {
  it("paints no text on a gradient, whose contrast changes along it", () => {
    assert.doesNotMatch(css, /gradient-brand|background-clip: text/);
  });
});
