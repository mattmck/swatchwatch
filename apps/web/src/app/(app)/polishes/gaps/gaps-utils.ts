import type { CollectionGapCell, HueFamily, LightnessBand } from "swatchwatch-shared";
import { gapCellToSeedHex, HUE_FAMILY_ORDER, LIGHTNESS_BAND_ORDER } from "@/lib/color-utils";

export type CellSeverity = "missing" | "thin" | "healthy";

export const HUE_META: Record<HueFamily, { label: string }> = {
  reds: { label: "Reds" },
  "oranges-corals": { label: "Oranges/Corals" },
  "yellows-golds": { label: "Yellows/Golds" },
  greens: { label: "Greens" },
  "blues-teals": { label: "Blues/Teals" },
  "purples-violets": { label: "Purples/Violets" },
  "pinks-magentas": { label: "Pinks/Magentas" },
  neutrals: { label: "Neutrals" },
};

export const LIGHTNESS_META: Record<LightnessBand, { label: string }> = {
  dark: { label: "Dark" },
  "dark-medium": { label: "Dark-mid" },
  medium: { label: "Medium" },
  "medium-light": { label: "Light-mid" },
  light: { label: "Light" },
};

export const SEVERITY_META: Record<CellSeverity, { label: string; description: string }> = {
  missing: { label: "Missing", description: "You own nothing here yet, so this adds the most variety." },
  thin: { label: "Thin", description: "You have a start here, but fewer than in most colors." },
  healthy: { label: "Covered", description: "You have plenty here. Look at the missing and thin colors first." },
};

/** "Dark blues/teals", for a sentence or a button. */
export function cellName(cell: Pick<CollectionGapCell, "hueFamily" | "lightnessBand">): string {
  return `${LIGHTNESS_META[cell.lightnessBand].label} ${HUE_META[cell.hueFamily].label.toLowerCase()}`;
}

/**
 * Build a stable key for a hue/lightness cell.
 * @param cell Cell-like object with `hueFamily` and `lightnessBand`.
 * @returns Key in `hueFamily:lightnessBand` format. Never throws.
 */
export function cellKey(cell: Pick<CollectionGapCell, "hueFamily" | "lightnessBand">): string {
  return `${cell.hueFamily}:${cell.lightnessBand}`;
}

/**
 * Read the selected cell from the `?cell=` URL param (#348).
 * @param value Raw param value.
 * @returns A valid `hueFamily:lightnessBand` key, or `null` for missing/unknown values.
 */
export function parseGapCellParam(value: string | null | undefined): string | null {
  if (!value) return null;
  const [hueFamily, lightnessBand, ...rest] = value.split(":");
  if (rest.length > 0) return null;
  if (!(HUE_FAMILY_ORDER as string[]).includes(hueFamily)) return null;
  if (!(LIGHTNESS_BAND_ORDER as string[]).includes(lightnessBand)) return null;
  return value;
}

/**
 * Gap map URL for a selected cell, so browser back from a detail page restores it (#348).
 * @param selectedCellKey Cell key, or `null` for the default selection.
 */
export function gapsHref(selectedCellKey: string | null): string {
  if (!selectedCellKey) return "/polishes/gaps";
  return `/polishes/gaps?${new URLSearchParams({ cell: selectedCellKey }).toString()}`;
}

/**
 * Sort cells by fixed grid order: lightness row first, then hue column.
 * @param cells Cells to sort.
 * @returns New sorted array; input is not mutated. Unknown hue/band values are treated as index `0`.
 */
export function sortCellsByGridOrder(cells: CollectionGapCell[]): CollectionGapCell[] {
  const hueOrder = new Map(HUE_FAMILY_ORDER.map((hue, index) => [hue, index]));
  const lightnessOrder = new Map(LIGHTNESS_BAND_ORDER.map((band, index) => [band, index]));
  return [...cells].sort((a, b) => {
    const aBand = lightnessOrder.get(a.lightnessBand) ?? 0;
    const bBand = lightnessOrder.get(b.lightnessBand) ?? 0;
    if (aBand !== bBand) return aBand - bBand;
    return (hueOrder.get(a.hueFamily) ?? 0) - (hueOrder.get(b.hueFamily) ?? 0);
  });
}

/**
 * Resolve a cell severity from missing/thin membership.
 * @param cell Target cell.
 * @param missing Set of missing cell keys.
 * @param thin Set of thin/underrepresented cell keys.
 * @returns `"missing"`, `"thin"`, or `"healthy"`. Missing takes precedence when both sets contain the key.
 */
export function getSeverity(
  cell: CollectionGapCell,
  missing: Set<string>,
  thin: Set<string>,
): CellSeverity {
  const key = cellKey(cell);
  if (missing.has(key)) return "missing";
  if (thin.has(key)) return "thin";
  return "healthy";
}

/**
 * Build a search route for exploring similar colors from a gap seed color.
 * @param cell Gap cell to seed.
 * @returns `/polishes/search` URL with `color` (hex without `#`) and `harmony=similar`.
 */
export function getGapSearchHref(cell: CollectionGapCell): string {
  const params = new URLSearchParams({
    color: gapCellToSeedHex(cell.hueFamily, cell.lightnessBand).replace("#", ""),
    harmony: "similar",
  });
  return `/polishes/search?${params.toString()}`;
}

/**
 * Return up to `maxVisible` items for compact list rendering.
 * @param items Source items.
 * @param maxVisible Max count to return. Values <= 0 return an empty array.
 * @returns New array slice with at most `maxVisible` items.
 */
export function getVisibleItems<T>(items: readonly T[], maxVisible = 6): T[] {
  if (maxVisible <= 0) return [];
  return items.slice(0, maxVisible);
}

/**
 * Compute whether a list is truncated for UI summary text.
 * @param totalItems Total item count.
 * @param visibleItems Currently visible item count.
 * @returns `true` when there are hidden items (`totalItems > visibleItems`).
 */
export function shouldShowTruncationSummary(totalItems: number, visibleItems: number): boolean {
  return totalItems > visibleItems;
}
