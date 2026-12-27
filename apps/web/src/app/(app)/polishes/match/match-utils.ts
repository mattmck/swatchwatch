import {
  classifyHexColorFamily,
  COLOR_FAMILY_LABELS,
  hexToOklch,
  type HexColorFamily,
  type MatchConfidence,
} from "swatchwatch-shared";
import { isApiUnreachable, loadErrorMessage } from "@/lib/offline";

/**
 * OKLAB distance treated as "0% match" for the percentage readout. Same
 * normalization as the /polishes/search results list so the numbers agree.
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

/** OKLCH lightness below which a family is called dark, and above which it is called light. */
const DEFAULT_TONES: readonly [number, number] = [0.42, 0.8];
const FAMILY_TONES: Partial<Record<HexColorFamily, readonly [number, number]>> = {
  yellow: [0.65, 0.93],
  nude: [0, 0.88],
  brown: [0.36, 0.6],
  grey: [0.5, 0.82],
  black: [0, 1],
  white: [0, 1.01],
};

/** A color in words: its family, with "Dark" or "Light" when that says more ("Dark red"). */
export function colorName(hex: string | null | undefined): string {
  const family = classifyHexColorFamily(hex);
  if (!hex || !family) return "Unknown color";
  const label = COLOR_FAMILY_LABELS[family];
  const [dark, light] = FAMILY_TONES[family] ?? DEFAULT_TONES;
  const { L } = hexToOklch(hex);
  if (L < dark) return `Dark ${label.toLowerCase()}`;
  if (L > light) return `Light ${label.toLowerCase()}`;
  return label;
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

/** What to tell the user when matching a photo failed; never the server's own words. */
export function matchErrorMessage(error: unknown, offline?: boolean): string {
  if (isApiUnreachable(error, offline)) return loadErrorMessage(error, "", offline);
  const status = (error as { status?: number } | null)?.status;
  if (status === 401) return "You’ve been signed out. Sign in and choose your photo again.";
  if (status === 400 || status === 413 || status === 415) return "This photo couldn’t be read. Choose another one.";
  return "Your photo couldn’t be matched just now. Try again in a moment.";
}
