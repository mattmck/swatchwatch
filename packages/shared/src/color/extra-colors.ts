import { describeHexColor } from "../looks/color-words";
import { resolveDisplayHex, resolvePolishFinishes, type Polish } from "../types/polish";
import { normalizeHexColor } from "./hex-reconciliation";
import { colorDistance } from "./oklab";

/**
 * Shades with two colors (#1070, design docs/designs/multi-color-shades.md). Today only thermals: one
 * color when cold, another when warm. The first color is always the display color (`resolveDisplayHex`);
 * the extra one (`shade_extra_color`) is picked by hand and says which state it is, so the first color is
 * the other state. Nothing lies in between: two flat colors, never a gradient.
 *
 * Color Search finds a polish by either color. Everything that counts, files or groups polishes (Gap Map,
 * color families, tone, Looks, dupes) goes by the first color only.
 */
export const THERMAL_STATES = ["cold", "warm"] as const;
export type ThermalState = (typeof THERMAL_STATES)[number];

export interface ExtraColor {
  /** `#RRGGBB`, uppercase. */
  hex: string;
  /** The state in which the polish shows this color. */
  role: ThermalState;
}

export function isThermalState(value: unknown): value is ThermalState {
  return (THERMAL_STATES as readonly unknown[]).includes(value);
}

export function otherThermalState(state: ThermalState): ThermalState {
  return state === "cold" ? "warm" : "cold";
}

/** Two colors this close (OKLAB) are not saved as two, and are drawn as one. */
export const EXTRA_COLOR_MIN_DISTANCE = 0.05;

/** True when two colors are far enough apart to be the two colors of one polish. */
export function areTwoColors(first: string, extra: string): boolean {
  return colorDistance(first, extra) > EXTRA_COLOR_MIN_DISTANCE;
}

/** The finish that makes a polish a thermal; a finish guessed from the photo does not count. */
export const THERMAL_FINISH = "thermal";

export function isThermal(polish: { finish?: string | null; finishes?: readonly string[] | null }): boolean {
  return resolvePolishFinishes(polish).some((finish) => finish.toLowerCase() === THERMAL_FINISH);
}

/** What the mark on a thermal says, on the page and to a screen reader. */
export const THERMAL_WORDS = "Thermal: changes color with temperature";

export type ColoredPolish = { [K in "vendorHex" | "detectedHex" | "nameHex"]?: string | null } &
  Pick<Polish, "extraColors">;

function firstHex(polish: ColoredPolish): string | null {
  return normalizeHexColor(resolveDisplayHex(polish as Pick<Polish, "vendorHex" | "detectedHex" | "nameHex">));
}

export interface NearestDistance {
  /** OKLAB distance from the target to the nearer of the polish's colors. */
  distance: number;
  /** The state whose color matched, when it was the extra color; null when it was the first one. */
  role: ThermalState | null;
}

/**
 * How far a polish is from a color, by whichever of its colors is nearer; the first color wins a tie. Null
 * without a usable display color, whatever else is stored. The API applies the same rule in SQL
 * (`buildNearHexDistanceSql` with `extraColors`, packages/functions/src/lib/near-hex.ts).
 */
export function nearestDistance(polish: ColoredPolish, target: string): NearestDistance | null {
  const first = firstHex(polish);
  if (!first) return null;
  let nearest: NearestDistance = { distance: colorDistance(first, target), role: null };
  for (const { hex, role } of polish.extraColors ?? []) {
    const distance = colorDistance(hex, target);
    if (distance < nearest.distance) nearest = { distance, role };
  }
  return nearest;
}

export interface TwoColors {
  first: { hex: string; state: ThermalState };
  extra: { hex: string; state: ThermalState };
}

/** Both colors of a polish as they are drawn, or null when it is drawn in one color. */
export function twoColors(polish: ColoredPolish): TwoColors | null {
  const first = firstHex(polish);
  const extra = polish.extraColors?.[0];
  if (!first || !extra || !areTwoColors(first, extra.hex)) return null;
  return {
    first: { hex: first, state: otherThermalState(extra.role) },
    extra: { hex: extra.hex, state: extra.role },
  };
}

/** "Dark purple when cold, pale pink when warm". */
export function describeTwoColors({ first, extra }: TwoColors): string {
  const firstWord = describeHexColor(first.hex);
  let extraWord = describeHexColor(extra.hex);
  if (extraWord === firstWord) extraWord = `another ${extraWord}`;
  const words = `${firstWord} when ${first.state}, ${extraWord} when ${extra.state}`;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What Color Search says on a row it found by the extra color. */
export function matchesWhen(role: ThermalState): string {
  return `Matches when ${role}`;
}
