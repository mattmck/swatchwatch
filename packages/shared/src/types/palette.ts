import type { ThermalState } from "../color/extra-colors";

export type HarmonyType =
  | "similar"
  | "complementary"
  | "split-complementary"
  | "analogous"
  | "triadic"
  | "tetradic"
  | "monochromatic";

export type PaletteHarmonyType = Exclude<HarmonyType, "similar">;

export interface PaletteSuggestion {
  harmony: PaletteHarmonyType;
  /** 0-1 confidence score for the detected harmony fit. */
  confidence: number;
  /** User-selected anchor colors used for fitting and completion. */
  anchors: string[];
  /** Palette source color selected by detection. */
  sourceHex: string;
  /** Full target palette including source as index 0. */
  targetHexes: string[];
  /** Missing target slots not covered by current anchors. */
  completionHexes: string[];
}

export type HueFamily =
  | "reds"
  | "oranges-corals"
  | "yellows-golds"
  | "greens"
  | "blues-teals"
  | "purples-violets"
  | "pinks-magentas"
  | "neutrals";

export type LightnessBand =
  | "dark"
  | "dark-medium"
  | "medium"
  | "medium-light"
  | "light";

export interface CollectionGapCell {
  hueFamily: HueFamily;
  lightnessBand: LightnessBand;
  count: number;
}

export interface CollectionGapAnalysis {
  cells: CollectionGapCell[];
  missing: CollectionGapCell[];
  underrepresented: CollectionGapCell[];
}

/** Catalog shades the caller does not own in one gap cell. */
export interface GapCellSupply {
  /** All of them, the ones with a color guessed from the name included. */
  available: number;
  /** Only those with a measured color (vendor or detected hex). */
  measured: number;
}

/** `GET /api/catalog/gap-squares`: every cell, keyed `hueFamily:lightnessBand` (`gapCellKey`). */
export interface GapSquaresResponse {
  squares: Record<string, GapCellSupply>;
}

/** Most colors one `GET /api/catalog/nearest-colors` request may name: eight palette colors through every harmony. */
export const NEAREST_COLORS_MAX = 128;

/** The polish nearest a color, with only what names it. */
export interface NearestColorMatch {
  shadeId: string;
  brand: string;
  name: string;
  /**
   * The color that matched, `#RRGGBB`: its display hex, or the extra color of a thermal (`role`).
   * Always a measured one, never a guess from the name.
   */
  hex: string;
  /** Present when the extra color matched: the state in which the polish shows it. */
  role?: ThermalState;
  /** OKLAB distance to the color asked for, equal to `colorDistance(match.hex, hex)`. */
  distance: number;
}

/**
 * `GET /api/catalog/nearest-colors`: per color asked for, the nearest measured color polish the caller
 * does not own, however far away it is; `null` only when no polish passes the filters.
 */
export interface NearestColorsResponse {
  colors: { hex: string; nearest: NearestColorMatch | null }[];
}
