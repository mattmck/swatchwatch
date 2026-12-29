import {
  activeColorGroups,
  isEstimatedDisplayHex,
  MATCH_SCOPE_OPTIONS,
  normalizeHexColor as normalizePaletteHex,
  type ColorMatchGroup,
  type ExtractedColor,
  type MatchConfidence,
  type MatchScope,
  type Polish,
  type PolishImageMatchResponse,
  type PolishMatch,
} from "swatchwatch-shared";

/**
 * Photo match page helpers (#105). Which colors take part in matching, and what tapping a chip does, is shared with the
 * Expo app (`packages/shared/src/color/photo-palette.ts`); how the matches are ranked and kept is here.
 */
export {
  activeColorGroups,
  activePaletteColors,
  DEFAULT_PALETTE_SELECTION,
  hiddenByDefaultCount,
  isHiddenByDefault,
  MATCH_SCOPE_OPTIONS,
  normalizeHexColor as normalizePaletteHex,
  PALETTE_KIND_LABELS,
  paletteChipState,
  paletteColorKind,
  togglePaletteColor,
  type PaletteChipState,
  type PaletteSelection,
} from "swatchwatch-shared";

const CONFIDENCE_RANK: Record<MatchConfidence, number> = { high: 0, medium: 1, low: 2 };

/**
 * Flat ranking over the active colors (the "All matches" view).
 *
 * Each polish keeps its closest active color (min distance across the active groups; because
 * every group holds that color's own top N, the union contains the true top N). Sorting is
 * fraction-weighted: by confidence grade first, then by how much of the photo the matched color
 * covers, then by distance — so within "Close match", a polish matching the dominant color
 * comes before one matching a small accent. Colors guessed from a shade's name are always graded
 * low, and come after every measured one there, as in Color Search.
 */
export function rankFlatMatches(
  groups: readonly ColorMatchGroup[],
  active: readonly ExtractedColor[],
  limit: number
): PolishMatch[] {
  const fractionByHex = new Map(active.map((color) => [normalizePaletteHex(color.hex), color.fraction]));
  const best = new Map<string, PolishMatch>();
  for (const group of activeColorGroups(groups, active)) {
    for (const match of group.matches) {
      const current = best.get(match.polish.id);
      if (!current || match.distance < current.distance) best.set(match.polish.id, match);
    }
  }
  const fraction = (match: PolishMatch) => fractionByHex.get(normalizePaletteHex(match.matchedColor)) ?? 0;
  return [...best.values()]
    .sort(
      (a, b) =>
        CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence] ||
        Number(isEstimatedDisplayHex(a.polish)) - Number(isEstimatedDisplayHex(b.polish)) ||
        fraction(b) - fraction(a) ||
        a.distance - b.distance ||
        a.polish.brand.localeCompare(b.polish.brand) ||
        a.polish.name.localeCompare(b.polish.name)
    )
    .slice(0, Math.max(0, limit));
}

/** Number of matches per confidence grade. */
export function confidenceCounts(matches: readonly PolishMatch[]): Record<MatchConfidence, number> {
  const counts: Record<MatchConfidence, number> = { high: 0, medium: 0, low: 0 };
  for (const match of matches) counts[match.confidence] += 1;
  return counts;
}

export function matchScopeLabel(scope: MatchScope): string {
  return MATCH_SCOPE_OPTIONS.find((option) => option.value === scope)?.label ?? scope;
}

/**
 * Why there is nothing to show, for the empty state: no colors in the photo, no candidate
 * shades in this scope/filter at all, every chip dropped, or (only) loose matches.
 */
export type MatchEmptyReason = "no-colors" | "no-candidates" | "no-active-colors" | "only-loose" | null;

export function matchEmptyReason(input: {
  paletteSize: number;
  candidateCount: number;
  activeColorCount: number;
  matches: readonly PolishMatch[];
}): MatchEmptyReason {
  if (input.paletteSize === 0) return "no-colors";
  if (input.candidateCount === 0) return "no-candidates";
  if (input.activeColorCount === 0) return "no-active-colors";
  if (input.matches.length > 0 && input.matches.every((match) => match.confidence === "low")) return "only-loose";
  return null;
}

/**
 * Replace polish `id` in every list of a response (flat matches and each color group). With
 * `expected`, a row is only replaced while it is still that exact object, so an older request
 * settling cannot overwrite a newer optimistic change (same rule as `commitOptimistic`).
 */
export function replacePolishInResponse(
  response: PolishImageMatchResponse,
  id: string,
  next: Polish,
  expected?: Polish
): PolishImageMatchResponse {
  let changed = false;
  const patch = (list: PolishMatch[]) =>
    list.map((match) => {
      if (match.polish.id !== id || (expected && match.polish !== expected)) return match;
      changed = true;
      return { ...match, polish: next };
    });
  const matches = patch(response.matches);
  const colorMatches = response.colorMatches.map((group) => ({ ...group, matches: patch(group.matches) }));
  return changed ? { ...response, matches, colorMatches } : response;
}

/** The first copy of polish `id` in a response (all copies are the same object after a replace). */
export function findPolishInResponse(response: PolishImageMatchResponse, id: string): Polish | null {
  for (const match of response.matches) if (match.polish.id === id) return match.polish;
  for (const group of response.colorMatches) {
    for (const match of group.matches) if (match.polish.id === id) return match.polish;
  }
  return null;
}

/**
 * Hydrate a response so every copy of the same polish is one shared object (the API sends a
 * separate copy per list). Lets optimistic updates compare rows by identity.
 */
export function shareResponsePolishes(response: PolishImageMatchResponse): PolishImageMatchResponse {
  const byId = new Map<string, Polish>();
  const share = (list: PolishMatch[]) =>
    list.map((match) => {
      const existing = byId.get(match.polish.id);
      if (existing) return { ...match, polish: existing };
      byId.set(match.polish.id, match.polish);
      return match;
    });
  return {
    ...response,
    matches: share(response.matches),
    colorMatches: (response.colorMatches ?? []).map((group) => ({ ...group, matches: share(group.matches) })),
  };
}
