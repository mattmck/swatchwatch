import type { CSSProperties } from "react";
import { hexToOklch, oklchToHex } from "@/lib/color-utils";
import { hexToOklab, type ColorFamily, type OwnedSummaryStats } from "swatchwatch-shared";

/** How a finish is painted on a tip and on the polish page (`.polish-paint[data-paint=…]` in globals.css). */
export type Paint =
  | "creme"
  | "matte"
  | "jelly"
  | "shimmer"
  | "glitter"
  | "flake"
  | "metallic"
  | "holographic"
  | "multichrome"
  | "magnetic";

/** The finish that changes the look most wins: a holographic glitter reads as holographic. */
const PAINT_BY_FINISH: ReadonlyArray<readonly [string, Paint]> = [
  ["multichrome", "multichrome"],
  ["duochrome", "multichrome"],
  ["holographic", "holographic"],
  ["magnetic", "magnetic"],
  ["glitter", "glitter"],
  ["flake", "flake"],
  ["metallic", "metallic"],
  ["shimmer", "shimmer"],
  ["matte", "matte"],
  ["jelly", "jelly"],
  ["sheer", "jelly"],
  ["crelly", "jelly"],
];

export function paintFor(finishes: readonly string[]): Paint {
  return PAINT_BY_FINISH.find(([finish]) => finishes.includes(finish))?.[1] ?? "creme";
}

/**
 * The custom properties `.polish-paint` needs for a color. The two shifted hues of a multichrome are
 * computed here: Safari before 18 drops a CSS relative color that adds a plain number to a hue.
 */
export function paintStyle(hex: string, paint: Paint): CSSProperties {
  const style: Record<string, string> = { "--paint": hex };
  if (paint === "multichrome" && /^#[0-9a-f]{6}$/i.test(hex)) {
    const { L, C, h } = hexToOklch(hex);
    const hue = Number.isNaN(h) ? 0 : h;
    [70, 130].forEach((turn, index) => {
      style[`--paint-shift-${index + 1}`] = oklchToHex({ L, C: Math.max(C, 0.12), h: (hue + turn) % 360 });
    });
  }
  return style as CSSProperties;
}

function luminance(hex: string): number {
  const channel = (at: number) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

const BLACK = "#000000";

export function contrastRatio(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

/** White or black, whichever reads better on the color: at least 4.5:1 on every `#rrggbb`. */
export function inkOn(hex: string): string {
  return contrastRatio(hex, "#ffffff") >= contrastRatio(hex, BLACK) ? "#ffffff" : BLACK;
}

export interface RackTip {
  hex: string;
  paint: Paint;
  estimated: boolean;
}

/** Greys, black and white have no hue to sort by: they close the rack. */
const LAST: readonly ColorFamily[] = ["white", "grey", "black"];

/**
 * The collection as a color chart: hue runs along the columns, each column goes light to dark. At
 * most `limit` tips, taken evenly over the hues so the proportions hold.
 */
export function rackOf(colors: OwnedSummaryStats["colors"], rows: number, limit: number): RackTip[] {
  const tips = colors
    .filter(({ hex }) => /^#[0-9a-f]{6}$/i.test(hex))
    .map(({ hex, finishes, family, estimated = false }) => {
      const { L, a, b } = hexToOklab(hex);
      const neutral = family ? LAST.indexOf(family) : -1;
      // Red opens the chart: hues just below 360 are pinks, which close it.
      const hue = (Math.atan2(b, a) * 180) / Math.PI;
      return { hex, paint: paintFor(finishes), estimated, L, order: neutral >= 0 ? 1000 + neutral : (hue + 345) % 360 };
    });
  tips.sort((x, y) => x.order - y.order || y.L - x.L);
  const shown = tips.length <= limit ? tips : Array.from({ length: limit }, (_, i) => tips[Math.floor((i * tips.length) / limit)]);
  const chart: typeof shown = [];
  for (let at = 0; at < shown.length; at += rows) chart.push(...shown.slice(at, at + rows).sort((x, y) => y.L - x.L));
  return chart.map(({ hex, paint, estimated }) => ({ hex, paint, estimated }));
}
