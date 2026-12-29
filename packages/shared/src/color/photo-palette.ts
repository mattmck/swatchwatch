/**
 * Photo Match's rules on the client (#105, #373, #1088). The API returns the palette plus each color's own top matches
 * (`colorMatches`). Which colors take part in matching is decided here, so dropping or re-adding a chip never
 * re-uploads the photo:
 *
 * - Colors whose `kind` is `light` / `dark` (background) or `skin` are hidden by default, unless
 *   the whole palette is such colors (a photo of a nude polish on white must still match).
 * - "Show all colors" (`showAll`) brings the hidden kinds back.
 * - Tapping a chip flips it: an active chip goes into `drop`; a hidden one into `keep`.
 */
import { normalizeHexColor } from "./hex-reconciliation";
import { classifyPaletteColor, type PaletteColorKind } from "./palette-quality";
import type { ColorMatchGroup, ExtractedColor, MatchConfidence, MatchScope } from "../types/color-match";

/** The color's palette kind: the API's `kind`, else classified locally (older API responses). */
export function paletteColorKind(color: Pick<ExtractedColor, "hex" | "kind">): PaletteColorKind {
  return color.kind ?? classifyPaletteColor(color.hex);
}

/** Short label for a hidden kind, shown on its chip. */
export const PALETTE_KIND_LABELS: Record<PaletteColorKind, string> = {
  color: "Color",
  light: "Background",
  dark: "Shadow",
  skin: "Skin tone",
};

export interface PaletteSelection {
  /** Show the background / skin colors that are hidden by default. */
  showAll: boolean;
  /** Uppercase hexes the user removed from matching. */
  drop: readonly string[];
  /** Uppercase hexes of default-hidden colors the user added back individually. */
  keep: readonly string[];
}

export const DEFAULT_PALETTE_SELECTION: PaletteSelection = { showAll: false, drop: [], keep: [] };

export type PaletteChipState =
  /** Used for matching. */
  | "active"
  /** Removed by the user. */
  | "dropped"
  /** Background or skin, hidden by default. */
  | "hidden";

/** True when `color` is hidden by default in this palette (see the module comment). */
export function isHiddenByDefault(color: ExtractedColor, palette: readonly ExtractedColor[]): boolean {
  if (paletteColorKind(color) === "color") return false;
  return palette.some((entry) => paletteColorKind(entry) === "color");
}

export function paletteChipState(
  color: ExtractedColor,
  palette: readonly ExtractedColor[],
  selection: PaletteSelection
): PaletteChipState {
  const hex = normalizeHexColor(color.hex) ?? color.hex;
  if (selection.drop.includes(hex)) return "dropped";
  if (isHiddenByDefault(color, palette) && !selection.showAll && !selection.keep.includes(hex)) {
    return "hidden";
  }
  return "active";
}

/** Palette colors used for matching, in palette order. */
export function activePaletteColors(
  palette: readonly ExtractedColor[],
  selection: PaletteSelection
): ExtractedColor[] {
  return palette.filter((color) => paletteChipState(color, palette, selection) === "active");
}

/** How many colors are hidden by default right now (drives the "show all colors" link). */
export function hiddenByDefaultCount(palette: readonly ExtractedColor[], selection: PaletteSelection): number {
  return palette.filter((color) => paletteChipState(color, palette, selection) === "hidden").length;
}

/** Flip one chip in or out of matching. */
export function togglePaletteColor(
  hexInput: string,
  palette: readonly ExtractedColor[],
  selection: PaletteSelection
): PaletteSelection {
  const hex = normalizeHexColor(hexInput);
  const color = hex ? palette.find((entry) => normalizeHexColor(entry.hex) === hex) : undefined;
  if (!hex || !color) return selection;

  const state = paletteChipState(color, palette, selection);
  const without = (list: readonly string[]) => list.filter((entry) => entry !== hex);
  if (state === "active") {
    return { ...selection, drop: [...without(selection.drop), hex], keep: without(selection.keep) };
  }
  if (state === "dropped") {
    const next = { ...selection, drop: without(selection.drop) };
    // Coming back from "dropped" must not land in "hidden": keep it explicitly.
    if (isHiddenByDefault(color, palette) && !selection.showAll) {
      next.keep = [...without(selection.keep), hex];
    }
    return next;
  }
  return { ...selection, keep: [...without(selection.keep), hex] };
}

/** Per-color groups of the active colors, in palette order. */
export function activeColorGroups(
  groups: readonly ColorMatchGroup[],
  active: readonly ExtractedColor[]
): ColorMatchGroup[] {
  const byHex = new Map(groups.map((group) => [normalizeHexColor(group.hex), group]));
  return active.flatMap((color) => {
    const group = byHex.get(normalizeHexColor(color.hex));
    return group ? [group] : [];
  });
}

export const MATCH_SCOPE_OPTIONS: ReadonlyArray<{ value: MatchScope; label: string; noun: string }> = [
  { value: "owned", label: "My collection", noun: "owned" },
  { value: "wishlist", label: "Wishlist", noun: "wishlisted" },
  { value: "catalog", label: "Whole catalog", noun: "catalog" },
];

export const MATCH_CONFIDENCE_LABELS: Record<MatchConfidence, string> = { high: "Close match", medium: "Similar", low: "Loose" };

/**
 * Distance treated as "0% match" for the percentage readout. Same normalization as the
 * /polishes/search results list, so the numbers agree, except between two pale shades of different
 * tints, which count as further apart here (`photoMatchDistance`, #1016).
 */
export const MATCH_PERCENT_MAX_DISTANCE = 0.5;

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
