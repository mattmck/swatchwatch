/**
 * Collection gaps screen (web: the Gap Map, `/polishes/gaps`). The map's rules are shared (`packages/shared/src/color/gap-map.ts`);
 * this file lays the squares out for the screen, from the hexes alone when only the saved copy is there.
 */
import {
  analyzeCollectionGaps,
  GAP_HUE_META,
  gapCellKey,
  gapCellToSeedHex,
  HUE_FAMILY_ORDER,
  LIGHTNESS_BAND_ORDER,
  placePolishes as placeOnMap,
  polishCount as polishesText,
  squareName,
  squarePlace,
  squaresToFill as squaresToFillOf,
  squareStates,
  type CollectionGapAnalysis,
  type CollectionGapCell,
  type GapCellSupply,
  type PlacedPolish,
  type Polish,
  type SquareState,
} from "swatchwatch-shared";

export { GAP_BAND_LABELS as BAND_LABELS, polishCount as polishesText, readableTextOn, type PlacedPolish, type SquareState } from "swatchwatch-shared";

/** Fewer polishes with a color than this: explain, not a map (as the getting-started checklist). */
export const GAPS_MIN_OWNED = 5;

/** Catalog polishes listed for a square. */
export const SQUARE_CATALOG_ROWS = 6;

export interface GapSquare {
  key: string;
  /** "Medium dark reds". */
  name: string;
  /** What a screen reader says: "Reds, dark: 3 polishes". */
  label: string;
  count: number;
  state: SquareState;
  /** Representative `#RRGGBB`: the square's fill, and the color its catalog list is ranked by. */
  seedHex: string;
}

export interface GapMap {
  analysis: CollectionGapAnalysis;
  /** One row per hue family, dark to light. */
  rows: { hueLabel: string; squares: GapSquare[] }[];
  byKey: ReadonlyMap<string, GapSquare>;
  noneCount: number;
  fewCount: number;
}

/** The owned color polishes with their square (`placePolishes`), and the hexes that the saved copy of the map keeps. */
export function placePolishes(polishes: readonly Polish[]): { placed: PlacedPolish[]; hexes: string[]; withoutColor: number } {
  const { placed, withoutColor } = placeOnMap(polishes);
  return { placed, hexes: placed.map((item) => item.hex), withoutColor };
}

function squareLabel(cell: CollectionGapCell, state: SquareState): string {
  const place = squarePlace(cell);
  if (state === "none") return `${place}: none yet`;
  return `${place}: ${polishesText(cell.count)}${state === "few" ? ", just a few" : ""}`;
}

/** The map for one display hex per polish (the saved copy keeps nothing else). */
export function buildGapMap(hexes: readonly string[]): GapMap {
  const analysis = analyzeCollectionGaps(hexes);
  const states = squareStates(analysis);
  const byKey = new Map<string, GapSquare>();
  for (const cell of analysis.cells) {
    const key = gapCellKey(cell);
    const state = states.get(key)!;
    byKey.set(key, {
      key,
      name: squareName(cell),
      label: squareLabel(cell, state),
      count: cell.count,
      state,
      seedHex: gapCellToSeedHex(cell.hueFamily, cell.lightnessBand),
    });
  }
  return {
    analysis,
    byKey,
    rows: HUE_FAMILY_ORDER.map((hueFamily) => ({
      hueLabel: GAP_HUE_META[hueFamily].label,
      squares: LIGHTNESS_BAND_ORDER.map((lightnessBand) => byKey.get(gapCellKey({ hueFamily, lightnessBand }))!),
    })),
    noneCount: analysis.missing.length,
    fewCount: analysis.underrepresented.length,
  };
}

/** "What to add next": only squares the catalog has measured colors for, the biggest shortfall first. */
export function squaresToFill(map: GapMap, supply: Readonly<Record<string, GapCellSupply>>): GapSquare[] {
  return squaresToFillOf(map.analysis, supply).map((cell) => map.byKey.get(gapCellKey(cell))!);
}
