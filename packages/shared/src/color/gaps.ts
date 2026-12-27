/**
 * Collection gap heatmap rules: bin display hexes into hue family × lightness band cells, find
 * missing / thin cells, order the "next buys" and seed a representative hex per cell. Moved from
 * the web's `color-utils.ts` / gaps page so the Expo app uses the same cells; `apps/web/src/lib/color-utils.ts`
 * re-exports the analysis pieces. Pure; depends only on shared OKLAB.
 */
import type { CollectionGapAnalysis, CollectionGapCell, HueFamily, LightnessBand } from "../types/palette";
import { COLOR_FAMILY_THRESHOLDS } from "./color-family";
import { clampOklchToSrgb } from "./gamut";
import { hexToOklab, oklabToHex } from "./oklab";

export const HUE_FAMILY_ORDER: HueFamily[] = [
  "reds",
  "oranges-corals",
  "yellows-golds",
  "greens",
  "blues-teals",
  "purples-violets",
  "pinks-magentas",
  "neutrals",
];

export const LIGHTNESS_BAND_ORDER: LightnessBand[] = ["dark", "dark-medium", "medium", "medium-light", "light"];

/** Display labels per hue family; `hue` is the OKLCH seed hue (null = neutrals). */
export const GAP_HUE_META: Record<HueFamily, { label: string; hue: number | null }> = {
  reds: { label: "Reds", hue: 28 },
  "oranges-corals": { label: "Oranges/Corals", hue: 58 },
  "yellows-golds": { label: "Yellows/Golds", hue: 92 },
  greens: { label: "Greens", hue: 142 },
  "blues-teals": { label: "Blues/Teals", hue: 240 },
  "purples-violets": { label: "Purples/Violets", hue: 305 },
  "pinks-magentas": { label: "Pinks/Magentas", hue: 340 },
  neutrals: { label: "Neutrals", hue: null },
};

export const GAP_LIGHTNESS_META: Record<LightnessBand, { label: string; short: string }> = {
  dark: { label: "Dark", short: "D" },
  "dark-medium": { label: "Dark-Mid", short: "DM" },
  medium: { label: "Medium", short: "M" },
  "medium-light": { label: "Light-Mid", short: "LM" },
  light: { label: "Light", short: "L" },
};

const GAP_LIGHTNESS_SEED: Record<LightnessBand, number> = {
  dark: 0.24,
  "dark-medium": 0.38,
  medium: 0.52,
  "medium-light": 0.7,
  light: 0.86,
};

/** Below this OKLCH chroma a color is a neutral, whatever its hue. */
export const GAP_NEUTRAL_MAX_CHROMA = 0.04;

/** Upper OKLCH lightness limit (exclusive) of each band, darkest first; anything above is `light`. */
export const GAP_LIGHTNESS_LIMITS: readonly (readonly [Exclude<LightnessBand, "light">, number])[] = [
  ["dark", 0.3],
  ["dark-medium", 0.44],
  ["medium", 0.6],
  ["medium-light", 0.76],
];

const HEX_RE = /^#[0-9A-Fa-f]{6}$/;

/** Stable `hueFamily:lightnessBand` key of a cell. */
export function gapCellKey(cell: Pick<CollectionGapCell, "hueFamily" | "lightnessBand">): string {
  return `${cell.hueFamily}:${cell.lightnessBand}`;
}

/** Parse a `hueFamily:lightnessBand` key; `null` for anything that is not a valid cell. */
export function parseGapCellKey(
  value: string | null | undefined,
): { hueFamily: HueFamily; lightnessBand: LightnessBand } | null {
  if (!value) return null;
  const [hueFamily, lightnessBand, ...rest] = value.split(":");
  if (rest.length > 0) return null;
  if (!(HUE_FAMILY_ORDER as string[]).includes(hueFamily)) return null;
  if (!(LIGHTNESS_BAND_ORDER as string[]).includes(lightnessBand)) return null;
  return { hueFamily: hueFamily as HueFamily, lightnessBand: lightnessBand as LightnessBand };
}

/**
 * Hue family by OKLCH hue. The limits are the color families' (`COLOR_FAMILY_THRESHOLDS`), so the
 * map and the color filters agree on what is red, yellow or blue (#804; OKLCH red is about 29,
 * yellow 100 and blue 265 degrees, unlike HSL). Hue decides alone, whatever the lightness, so
 * every cell can be filled, with two exceptions: dark pinks (wine, burgundy) are reds and dark
 * greenish yellows (olive) are greens. `packages/functions/src/lib/gap-square.ts` builds the same
 * decision in SQL; change both together (`tests/gap-square.e2e.test.cjs` compares them).
 */
function classifyHueFamily(L: number, C: number, h: number): HueFamily {
  if (C < GAP_NEUTRAL_MAX_CHROMA || Number.isNaN(h)) return "neutrals";
  const t = COLOR_FAMILY_THRESHOLDS;
  if (h >= t.magentaMinHue || h < t.redMinHue) {
    const wine = L < t.darkPinkMaxLightness && (h >= t.berrySplitHue || h < t.redMinHue);
    return wine ? "reds" : "pinks-magentas";
  }
  if (h < t.redOrangeSplitHue) return "reds";
  if (h < t.yellowMinHue) return "oranges-corals";
  if (h < t.greenMinHue) return L < t.oliveMaxLightness && h >= t.oliveSplitHue ? "greens" : "yellows-golds";
  if (h < t.tealMinHue) return "greens";
  if (h < t.purpleMinHue) return "blues-teals";
  return "purples-violets";
}

function classifyLightnessBand(L: number): LightnessBand {
  return GAP_LIGHTNESS_LIMITS.find(([, limit]) => L < limit)?.[0] ?? "light";
}

/** Heatmap cell of a `#RRGGBB` hex, or `null` for anything else. */
export function classifyHexToGapCell(hex: string): { hueFamily: HueFamily; lightnessBand: LightnessBand } | null {
  if (!HEX_RE.test(hex)) return null;
  const { L, a, b } = hexToOklab(hex);
  const C = Math.sqrt(a * a + b * b);
  const h = C < 1e-8 ? NaN : ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  return { hueFamily: classifyHueFamily(L, C, h), lightnessBand: classifyLightnessBand(L) };
}

/** Target seed chroma before the sRGB gamut clamp. */
const GAP_SEED_CHROMA = 0.09;

/**
 * Representative `#RRGGBB` for a cell: the band's L and the family's hue at `GAP_SEED_CHROMA`,
 * with chroma lowered into the sRGB gamut (L and h kept; plain channel clipping used to shift
 * dark yellows toward orange) so it classifies back into the same cell.
 */
export function gapCellToSeedHex(hueFamily: HueFamily, lightnessBand: LightnessBand): string {
  const hue = GAP_HUE_META[hueFamily].hue;
  const L = GAP_LIGHTNESS_SEED[lightnessBand];
  if (hue === null) return oklabToHex({ L, a: 0, b: 0 });
  return oklabToHex(clampOklchToSrgb(L, GAP_SEED_CHROMA, hue));
}

/** Hue/lightness coverage of the given hexes: all cells (grid order), missing and thin ones. */
export function analyzeCollectionGaps(hexColors: readonly string[]): CollectionGapAnalysis {
  const counts = new Map<string, number>();
  for (const hex of hexColors) {
    const cell = classifyHexToGapCell(hex);
    if (!cell) continue;
    const key = gapCellKey(cell);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const cells: CollectionGapCell[] = [];
  for (const hueFamily of HUE_FAMILY_ORDER) {
    for (const lightnessBand of LIGHTNESS_BAND_ORDER) {
      cells.push({ hueFamily, lightnessBand, count: counts.get(gapCellKey({ hueFamily, lightnessBand })) ?? 0 });
    }
  }

  const missing = cells.filter((cell) => cell.count === 0);
  const lowThreshold = Math.max(1, Math.floor((hexColors.length / Math.max(cells.length, 1)) * 0.5));
  const underrepresented = cells.filter((cell) => cell.count > 0 && cell.count <= lowThreshold);
  return { cells, missing, underrepresented };
}

/** Sort cells by grid order: lightness row first, then hue column (new array). */
export function sortGapCellsByGridOrder(cells: readonly CollectionGapCell[]): CollectionGapCell[] {
  const hueOrder = new Map(HUE_FAMILY_ORDER.map((hue, index) => [hue, index]));
  const lightnessOrder = new Map(LIGHTNESS_BAND_ORDER.map((band, index) => [band, index]));
  return [...cells].sort((a, b) => {
    const aBand = lightnessOrder.get(a.lightnessBand) ?? 0;
    const bBand = lightnessOrder.get(b.lightnessBand) ?? 0;
    if (aBand !== bBand) return aBand - bBand;
    return (hueOrder.get(a.hueFamily) ?? 0) - (hueOrder.get(b.hueFamily) ?? 0);
  });
}

/** "What to add next" without knowing the catalog (mobile): missing cells in grid order, then thin cells emptiest first; at most `limit`. */
export function recommendGapCells(analysis: CollectionGapAnalysis, limit = 6): CollectionGapCell[] {
  const missingKeys = new Set(analysis.missing.map(gapCellKey));
  const prioritized = [
    ...sortGapCellsByGridOrder(analysis.missing),
    ...analysis.underrepresented.filter((cell) => !missingKeys.has(gapCellKey(cell))).sort((a, b) => a.count - b.count),
  ];
  return prioritized.slice(0, limit);
}

/**
 * "What to add next" for someone who can buy from the catalog: the empty and thin cells the catalog
 * can fill, most worthwhile first; at most `limit`.
 *
 * `supply` is how many catalog shades the user could add per cell key (`GET /api/catalog/gap-squares`,
 * measured colors only). Cells rank by how far the collection falls short of the catalog there: if a
 * tenth of the catalog is dark blue, a tenth of the collection would be expected to be. So a large
 * collection is sent to its biggest hole, which need not be an empty cell, and a small one to the
 * common colors it lacks. A cell that is not short is no gap and is left out: one the catalog has
 * nothing for, and a thin one that already holds its share (four dark golds, in a catalog with one).
 */
export function recommendFillableGapCells(
  analysis: CollectionGapAnalysis,
  supply: Readonly<Record<string, number>>,
  limit = 6,
): CollectionGapCell[] {
  const owned = analysis.cells.reduce((sum, cell) => sum + cell.count, 0);
  const totalSupply = analysis.cells.reduce((sum, cell) => sum + (supply[gapCellKey(cell)] ?? 0), 0);
  if (totalSupply === 0) return [];
  const shortfall = (cell: CollectionGapCell) =>
    ((supply[gapCellKey(cell)] ?? 0) / totalSupply) * Math.max(owned, 1) - cell.count;
  // The sort is stable, so equal cells keep the grid order.
  return sortGapCellsByGridOrder([...analysis.missing, ...analysis.underrepresented])
    .filter((cell) => shortfall(cell) > 0)
    .sort((a, b) => shortfall(b) - shortfall(a))
    .slice(0, limit);
}
