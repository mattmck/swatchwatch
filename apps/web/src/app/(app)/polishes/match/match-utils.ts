import {
  classifyHexColorFamily,
  describeHexColor,
  hexToOklch,
  type MatchConfidence,
  type PolishMatch,
} from "swatchwatch-shared";
import { isApiUnreachable, loadErrorMessage } from "@/lib/offline";

/**
 * Distance treated as "0% match" for the percentage readout. Same normalization as the
 * /polishes/search results list, so the numbers agree, except between two pale shades of different
 * tints, which count as further apart here (`photoMatchDistance`, #1016).
 */
export const MATCH_PERCENT_MAX_DISTANCE = 0.5;

export const CONFIDENCE_META: Record<
  MatchConfidence,
  { label: string; badgeClassName: string; description: string }
> = {
  high: {
    label: "Close match",
    badgeClassName:
      "border border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200",
    description: "Reads as the same color",
  },
  medium: {
    label: "Similar",
    badgeClassName:
      "border border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200",
    description: "Close, but you can see the difference",
  },
  low: {
    label: "Loose",
    badgeClassName:
      "border border-neutral-300 bg-neutral-50 text-neutral-700 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300",
    description: "The nearest there is, but a different color",
  },
};

/** 0–100 match score from an OKLAB distance (100 = identical). */
export function matchPercent(distance: number): number {
  const normalized = Math.min(Math.max(distance, 0) / MATCH_PERCENT_MAX_DISTANCE, 1);
  return Math.round((1 - normalized) * 100);
}

/** Format a 0–1 pixel share as a whole-number percent label (min "<1%"). */
export function formatFraction(fraction: number): string {
  const pct = Math.round(fraction * 100);
  return pct < 1 ? "<1%" : `${pct}%`;
}

/**
 * A clear orange-red just under the lightness where the coral family starts, such as #E8664D: people
 * call it coral, not red (#1016). Only the word: the family is a stored column and a filter. The very
 * saturated ones (orange-red, scarlet) and the darker ones stay red.
 */
function readsAsCoral(hex: string): boolean {
  const { L, C, h } = hexToOklch(hex);
  return L >= 0.64 && L < 0.68 && h >= 28 && h < 45 && C >= 0.13 && C < 0.2;
}

/** A color in words, as Looks says it (`describeHexColor`), with a capital: "Dark red", "Pale pink". */
export function colorName(hex: string | null | undefined): string {
  if (!hex || !classifyHexColorFamily(hex)) return "Unknown color";
  if (readsAsCoral(hex)) return "Coral";
  const words = describeHexColor(hex);
  return words[0].toUpperCase() + words.slice(1);
}

/** A different name for each color of a photo, by uppercase hex: "Red", "Dark red", "Red 2". */
export function nameColors(hexes: readonly string[]): Map<string, string> {
  const seen = new Map<string, number>();
  const names = new Map<string, string>();
  for (const hex of hexes) {
    const name = colorName(hex);
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    names.set(hex.toUpperCase(), count === 1 ? name : `${name} ${count}`);
  }
  return names;
}

/**
 * What the line under the photo says of an answer (#1016): on a phone the results start below the
 * screen. `matches` are the ones listed.
 */
export function matchSummary(matches: readonly Pick<PolishMatch, "confidence">[]): string {
  if (matches.length === 0) return "Nothing to show yet. See why";
  const { high, medium } = countGrades(matches);
  if (high + medium === 0) return "No close matches. See the nearest";
  const grades = [high > 0 && "close", medium > 0 && "similar"].filter(Boolean).join(" and ");
  return `See ${high + medium} ${grades} ${high + medium === 1 ? "match" : "matches"}`;
}

/** The same numbers for a screen reader, in the words of the grades: "19 matches: 1 close, 4 similar, 14 loose." */
export function matchStatus(matches: readonly Pick<PolishMatch, "confidence">[]): string {
  if (matches.length === 0) return "No matches.";
  const { high, medium, low } = countGrades(matches);
  const grades = [[high, "close"], [medium, "similar"], [low, "loose"]].flatMap(([n, word]) => (n ? [`${n} ${word}`] : []));
  return `${matches.length} ${matches.length === 1 ? "match" : "matches"}: ${grades.join(", ")}.`;
}

function countGrades(matches: readonly Pick<PolishMatch, "confidence">[]): Record<MatchConfidence, number> {
  const counts = { high: 0, medium: 0, low: 0 };
  for (const { confidence } of matches) counts[confidence] += 1;
  return counts;
}

/** What to tell the user when matching a photo failed; never the server's own words. */
export function matchErrorMessage(error: unknown, offline?: boolean): string {
  if (isApiUnreachable(error, offline)) return loadErrorMessage(error, "", offline);
  const status = (error as { status?: number } | null)?.status;
  if (status === 401) return "You’ve been signed out. Sign in and choose your photo again.";
  if (status === 400 || status === 413 || status === 415) return "This photo couldn’t be read. Choose another one.";
  return "Your photo couldn’t be matched just now. Try again in a moment.";
}
