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

/** A color's place in the sentence: on its own ("a deeper red"), or with a noun. */
interface ColorPhrase {
  alone: string;
  /** "deeper red tips", "tips in another red". */
  of: (noun: string) => string;
}

/**
 * Phrases for the steps of a look, in the order they are read. Steps of one word would read as one color,
 * so a later one is told apart from all before it: lighter or deeper, else "another".
 */
function colorPhrases() {
  const seen: { word: string; L: number }[] = [];
  const said = new Set<string>();
  return (step: DescribedStep): ColorPhrase => {
    const word = stepColorWord(step);
    const { L } = hexToOklab(step.hex);
    const same = seen.filter((other) => other.word === word).map((other) => other.L);
    seen.push({ word, L });
    const plain = (text: string, alone = text): ColorPhrase => ({ alone, of: (noun) => `${text} ${noun}` });
    if (same.length === 0) return plain(word);
    const than = L - Math.max(...same) >= LIGHTER_FROM ? "lighter" : Math.min(...same) - L >= LIGHTER_FROM ? "deeper" : null;
    if (!than) return { alone: `another ${word}`, of: (noun) => `${noun} in another ${word}` };
    const text = `${than} ${word.replace(/^(pale|light|dark|deep) /, "")}`;
    if (said.has(text)) return plain(`even ${text}`, `an even ${text}`);
    said.add(text);
    return plain(text, `a ${text}`);
  };
}

/** One sentence on a look, e.g. "Light purple nails with coral tips and one pale purple accent nail, under a topper." */
export function describeLook(steps: readonly DescribedStep[]): string {
  const { base: bases, nail, tips, fade, cloud, topper } = stepsByPlacement(steps);
  const base = bases[0];
  if (!base) return "";
  // Each phrase depends on the ones before it, so they are made in reading order.
  const phrase = colorPhrases();
  const list = (parts: readonly string[]) => parts.join(" and ");
  const tipsAndNails = () =>
    list([...tips.map((step) => phrase(step).of("tips")), ...nail.map((step) => phrase(step).of("accent nail")).map((text) => `one ${text}`)]);
  let text = phrase(base).alone;
  if (fade.length > 0) {
    text += ` melting into ${list([...fade, ...cloud].map((step) => phrase(step).alone))}`;
    if (tips.length + nail.length > 0) text += `, with ${tipsAndNails()}`;
  } else if (nail.length > 1 && tips.length === 0) {
    text += ` on most nails, with ${list(nail.map((step) => phrase(step).alone))} in between`;
  } else {
    text += " nails";
    if (tips.length + nail.length > 0) text += ` with ${tipsAndNails()}`;
  }
  if (topper.length > 0) text += ", under a topper";
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}
