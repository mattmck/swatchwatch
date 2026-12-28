/**
 * What Color Search says about one color: whether the user has it, could buy it, or that nothing
 * is close, and then what the closest polish is. Pure, so every rule here is unit-tested.
 *
 * "Have" is decided here, over the whole owned collection. What could be bought is the API's
 * answer for each color on its own (`GET /api/catalog/nearest-colors`), never the nearest row of a
 * fetched page: a page ranked for many colors is filled by the colors that have many polishes, and
 * says nothing about the others (#1040).
 */
import type { ExtraColor, NearestColorMatch, ThermalState } from "swatchwatch-shared";
import { describeHexColor, nearestDistance } from "swatchwatch-shared";
import { colorDistance } from "@/lib/color-utils";
import { uniqueHexes } from "@/lib/color-search-nearby";

/** OKLAB distance shown as 0%. */
const MATCH_SCALE_DISTANCE = 0.5;
/** Up to this OKLAB distance a polish counts as the color ("Have", "Buy"). */
export const CLOSE_MATCH_MAX_DISTANCE = 0.075;

/** The match % of a row. Rounded down, so nothing outside the limit reads as inside it. */
export function matchPercent(distance: number): number {
  return Math.floor((1 - Math.min(distance / MATCH_SCALE_DISTANCE, 1)) * 100 + 1e-9);
}

/** The limit in the words of the list: "85% or better". */
export const CLOSE_MATCH_MIN_PERCENT = matchPercent(CLOSE_MATCH_MAX_DISTANCE);

/** A color in words with its code: "dark red (#6B0000)". */
export function colorWords(hex: string): string {
  return `${describeHexColor(hex)} (${hex.toUpperCase()})`;
}

export interface ColoredPolish {
  id: string;
  brand: string;
  name: string;
  colorHex: string;
  /** The other color of a thermal: a polish is as near as the nearer of its two (#1070). */
  extraColors?: readonly ExtraColor[] | null;
}

type Colors = Pick<ColoredPolish, "colorHex" | "extraColors">;
type Measured = { distance: number; role: ThermalState | null };

/** By the rule of the API (`nearestDistance`), or "My Collection" would be in another order than "All". */
function distanceTo({ colorHex, extraColors }: Colors, target: string): Measured {
  return nearestDistance({ vendorHex: colorHex, extraColors: extraColors && [...extraColors] }, target) ?? { distance: Infinity, role: null };
}

/** The polish nearest a color, over a complete set only (the owned collection). */
export function findClosestPolish<T extends ColoredPolish>(
  targetHex: string,
  polishes: readonly T[],
): ({ polish: T } & Measured) | null {
  let closest: ({ polish: T } & Measured) | null = null;
  for (const polish of polishes) {
    const measured = distanceTo(polish, targetHex);
    if (!closest || measured.distance < closest.distance) closest = { polish, ...measured };
  }
  return closest;
}

/** Which of the colors a polish is nearest to, how near, and the state of a thermal whose color that is. */
export function nearestTargetOf(polish: Colors, targets: readonly string[]): { hex: string; index: number } & Measured {
  let nearest: { hex: string; index: number } & Measured = { hex: targets[0], index: 0, distance: Infinity, role: null };
  targets.forEach((hex, index) => {
    const measured = distanceTo(polish, hex);
    if (measured.distance < nearest.distance) nearest = { hex, index, ...measured };
  });
  return nearest;
}

/** Which of the colors a polish is nearest to, and how near. */
export function nearestTarget(colorHex: string, targets: readonly string[]): { hex: string; index: number; distance: number } {
  let nearest = { hex: targets[0], index: 0, distance: Infinity };
  targets.forEach((hex, index) => {
    const distance = colorDistance(hex, colorHex);
    if (distance < nearest.distance) nearest = { hex, index, distance };
  });
  return nearest;
}

/** `hex` is the color that matched, as in the API's answer: a color moved to a polish must stay near it. */
function toMatch(found: ({ polish: ColoredPolish } & Measured) | null): NearestColorMatch | null {
  if (!found) return null;
  const { polish, distance, role } = found;
  const matched = (role && polish.extraColors?.find((extra) => extra.role === role)?.hex) || polish.colorHex;
  return { shadeId: polish.id, brand: polish.brand, name: polish.name, hex: matched.toUpperCase(), ...(role ? { role } : {}), distance };
}

function nearer(a: NearestColorMatch | null, b: NearestColorMatch | null): NearestColorMatch | null {
  if (!a || !b) return a ?? b;
  return a.distance <= b.distance ? a : b;
}

/** `none`: no polish within the limit. `checking` / `unknown`: the answer is on its way / did not come. */
export type ColorAvailability = "have" | "buy" | "none" | "checking" | "unknown";

export interface ColorAvailabilityInfo {
  status: ColorAvailability;
  /** The polish it rests on; for `none` the closest there is, if any. */
  match: NearestColorMatch | null;
}

export interface ColorMatchSources {
  /** Owned polishes with a measured color; `null` until the collection is in. */
  owned: readonly ColoredPolish[] | null;
  ownedFailed: boolean;
  /** The API's nearest polish not owned, per color (`#RRGGBB`). */
  toBuy: ReadonlyMap<string, NearestColorMatch | null>;
  toBuyFailed: boolean;
  /** Measured polishes that left the collection on this page, after the API answered. */
  noLongerOwned?: readonly ColoredPolish[];
}

/** What of `toBuy` still holds: a polish added on this page is owned now, one used up is not. */
function nearestToBuy(hex: string, sources: ColorMatchSources): NearestColorMatch | null | undefined {
  const answer = sources.toBuy.get(hex.toUpperCase());
  if (answer === undefined) return undefined;
  const added = answer !== null && sources.owned?.some((polish) => polish.id === answer.shadeId);
  return nearer(added ? null : answer, toMatch(findClosestPolish(hex, sources.noLongerOwned ?? [])));
}

/** A palette color, and the polish to buy whose color it was moved to, if it was. */
export interface PaletteColor {
  hex: string;
  toBuy?: NearestColorMatch;
}

export function colorAvailability(color: PaletteColor, sources: ColorMatchSources): ColorAvailabilityInfo {
  const owned = toMatch(findClosestPolish(color.hex, sources.owned ?? []));
  if (owned && owned.distance <= CLOSE_MATCH_MAX_DISTANCE) return { status: "have", match: owned };
  if (sources.owned === null) return { status: sources.ownedFailed ? "unknown" : "checking", match: null };
  if (color.toBuy) return { status: "buy", match: color.toBuy };
  const toBuy = nearestToBuy(color.hex, sources);
  if (toBuy === undefined) return { status: sources.toBuyFailed ? "unknown" : "checking", match: null };
  if (toBuy && toBuy.distance <= CLOSE_MATCH_MAX_DISTANCE) return { status: "buy", match: toBuy };
  return { status: "none", match: nearer(owned, toBuy) };
}

/** What a color's swatch is called: its color in words, then what is true of it. */
export function availabilityLabel(hex: string, { status, match }: ColorAvailabilityInfo, filtered: boolean): string {
  const polish = match ? `${match.name} by ${match.brand}` : "";
  const said = {
    have: `Have, ${polish}`,
    buy: `Buy, for example ${polish}`,
    none: `No match, nothing is ${CLOSE_MATCH_MIN_PERCENT}% or better${filtered ? " with your filters" : ""}${
      match ? `. Closest: ${polish}, ${matchPercent(match.distance)}%` : ""
    }`,
    checking: "Checking…",
    unknown: "Couldn’t check",
  }[status];
  return `${colorWords(hex)}: ${said}`;
}

export type HarmonyColorSet = "any" | "all" | "collection";

/**
 * Each color moved to the nearest polish of the chosen set, the source color kept. `null` while the
 * set's polishes are not in: the colors are then not known, and nothing may be ranked by them.
 * A color guessed from a name is not one to build on, unless the user has no measured one. When the
 * set did not load, or has no polish at all, the colors stay as they are.
 */
export function snapToPolishes(
  hexes: readonly string[],
  sourceHex: string | null,
  set: HarmonyColorSet,
  sources: ColorMatchSources,
  ownedGuesses: readonly ColoredPolish[] = [],
): PaletteColor[] | null {
  const plain = hexes.map((hex) => ({ hex: hex.toUpperCase() }));
  if (set === "any") return plain;
  if (sources.owned === null) return sources.ownedFailed ? plain : null;
  const owned = set === "collection" && sources.owned.length === 0 ? ownedGuesses : sources.owned;
  const source = sourceHex?.toUpperCase();
  const snapped: PaletteColor[] = [];
  for (const color of plain) {
    if (color.hex === source) {
      snapped.push(color);
      continue;
    }
    const have = toMatch(findClosestPolish(color.hex, owned));
    if (set === "collection") {
      snapped.push(have ? { hex: have.hex } : color);
      continue;
    }
    const toBuy = nearestToBuy(color.hex, sources);
    if (toBuy === undefined) return sources.toBuyFailed ? plain : null;
    const nearest = nearer(have, toBuy);
    if (!nearest) snapped.push(color);
    else if (nearest === toBuy) snapped.push({ hex: nearest.hex.toUpperCase(), toBuy: { ...nearest, distance: 0 } });
    else snapped.push({ hex: nearest.hex });
  }
  return snapped;
}

/**
 * The colors the API is asked about one by one. The user's own polishes need no question, so with
 * "My polishes" only the colors left without one are asked, once the collection is in. At most
 * `NEAREST_COLORS_MAX`: eight palette colors through six harmonies are 112, and a harmony 14.
 */
export function colorsToCheck(input: {
  set: HarmonyColorSet;
  sources: Omit<ColorMatchSources, "toBuyFailed">;
  ownedGuesses: readonly ColoredPolish[];
  /** The user's palette. */
  palette: readonly string[];
  /** The recommended palettes on screen, before their colors are moved to polishes. */
  palettes: readonly { sourceHex: string; slots: readonly string[] }[];
  /** The colors of the picked harmony, which only "The catalog" has to look up. */
  harmony: readonly string[];
}): string[] {
  const { set, palette, palettes } = input;
  const sources = { ...input.sources, toBuyFailed: false };
  if (set !== "collection") {
    return uniqueHexes([...palette, ...palettes.flatMap(({ slots }) => slots), ...(set === "all" ? input.harmony : [])]);
  }
  const colors = palettes.map(({ slots, sourceHex }) => snapToPolishes(slots, sourceHex, set, sources, input.ownedGuesses));
  if (colors.includes(null)) return [];
  return uniqueHexes([...palette, ...colors.flatMap((slots) => slots?.map((color) => color.hex) ?? [])]).filter(
    (hex) => colorAvailability({ hex }, sources).status !== "have",
  );
}

/**
 * The line over the list when its first row is not a close match: the list is still the closest
 * there is, but nobody should take it for the color. `null` when there is nothing to say.
 */
export function closestMessage(
  first: { brand: string; name: string; distance: number; estimated: boolean } | undefined,
  targets: readonly string[],
  scope: "all" | "collection",
): string | null {
  if (!first || targets.length === 0) return null;
  if (first.estimated) return "These colors are only guessed from the names, so how close they are is not known.";
  if (first.distance <= CLOSE_MATCH_MAX_DISTANCE) return null;
  const what = targets.length === 1 ? `this ${describeHexColor(targets[0])}` : "any of these colors";
  const where = scope === "collection" ? "Nothing in your collection is" : "Nothing here is";
  return `${where} an ${CLOSE_MATCH_MIN_PERCENT}% match or better for ${what}. Closest: ${first.name} by ${first.brand}, ${matchPercent(first.distance)}%.`;
}
