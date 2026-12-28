import { THERMAL_WORDS, describeTwoColors, isThermal, matchesWhen, twoColors, type Polish, type ThermalState } from "swatchwatch-shared";
import { useUserFeatures } from "./use-user-features";

/** What the app says of a thermal (#1070), as the web does; nothing while the feature `multiColor` is off. */
export function useThermalWords() {
  const { multiColor } = useUserFeatures();
  return {
    /** "Thermal: changes color with temperature", for any polish with that finish. */
    mark: (polish: Pick<Polish, "finish" | "finishes">): string | null => (multiColor && isThermal(polish) ? THERMAL_WORDS : null),
    /** "Dark purple when cold, pale pink when warm", once its second color is known. */
    both: (polish: Pick<Polish, "vendorHex" | "detectedHex" | "nameHex" | "extraColors">): string | null => {
      const colors = multiColor ? twoColors(polish) : null;
      return colors && describeTwoColors(colors);
    },
    /** "Matches when warm", when a search by color found it by its second color. */
    matched: (polish: Pick<Polish, "vendorHex" | "detectedHex" | "nameHex" | "extraColors">, role: ThermalState | null | undefined): string | null =>
      multiColor && role && twoColors(polish) ? matchesWhen(role) : null,
  };
}
