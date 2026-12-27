import { hexToOklab } from "../color/oklab";
import type { LookStepRole } from "../types/looks";
import { describeHexColor } from "./color-words";
import { countsAsColor } from "./counts-as";

/**
 * Where the polishes of a look go, and what the look is in words. Both are read from the steps, so
 * they are true of the polishes in the look now: after a swap, when it was saved, and on a shared page.
 */

/**
 * Where a step goes: `base` on most nails; `nail` on one nail of each hand; `tips`; `fade`, sponged from
 * the base color into this one; `cloud`, a little of it over a fade; `topper` over the rest.
 */
export type StepPlacement = "base" | "nail" | "tips" | "fade" | "cloud" | "topper";

/** By the label of an accent step; any other label is a nail of its own. */
const ACCENT_PLACEMENTS = new Map<string, StepPlacement>([
  ["tip", "tips"],
  ["gradient", "fade"],
  ["fade", "fade"],
  ["nebula", "cloud"],
]);

export function stepPlacement(step: { role: LookStepRole; label: string }): StepPlacement {
  return step.role === "accent" ? (ACCENT_PLACEMENTS.get(step.label.toLowerCase()) ?? "nail") : step.role;
}

/** The steps of a look by where they go, each in the look's order. */
export function stepsByPlacement<T extends { role: LookStepRole; label: string }>(steps: readonly T[]): Record<StepPlacement, T[]> {
  const out: Record<StepPlacement, T[]> = { base: [], nail: [], tips: [], fade: [], cloud: [], topper: [] };
  for (const step of steps) out[stepPlacement(step)].push(step);
  return out;
}

export interface DescribedStep {
  role: LookStepRole;
  label: string;
  /** The color shown. */
  hex: string;
  /** The color the step wants, and the name a trend set gives it. */
  targetHex?: string;
  targetName?: string;
}

/** A step's color in words: the set's own name for it as long as the color still counts as that one. */
export function stepColorWord(step: Pick<DescribedStep, "hex" | "targetHex" | "targetName">): string {
  const { hex, targetHex, targetName } = step;
  return targetName && targetHex && countsAsColor(hex, targetHex) ? targetName : describeHexColor(hex);
}

/** Lightness from which one of two colors with the same word is called the lighter one. */
const LIGHTER_FROM = 0.02;

/** "deeper red" beside a red base: two steps of one word would read as one color. */
function wordBeside(step: DescribedStep, base: DescribedStep): string {
  const word = stepColorWord(step);
  if (word !== stepColorWord(base)) return word;
  const lighter = hexToOklab(step.hex).L - hexToOklab(base.hex).L;
  if (Math.abs(lighter) < LIGHTER_FROM) return word;
  return `${lighter > 0 ? "lighter" : "deeper"} ${word.replace(/^(pale|light|dark|deep) /, "")}`;
}

/** One sentence on a look, e.g. "Light purple nails with coral tips and one pale purple accent nail, under a topper." */
export function describeLook(steps: readonly DescribedStep[]): string {
  const { base: bases, nail, tips, fade, cloud, topper } = stepsByPlacement(steps);
  const base = bases[0];
  if (!base) return "";
  const word = (step: DescribedStep) => wordBeside(step, base);
  /** The word on its own: "a deeper red", "teal". */
  const color = (step: DescribedStep) => word(step).replace(/^(lighter|deeper) /, "a $1 ");
  const onNails = nail.map((step) => `one ${word(step)} accent nail`);
  const onTips = tips.map((step) => `${word(step)} tips`);
  const list = (parts: readonly string[]) => parts.join(" and ");

  let text = stepColorWord(base);
  if (fade.length > 0) {
    text += ` melting into ${list([...fade, ...cloud].map(color))}`;
    if (onTips.length + onNails.length > 0) text += `, with ${list([...onTips, ...onNails])}`;
  } else if (nail.length > 1 && tips.length === 0) {
    text += ` on most nails, with ${list(nail.map(color))} in between`;
  } else {
    text += " nails";
    if (onTips.length + onNails.length > 0) text += ` with ${list([...onTips, ...onNails])}`;
  }
  if (topper.length > 0) text += ", under a topper";
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}
