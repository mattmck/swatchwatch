import { colorTitle, MATCH_CONFIDENCE_LABELS, type MatchConfidence, type PolishMatch } from "swatchwatch-shared";
import { isApiUnreachable, loadErrorMessage } from "@/lib/offline";

/** Shared with the Expo app (`packages/shared/src/color/`): the percentages, and a color in words with a capital. */
export { colorTitle as colorName, formatFraction, MATCH_PERCENT_MAX_DISTANCE, matchPercent } from "swatchwatch-shared";

export const CONFIDENCE_META: Record<
  MatchConfidence,
  { label: string; badgeClassName: string; description: string }
> = {
  high: {
    label: MATCH_CONFIDENCE_LABELS.high,
    badgeClassName: "border border-foreground/70 bg-card font-semibold text-foreground",
    description: "Reads as the same color",
  },
  medium: {
    label: MATCH_CONFIDENCE_LABELS.medium,
    badgeClassName: "border border-border bg-card font-medium text-muted-foreground",
    description: "Close, but you can see the difference",
  },
  low: {
    label: MATCH_CONFIDENCE_LABELS.low,
    badgeClassName: "border border-dashed border-border bg-transparent font-normal text-muted-foreground",
    description: "The nearest there is, but a different color",
  },
};

/** A different name for each color of a photo, by uppercase hex: "Red", "Dark red", "Red 2". */
export function nameColors(hexes: readonly string[]): Map<string, string> {
  const seen = new Map<string, number>();
  const names = new Map<string, string>();
  for (const hex of hexes) {
    const name = colorTitle(hex);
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
