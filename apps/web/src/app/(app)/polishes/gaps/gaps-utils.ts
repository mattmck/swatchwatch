import type { CSSProperties } from "react";
import {
  analyzeCollectionGaps,
  GAP_HUE_META,
  gapCellKey,
  gapCellToSeedHex,
  parseGapCellKey,
  placePolishes,
  polishCount as countPolishes,
  readableTextOn,
  squarePlace,
  squaresToFill as squaresToFillOf,
  squareStates,
  type CollectionGapAnalysis,
  type CollectionGapCell,
  type GapCellSupply,
  type HueFamily,
  type PlacedPolish,
  type Polish,
  type SquareState,
} from "swatchwatch-shared";
import { buildColorSearchQueryString, DEFAULT_COLOR_SEARCH_STATE } from "@/lib/color-search-url";

/*
 * The rules of the Gap Map page. Shared code and the API call one place on the map a "gap cell"
 * (`hueFamily:lightnessBand`); on the page it is a square.
 */

type SquareId = Pick<CollectionGapCell, "hueFamily" | "lightnessBand">;

/** The map's rules are shared with the Expo app (`packages/shared/src/color/gap-map.ts`). */
export {
  contrastRatio,
  GAP_BAND_LABELS as BAND_LABELS,
  readableTextOn,
  squareName,
  type PlacedPolish,
  type SquareState,
} from "swatchwatch-shared";

export const SQUARE_STATE_META: Record<SquareState, { label: string; description: string }> = {
  none: { label: "None yet", description: "You don’t own a polish in this color yet." },
  few: { label: "Just a few", description: "A start, but you have more of other colors." },
  covered: { label: "Covered", description: "You have this color well covered." },
};

/** "1 polish", "3 polishes". */
export const polishCount = (count: number): string => countPolishes(count, "en-US");

/** The number on a square. */
export function squareCount(cell: Pick<CollectionGapCell, "count">): string {
  return cell.count.toLocaleString("en-US");
}

/**
 * What a screen reader says for a square: "Reds, dark: 3 owned". It holds the number that is on the
 * square, so that voice control finds it by what is seen. Which one is selected is `aria-pressed`.
 */
export function squareLabel(cell: CollectionGapCell, state: SquareState): string {
  const note = state === "none" ? ", none yet" : state === "few" ? ", just a few" : "";
  return `${squarePlace(cell)}: ${squareCount(cell)} owned${note}`;
}

export interface GapMap {
  analysis: CollectionGapAnalysis;
  /** Every square in the shared order: hue family first, then dark to light. */
  states: ReadonlyMap<string, SquareState>;
  placed: PlacedPolish[];
  /** Owned polishes without any color, so on no square. */
  withoutColor: number;
}

/** The map of a collection: each owned color polish once, on the square of its display color (`placePolishes`). */
export function buildGapMap(polishes: readonly Polish[]): GapMap {
  const { placed, withoutColor } = placePolishes(polishes);
  const analysis = analyzeCollectionGaps(placed.map((item) => item.hex));
  return { analysis, states: squareStates(analysis), placed, withoutColor };
}

/** "What to add next", except in the color families that are not for the user (`lib/gap-families.ts`). */
export function squaresToFill(
  map: GapMap,
  squares: Readonly<Record<string, GapCellSupply>>,
  notForMe: readonly HueFamily[] = []
): CollectionGapCell[] {
  return squaresToFillOf(map.analysis, squares, notForMe);
}

/** "Yellows/Golds" in the middle of a sentence. */
export function familyName(family: HueFamily): string {
  return GAP_HUE_META[family].label.toLowerCase();
}

/** Theme tokens of the squares that are not filled with their color (contrast held by a test). */
export const OPEN_SQUARE_TOKENS: Record<Exclude<SquareState, "covered">, { surface: string; text: string }> = {
  none: { surface: "card", text: "muted-foreground" },
  few: { surface: "card", text: "foreground" },
};

/** A covered square is filled with its color; the others show it as a strip or a dot on the card. */
export function squareStyle(cell: SquareId, state: SquareState): CSSProperties {
  if (state === "covered") {
    const fill = gapCellToSeedHex(cell.hueFamily, cell.lightnessBand);
    return { backgroundColor: fill, color: readableTextOn(fill) };
  }
  const { surface, text } = OPEN_SQUARE_TOKENS[state];
  return { backgroundColor: `var(--${surface})`, color: `var(--${text})` };
}

/** The selected square from `?cell=` (#348), or null for a missing or unknown one. */
export function parseGapCellParam(value: string | null | undefined): string | null {
  const cell = parseGapCellKey(value);
  return cell ? gapCellKey(cell) : null;
}

/** Gap Map URL for a selected square, so browser back from another page restores it (#348). */
export function gapsHref(squareKey: string | null): string {
  if (!squareKey) return "/polishes/gaps";
  return `/polishes/gaps?${new URLSearchParams({ cell: squareKey }).toString()}`;
}

/** Color Search on a square's color, with a link back to that square. */
export function gapSearchHref(cell: SquareId): string {
  return `/polishes/search?${buildColorSearchQueryString({
    ...DEFAULT_COLOR_SEARCH_STATE,
    color: gapCellToSeedHex(cell.hueFamily, cell.lightnessBand),
    returnTo: gapsHref(gapCellKey(cell)),
  })}`;
}
