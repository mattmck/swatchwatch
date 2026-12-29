/**
 * Match to Collection helpers (#105). Which colors take part is decided on the device by the web's rules, so tapping a
 * chip never re-uploads the photo.
 */
import {
  activeColorGroups as groupsOfActive,
  normalizeHexColor,
  polishCount,
  type ColorMatchGroup,
  type ExtractedColor,
  type MatchScope,
  type PolishImageMatchResponse,
  type PolishMatch,
} from "swatchwatch-shared";
import { keepShownExtras } from "./status-change";

/** Which colors take part, and the words and numbers of a match: shared with the web (`packages/shared/src/color/photo-palette.ts`). */
export {
  activePaletteColors,
  MATCH_CONFIDENCE_LABELS as CONFIDENCE_LABELS,
  DEFAULT_PALETTE_SELECTION,
  formatFraction,
  hiddenByDefaultCount,
  isHiddenByDefault,
  MATCH_SCOPE_OPTIONS,
  matchPercent,
  normalizeHexColor as normalizePaletteHex,
  PALETTE_KIND_LABELS,
  paletteChipState,
  paletteColorKind,
  togglePaletteColor,
  type PaletteChipState,
  type PaletteSelection,
} from "swatchwatch-shared";

/**
 * Per-color groups for the active colors, in palette order. Older API responses without
 * `colorMatches` are grouped from the flat `matches` list by `matchedColor`.
 */
export function activeColorGroups(
  response: Pick<PolishImageMatchResponse, "matches"> & { colorMatches?: readonly ColorMatchGroup[] },
  active: readonly ExtractedColor[],
): ColorMatchGroup[] {
  const groups: readonly ColorMatchGroup[] =
    response.colorMatches && response.colorMatches.length > 0
      ? response.colorMatches
      : active.map((color) => ({
          hex: color.hex,
          matches: response.matches.filter((m) => normalizeHexColor(m.matchedColor) === normalizeHexColor(color.hex)),
        }));
  return groupsOfActive(groups, active);
}

const SCOPE_PLACES: Record<MatchScope, string> = { owned: "in your collection", wishlist: "on your wishlist", catalog: "in the catalog" };

/** "Compared with 40 polishes in your collection." */
export function comparedText(count: number, scope: MatchScope): string {
  return `Compared with ${polishCount(count, "en-US")} ${SCOPE_PLACES[scope]}.`;
}

/** Replace one polish in every group after a status change (Add / Wishlist on a match row). */
export function replaceMatchedPolish<T extends { matches: PolishMatch[] }>(
  groups: readonly T[],
  polish: PolishMatch["polish"],
): T[] {
  return groups.map((group) => ({
    ...group,
    matches: group.matches.map((m) => (m.polish.id === polish.id ? { ...m, polish: keepShownExtras(polish, m.polish) } : m)),
  }));
}
