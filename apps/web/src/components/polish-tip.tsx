"use client";

import type { CSSProperties } from "react";
import {
  classifyColorFamily,
  COLOR_FAMILY_LABELS,
  describeTwoColors,
  isEstimatedDisplayHex,
  resolveDisplayHex,
  resolvePolishFinishes,
  resolveProductCategory,
  type Polish,
  type TwoColors,
} from "swatchwatch-shared";
import { paintFor, paintStyle, type Paint } from "@/lib/polish-paint";
import { useTwoColors } from "@/lib/use-two-colors";
import { cn } from "@/lib/utils";

const SIZES = {
  xs: "w-3.5",
  sm: "w-5",
  md: "w-8",
  lg: "w-11",
  xl: "w-16",
  fill: "w-full",
} as const;

interface TipLook {
  size?: keyof typeof SIZES;
  className?: string;
}

interface PolishTipProps extends TipLook {
  /** The display hex; without one the tip is an empty outline. */
  hex?: string | null;
  /** Finishes as recorded; none, or none we can draw, is a plain gloss. */
  finishes?: readonly string[];
  /** Overrides the paint `finishes` would give (the dashboard's rack has it ready). */
  paint?: Paint;
  /** Glitter in a clear base, with no color of its own. */
  topper?: boolean;
  /** The color is only a guess from the name: no gloss, and a dashed edge. */
  estimated?: boolean;
  /** What a screen reader says for it; without one it is decorative. */
  label?: string;
  /** Painted on the color and under the shine, as a CSS background (`lib/look-hand.ts`). */
  art?: CSSProperties;
  /** Both colors of a thermal (`useTwoColors`): two flat halves without the finish, the first one top left. */
  colors?: TwoColors | null;
}

/** Flat to the diagonal and flat after it: nothing lies between the two colors of a thermal (#1070). */
function halves({ first, extra }: TwoColors): CSSProperties {
  return { backgroundImage: `linear-gradient(to bottom right, ${first.hex} 50%, ${extra.hex} 50%)` };
}

/**
 * A polish, painted on a nail tip: its own color, with the finish as light on top. The one shape in
 * the app that is only ever used for a polish. For a whole polish use `PolishSwatch`.
 */
export function PolishTip({ hex, finishes = [], paint, topper = false, estimated = false, label, art, colors, size = "md", className }: PolishTipProps) {
  const color = topper ? null : hex;
  const pair = color ? colors : null;
  const finish = paint ?? paintFor(finishes);
  // Glitter or a rainbow over two colors would hide which two they are: only the gloss, or none on a matte.
  const look: Paint = topper ? "glitter" : pair && finish !== "matte" ? "creme" : finish;
  return (
    <span
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
      data-paint={topper || color ? look : undefined}
      data-estimated={color && estimated ? "" : undefined}
      className={cn("polish-tip block aspect-[5/7] shrink-0", SIZES[size], (color || topper) && "polish-paint", className)}
      data-two-colors={pair ? "" : undefined}
      style={color ? { ...(pair && halves(pair)), ...art, ...paintStyle(color, look) } : undefined}
    />
  );
}

type SwatchPolish = Pick<
  Polish,
  "vendorHex" | "detectedHex" | "nameHex" | "finish" | "finishes" | "colorFamily" | "productCategory" | "extraColors"
>;

/**
 * The color in words, since nothing may rest on seeing it: "Pink", "Pink, guessed from the name", or both of
 * a thermal, "Dark purple when cold, pale pink when warm".
 */
function swatchLabel(polish: SwatchPolish, colors: TwoColors | null): string {
  if (resolveProductCategory(polish.productCategory) === "topper") return "Topper, no color of its own";
  if (!resolveDisplayHex(polish)) return "Color not known";
  if (colors) return describeTwoColors(colors);
  const family = polish.colorFamily ?? classifyColorFamily(polish);
  const color = family ? COLOR_FAMILY_LABELS[family] : "Color";
  return isEstimatedDisplayHex(polish) ? `${color}, guessed from the name` : color;
}

/** The color in words, for a link: after the name, so the name is what a screen reader says first. */
export function SwatchWords({ polish }: { polish: SwatchPolish }) {
  const colors = useTwoColors()(polish);
  return <span className="sr-only">, {swatchLabel(polish, colors)}</span>;
}

/**
 * The tip of a polish, with its color, finish and category taken from it and its color said in words.
 * `decorative` inside a link or a button, whose name would begin with the color (`SwatchWords` adds it
 * at the end).
 */
export function PolishSwatch({ polish, decorative = false, ...look }: { polish: SwatchPolish; decorative?: boolean } & TipLook) {
  const colors = useTwoColors()(polish);
  return (
    <PolishTip
      hex={resolveDisplayHex(polish)}
      finishes={resolvePolishFinishes(polish)}
      topper={resolveProductCategory(polish.productCategory) === "topper"}
      estimated={isEstimatedDisplayHex(polish)}
      colors={colors}
      label={decorative ? undefined : swatchLabel(polish, colors)}
      {...look}
    />
  );
}
