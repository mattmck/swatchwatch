import type { CSSProperties } from "react";
import {
  analyzeCollectionGaps,
  classifyHexToGapCell,
  GAP_HUE_META,
  gapCellKey,
  gapCellToSeedHex,
  isEstimatedDisplayHex,
  parseGapCellKey,
  recommendFillableGapCells,
  resolveDisplayHex,
  type CollectionGapAnalysis,
  type CollectionGapCell,
  type GapCellSupply,
  type HueFamily,
  type LightnessBand,
  type Polish,
} from "swatchwatch-shared";
import { buildColorSearchQueryString, DEFAULT_COLOR_SEARCH_STATE } from "@/lib/color-search-url";
import { isOwnedPolish } from "@/lib/inventory-status";

/*
 * The rules of the Gap Map page. Shared code and the API call one place on the map a "gap cell"
 * (`hueFamily:lightnessBand`); on the page it is a square.
 */

type SquareId = Pick<CollectionGapCell, "hueFamily" | "lightnessBand">;

/** How well a square is covered: no polish, no more than a few (`analysis.underrepresented`), or more. */
export type SquareState = "none" | "few" | "covered";

export const SQUARE_STATE_META: Record<SquareState, { label: string; description: string }> = {
  none: { label: "None yet", description: "You don’t own a polish in this color yet." },
  few: { label: "Just a few", description: "A start, but you have more of other colors." },
  covered: { label: "Covered", description: "You have this color well covered." },
};

export const BAND_LABELS: Record<LightnessBand, string> = {
  dark: "Dark",
  "dark-medium": "Medium dark",
  medium: "Medium",
  "medium-light": "Medium light",
  light: "Light",
};

/** "Medium dark reds", for headings and suggestions. */
export function squareName({ hueFamily, lightnessBand }: SquareId): string {
  return `${BAND_LABELS[lightnessBand]} ${GAP_HUE_META[hueFamily].label.toLowerCase()}`;
}

/** "1 polish", "3 polishes". */
export function polishCount(count: number): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? "polish" : "polishes"}`;
}

/** The number on a square. */
export function squareCount(cell: Pick<CollectionGapCell, "count">): string {
  return cell.count.toLocaleString("en-US");
}

/**
 * What a screen reader says for a square: "Reds, dark: 3 owned". It holds the number that is on the
 * square, so that voice control finds it by what is seen. Which one is selected is `aria-pressed`.
 */
export function squareLabel(cell: CollectionGapCell, state: SquareState): string {
  const place = `${GAP_HUE_META[cell.hueFamily].label}, ${BAND_LABELS[cell.lightnessBand].toLowerCase()}`;
  const note = state === "none" ? ", none yet" : state === "few" ? ", just a few" : "";
  return `${place}: ${squareCount(cell)} owned${note}`;
}

/** An owned polish and the square its color is on. */
export interface PlacedPolish {
  polish: Polish;
  hex: string;
  /** The color is a guess from the polish's name: shown as "Estimated color". */
  estimated: boolean;
  squareKey: string;
}

export interface GapMap {
  analysis: CollectionGapAnalysis;
  /** Every square in the shared order: hue family first, then dark to light. */
  states: ReadonlyMap<string, SquareState>;
  placed: PlacedPolish[];
  /** Owned polishes without any color, so on no square. */
  withoutColor: number;
}

/**
 * The map of a collection. One rule for every number on the page: each owned polish counts once, on
 * the square of its display color (`resolveDisplayHex`: the brand's, else the one measured from a
 * photo, else the guess from its name). So the squares add up to `placed.length`, and a square's
 * number is the length of its list.
 */
export function buildGapMap(polishes: readonly Polish[]): GapMap {
  const placed: PlacedPolish[] = [];
  let withoutColor = 0;
  for (const polish of polishes) {
    if (!isOwnedPolish(polish)) continue;
    const hex = resolveDisplayHex(polish)?.trim().toUpperCase();
    const cell = hex ? classifyHexToGapCell(hex) : null;
    if (!hex || !cell) {
      withoutColor += 1;
      continue;
    }
    placed.push({ polish, hex, estimated: isEstimatedDisplayHex(polish), squareKey: gapCellKey(cell) });
  }
  placed.sort(
    (a, b) => a.polish.brand.localeCompare(b.polish.brand) || a.polish.name.localeCompare(b.polish.name)
  );

  const analysis = analyzeCollectionGaps(placed.map((item) => item.hex));
  const few = new Set(analysis.underrepresented.map(gapCellKey));
  const states = new Map<string, SquareState>(
    analysis.cells.map((cell) => {
      const key = gapCellKey(cell);
      return [key, cell.count === 0 ? "none" : few.has(key) ? "few" : "covered"];
    })
  );
  return { analysis, states, placed, withoutColor };
}

/**
 * "What to add next": squares with none or a few that the catalog has measured colors for, except in
 * the color families the user said are not for them (`lib/gap-families.ts`).
 */
export function squaresToFill(
  map: GapMap,
  squares: Readonly<Record<string, GapCellSupply>>,
  notForMe: readonly HueFamily[] = []
): CollectionGapCell[] {
  return recommendFillableGapCells(
    map.analysis,
    Object.fromEntries(
      Object.entries(squares).map(([key, supply]) => {
        const family = parseGapCellKey(key)?.hueFamily;
        return [key, family && notForMe.includes(family) ? 0 : supply.measured];
      })
    )
  );
}

/** "Yellows/Golds" in the middle of a sentence. */
export function familyName(family: HueFamily): string {
  return GAP_HUE_META[family].label.toLowerCase();
}

/** Black or white, whichever is easier to read on `hex` (at least 4.5:1 on any color). */
export function readableTextOn(hex: string): "#000000" | "#FFFFFF" {
  return contrastRatio(hex, "#000000") >= contrastRatio(hex, "#FFFFFF") ? "#000000" : "#FFFFFF";
}

/** WCAG contrast ratio of two `#RRGGBB` colors, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((at) => {
      const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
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
