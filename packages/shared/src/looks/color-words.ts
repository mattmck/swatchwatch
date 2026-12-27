import { classifyHexColorFamily, COLOR_FAMILY_LABELS } from "../color/color-family";
import { hexToOklab } from "../color/oklab";

/**
 * Plain words for a color with no polish name, e.g. "pale pink", "dark blue", "off-white": a hex code
 * means nothing to most people. The base word is the shared color family; lightness adds the rest.
 */
export function describeHexColor(hex: string): string {
  const family = classifyHexColorFamily(hex);
  if (!family) return "similar";
  const { L, a, b } = hexToOklab(hex);
  const chroma = Math.hypot(a, b);
  if (family === "black") return "black";
  // A light, faintly tinted color is binned as grey or white, but reads as its tint on a nail.
  if ((family === "grey" && L >= 0.86 && chroma >= 0.015) || (family === "white" && chroma >= 0.02)) {
    return `pale ${tintWord(a, b)}`;
  }
  if (family === "white") return chroma < 0.01 ? "white" : "off-white";
  return `${lightnessWord(family, L)}${COLOR_FAMILY_LABELS[family].toLowerCase()}`;
}

function tintWord(a: number, b: number): string {
  const hue = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  if (hue < 45 || hue >= 330) return "pink";
  if (hue < 110) return "beige";
  if (hue < 200) return "green";
  return hue < 280 ? "blue" : "purple";
}

function lightnessWord(family: string, L: number): string {
  if (family === "coral" || family === "nude") return "";
  // Yellow is light by nature: gold sits where other colors are already pale.
  if (family === "yellow") return L < 0.8 ? "deep " : "";
  if (L >= 0.82) return "pale ";
  if (L >= 0.68) return "light ";
  return L < 0.45 ? "dark " : "";
}

/** What to look for when no polish is known, e.g. "pale pink shade" or "pale purple topper". */
export function wantedShade(step: { role: string; targetHex: string }): string {
  return `${describeHexColor(step.targetHex)} ${step.role === "topper" ? "topper" : "shade"}`;
}
