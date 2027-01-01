"use client";

import { twoColors, type ColoredPolish, type TwoColors } from "swatchwatch-shared";
import { useUserFeatures } from "@/lib/use-user-features";

const oneColor = () => null;

/**
 * Both colors of a polish to draw and to name, or null for one (#1070). Always null while the feature
 * `multiColor` is off: every page then shows a thermal by its first color, as before.
 */
export function useTwoColors(): (polish: ColoredPolish) => TwoColors | null {
  return useUserFeatures().multiColor ? twoColors : oneColor;
}
