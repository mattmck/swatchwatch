import { clampOklchToSrgb } from "../../color/gamut";
import type { MonthDay, TrendStop } from "./types";

/** A stop from lightness (0–1), chroma and hue (degrees), kept inside sRGB; stored as OKLAB. */
export function stop(name: string, L: number, C: number, h: number): TrendStop {
  return { name, lab: clampOklchToSrgb(L, C, h) };
}

/** `days("12-01", "02-29")` */
export function days(from: string, to: string): { from: MonthDay; to: MonthDay } {
  const parse = (value: string): MonthDay => {
    const [month, day] = value.split("-").map(Number);
    return { month, day };
  };
  return { from: parse(from), to: parse(to) };
}
