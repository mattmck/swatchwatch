import { hexToOklab, type OKLab } from "./oklab";

/** Warm / cool / neutral lean of a color (the Undertone filter; not a person's skin undertone). */
export type Undertone = "warm" | "cool" | "neutral";

export const UNDERTONES: readonly Undertone[] = ["warm", "cool", "neutral"];

/**
 * Limits of `undertone()`. The API's `?tone=` filter builds the same rule in SQL from these
 * numbers (`packages/functions/src/lib/tone-filter.ts`), so change them only here.
 */
export const UNDERTONE_LIMITS = {
  /** Below this OKLAB chroma a color is neutral (greys, whites, blacks, taupes). */
  minChroma: 0.04,
  /** Weight of the green-red axis next to the blue-yellow axis in the warmth score. */
  redWeight: 0.5,
  /** Warmth score beyond which (either way) a color is warm or cool. */
  minScore: 0.015,
} as const;

/** Positive = warm (yellow, then red), negative = cool (blue, then green), near zero = neutral. */
export function warmthScore(oklab: OKLab): number {
  return oklab.b + oklab.a * UNDERTONE_LIMITS.redWeight;
}

/** Classify a hex color as warm, cool, or neutral. */
export function undertone(hex: string): Undertone {
  const lab = hexToOklab(hex);
  if (Math.sqrt(lab.a ** 2 + lab.b ** 2) < UNDERTONE_LIMITS.minChroma) return "neutral";
  const score = warmthScore(lab);
  if (score > UNDERTONE_LIMITS.minScore) return "warm";
  if (score < -UNDERTONE_LIMITS.minScore) return "cool";
  return "neutral";
}
