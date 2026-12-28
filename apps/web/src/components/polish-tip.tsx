import type { CSSProperties } from "react";
import {
  classifyColorFamily,
  COLOR_FAMILY_LABELS,
  isEstimatedDisplayHex,
  resolveDisplayHex,
  resolvePolishFinishes,
  resolveProductCategory,
  type Polish,
} from "swatchwatch-shared";
import { paintFor, paintStyle, type Paint } from "@/lib/polish-paint";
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
}

/**
 * A polish, painted on a nail tip: its own color, with the finish as light on top. The one shape in
 * the app that is only ever used for a polish. For a whole polish use `PolishSwatch`.
 */
export function PolishTip({ hex, finishes = [], paint, topper = false, estimated = false, label, art, size = "md", className }: PolishTipProps) {
  const color = topper ? null : hex;
  const look: Paint = topper ? "glitter" : (paint ?? paintFor(finishes));
  return (
    <span
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
      data-paint={topper || color ? look : undefined}
      data-estimated={color && estimated ? "" : undefined}
      className={cn("polish-tip block aspect-[5/7] shrink-0", SIZES[size], (color || topper) && "polish-paint", className)}
      style={color ? { ...art, ...paintStyle(color, look) } : undefined}
    />
  );
}

type SwatchPolish = Pick<Polish, "vendorHex" | "detectedHex" | "nameHex" | "finish" | "finishes" | "colorFamily" | "productCategory">;

/** The color in words, since nothing may rest on seeing it: "Pink", "Pink, guessed from the name". */
export function swatchLabel(polish: SwatchPolish): string {
  if (resolveProductCategory(polish.productCategory) === "topper") return "Topper, no color of its own";
  if (!resolveDisplayHex(polish)) return "Color not known";
  const family = polish.colorFamily ?? classifyColorFamily(polish);
  const color = family ? COLOR_FAMILY_LABELS[family] : "Color";
  return isEstimatedDisplayHex(polish) ? `${color}, guessed from the name` : color;
}

/** The color in words, for a link: after the name, so the name is what a screen reader says first. */
export function SwatchWords({ polish }: { polish: SwatchPolish }) {
  return <span className="sr-only">, {swatchLabel(polish)}</span>;
}

/**
 * The tip of a polish, with its color, finish and category taken from it and its color said in words.
 * `decorative` inside a link or a button, whose name would begin with the color (`SwatchWords` adds it
 * at the end).
 */
export function PolishSwatch({ polish, decorative = false, ...look }: { polish: SwatchPolish; decorative?: boolean } & TipLook) {
  return (
    <PolishTip
      hex={resolveDisplayHex(polish)}
      finishes={resolvePolishFinishes(polish)}
      topper={resolveProductCategory(polish.productCategory) === "topper"}
      estimated={isEstimatedDisplayHex(polish)}
      label={decorative ? undefined : swatchLabel(polish)}
      {...look}
    />
  );
}
