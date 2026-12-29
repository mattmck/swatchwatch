import type { Polish } from "../types/polish";
import { resolveDisplayHexDetailed } from "./hex-reconciliation";

/**
 * Who says that a polish has this color (#1039).
 * - `brand`: the brand's or a shop's own value in the catalog.
 * - `checked`: somebody at SwatchWatch picked it, from a photo or by its code (#1132).
 * - `you`: the user picked it, for a polish that is only theirs.
 * - `user`: the user who made the polish picked it, before it came into the catalog.
 * - `photo`: measured from a picture.
 * - `name`: a guess from the color name.
 */
export type ColorSource = "brand" | "checked" | "you" | "user" | "photo" | "name";

/**
 * The words both apps use for a source: `text` in a sentence, after the color ("#C2185B, from the brand"),
 * `label` under a square of it ("Brand's color"). The only place they are written.
 */
export const COLOR_SOURCE_WORDS: Readonly<Record<ColorSource, { text: string; label: string }>> = Object.freeze({
  brand: { text: "from the brand", label: "Brand's color" },
  checked: { text: "checked by SwatchWatch", label: "Checked color" },
  you: { text: "picked by you", label: "Color you picked" },
  user: { text: "picked by a user", label: "Picked by a user" },
  photo: { text: "measured from a photo", label: "Measured from a photo" },
  name: { text: "guessed from the name", label: "Guessed from the name" },
});

type WithColors = Pick<Polish, "vendorHex" | "detectedHex" | "nameHex" | "vendorHexPicked" | "vendorHexChecked" | "ownSubmitted">;

/**
 * `vendorHex` is the brand's color unless a user picked it (`vendorHexPicked`) or an admin did (`vendorHexChecked`).
 * On a private polish of the caller's (`ownSubmitted`) no brand said anything, whatever is stored about it.
 */
function vendorSource({ ownSubmitted, vendorHexPicked, vendorHexChecked }: WithColors): ColorSource {
  if (ownSubmitted) return "you";
  if (vendorHexChecked) return "checked";
  return vendorHexPicked ? "user" : "brand";
}

/** Where the color shown for the polish (`resolveDisplayHex`) comes from; null when it has none. */
export function displayColorSource(polish: WithColors): ColorSource | null {
  const { source } = resolveDisplayHexDetailed(polish);
  if (source === "none") return null;
  if (source === "vendor") return vendorSource(polish);
  return source === "detected" ? "photo" : "name";
}

/** Every color known of the polish with its source, best first. The guess from the name counts only when it is all there is. */
export function knownColors(polish: WithColors): { hex: string; source: ColorSource }[] {
  const measured: { hex: string; source: ColorSource }[] = [
    ...(polish.vendorHex ? [{ hex: polish.vendorHex, source: vendorSource(polish) }] : []),
    ...(polish.detectedHex ? [{ hex: polish.detectedHex, source: "photo" as const }] : []),
  ];
  if (measured.length > 0 || !polish.nameHex) return measured;
  return [{ hex: polish.nameHex, source: "name" }];
}
