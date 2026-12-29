/**
 * The Gap Map's rules (#104, #1003, #1088): the web's `/polishes/gaps` and the Expo app's Collection gaps. Shared code
 * and the API call one place on the map a "gap cell" (`hueFamily:lightnessBand`, `gaps.ts`); on screen it is a square.
 *
 * One rule for every number: each owned color polish counts once, on the square of its display color
 * (`resolveDisplayHex`: the brand's, else the one measured from a photo, else the guess from its name). So the
 * squares add up to `placed.length`, and a square's number is the length of its list.
 */
import { resolveProductCategory } from "../constants/product-categories";
import { isOwnedPolish } from "../inventory/status";
import type { CollectionGapAnalysis, CollectionGapCell, GapCellSupply, HueFamily, LightnessBand } from "../types/palette";
import { resolveDisplayHex, type Polish } from "../types/polish";
import { isEstimatedDisplayHex } from "./estimated-hex";
import {
  classifyHexToGapCell,
  GAP_HUE_META,
  gapCellKey,
  parseGapCellKey,
  recommendFillableGapCells,
} from "./gaps";

type SquareId = Pick<CollectionGapCell, "hueFamily" | "lightnessBand">;

/** How well a square is covered: no polish, no more than a few (`analysis.underrepresented`), or more. */
export type SquareState = "none" | "few" | "covered";

export const GAP_BAND_LABELS: Record<LightnessBand, string> = {
  dark: "Dark",
  "dark-medium": "Medium dark",
  medium: "Medium",
  "medium-light": "Medium light",
  light: "Light",
};

/** "Medium dark reds", for headings and suggestions. */
export function squareName({ hueFamily, lightnessBand }: SquareId): string {
  return `${GAP_BAND_LABELS[lightnessBand]} ${GAP_HUE_META[hueFamily].label.toLowerCase()}`;
}

/** "Reds, dark": where a square is, for a screen reader; how many it holds is said after it. */
export function squarePlace({ hueFamily, lightnessBand }: SquareId): string {
  return `${GAP_HUE_META[hueFamily].label}, ${GAP_BAND_LABELS[lightnessBand].toLowerCase()}`;
}

/** An owned polish and the square its color is on. */
export interface PlacedPolish {
  polish: Polish;
  hex: string;
  /** The color is a guess from the polish's name: shown as "Estimated color". */
  estimated: boolean;
  squareKey: string;
}

/** The owned color polishes with their square, by brand and name, and how many have no color to go by. */
export function placePolishes(polishes: readonly Polish[]): { placed: PlacedPolish[]; withoutColor: number } {
  const placed: PlacedPolish[] = [];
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
  return { placed, withoutColor };
}

/** How well each square is covered, by its key. */
export function squareStates(analysis: Pick<CollectionGapAnalysis, "cells" | "underrepresented">): Map<string, SquareState> {
  const few = new Set(analysis.underrepresented.map(gapCellKey));
  return new Map(
    analysis.cells.map((cell) => {
      const key = gapCellKey(cell);
      return [key, cell.count === 0 ? "none" : few.has(key) ? "few" : "covered"];
    })
  );
}

/**
 * "What to add next": squares with none or a few that the catalog has measured colors for, the biggest shortfall
 * first, except in the color families the user said are not for them.
 */
export function squaresToFill(
  analysis: CollectionGapAnalysis,
  squares: Readonly<Record<string, GapCellSupply>>,
  notForMe: readonly HueFamily[] = []
): CollectionGapCell[] {
  return recommendFillableGapCells(
    analysis,
    Object.fromEntries(
      Object.entries(squares).map(([key, supply]) => {
        const family = parseGapCellKey(key)?.hueFamily;
        return [key, family && notForMe.includes(family) ? 0 : supply.measured];
      })
    )
  );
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
