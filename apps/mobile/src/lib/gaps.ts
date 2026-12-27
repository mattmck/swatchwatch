/**
 * Collection gaps screen (web: the Gap Map, `/polishes/gaps`): the map's rules on the shared cells
 * (`color/gaps.ts`). One rule for every number: each owned color polish counts once, on the square of
 * its display color (brand's, else measured from a photo, else guessed from the name), so the squares
 * add up to `placed` and a square's number is the length of its list. A square is a gap cell.
 */
import {
  analyzeCollectionGaps,
  classifyHexToGapCell,
  GAP_HUE_META,
  gapCellKey,
  gapCellToSeedHex,
  HUE_FAMILY_ORDER,
  isEstimatedDisplayHex,
  LIGHTNESS_BAND_ORDER,
  recommendFillableGapCells,
  resolveDisplayHex,
  resolveProductCategory,
  type CollectionGapAnalysis,
  type CollectionGapCell,
  type GapCellSupply,
  type LightnessBand,
  type Polish,
} from "swatchwatch-shared";
import { isOwnedPolish } from "./status";

/** Fewer polishes with a color than this: explain, not a map (as the getting-started checklist). */
export const GAPS_MIN_OWNED = 5;

/** Catalog polishes listed for a square. */
export const SQUARE_CATALOG_ROWS = 6;

/** None, no more than a few for this collection's size, or more. */
export type SquareState = "none" | "few" | "covered";

export const BAND_LABELS: Record<LightnessBand, string> = {
  dark: "Dark",
  "dark-medium": "Medium dark",
  medium: "Medium",
  "medium-light": "Medium light",
  light: "Light",
};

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

export interface PlacedPolish {
  polish: Polish;
  /** The color is a guess from the polish's name: shown as "Estimated color". */
  estimated: boolean;
  squareKey: string;
}

export interface GapMap {
  analysis: CollectionGapAnalysis;
  /** One row per hue family, dark to light. */
  rows: { hueLabel: string; squares: GapSquare[] }[];
  byKey: ReadonlyMap<string, GapSquare>;
  noneCount: number;
  fewCount: number;
}

/** "1 polish", "3 polishes". */
export function polishesText(count: number): string {
  return `${count} ${count === 1 ? "polish" : "polishes"}`;
}

/** The owned color polishes with their square, by brand and name, and how many have no color to go by. */
export function placePolishes(polishes: readonly Polish[]): { placed: PlacedPolish[]; hexes: string[]; withoutColor: number } {
  const placed: (PlacedPolish & { hex: string })[] = [];
  let withoutColor = 0;
  for (const polish of polishes) {
    if (!isOwnedPolish(polish) || resolveProductCategory(polish.productCategory) !== "color") continue;
    const hex = resolveDisplayHex(polish)?.trim().toUpperCase();
    const cell = hex ? classifyHexToGapCell(hex) : null;
    if (!hex || !cell) {
      withoutColor += 1;
      continue;
    }
    placed.push({ polish, hex, estimated: isEstimatedDisplayHex(polish), squareKey: gapCellKey(cell) });
  }
  placed.sort((a, b) => a.polish.brand.localeCompare(b.polish.brand) || a.polish.name.localeCompare(b.polish.name));
  return { placed, hexes: placed.map((item) => item.hex), withoutColor };
}

function squareLabel(cell: CollectionGapCell, state: SquareState): string {
  const place = `${GAP_HUE_META[cell.hueFamily].label}, ${BAND_LABELS[cell.lightnessBand].toLowerCase()}`;
  if (state === "none") return `${place}: none yet`;
  return `${place}: ${polishesText(cell.count)}${state === "few" ? ", just a few" : ""}`;
}

/** The map for one display hex per polish (the saved copy keeps nothing else). */
export function buildGapMap(hexes: readonly string[]): GapMap {
  const analysis = analyzeCollectionGaps(hexes);
  const few = new Set(analysis.underrepresented.map(gapCellKey));
  const byKey = new Map<string, GapSquare>();
  for (const cell of analysis.cells) {
    const key = gapCellKey(cell);
    const state = cell.count === 0 ? "none" : few.has(key) ? "few" : "covered";
    byKey.set(key, {
      key,
      name: `${BAND_LABELS[cell.lightnessBand]} ${GAP_HUE_META[cell.hueFamily].label.toLowerCase()}`,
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
  const measured = Object.fromEntries(Object.entries(supply).map(([key, cell]) => [key, cell.measured]));
  return recommendFillableGapCells(map.analysis, measured).map((cell) => map.byKey.get(gapCellKey(cell))!);
}

/** Black or white, whichever is easier to read on `hex` (at least 4.5:1 on any color). */
export function readableTextOn(hex: string): "#000000" | "#FFFFFF" {
  const luminance = [1, 3, 5]
    .map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? "#000000" : "#FFFFFF";
}
