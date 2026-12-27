import type { OKLab } from "../../color/oklab";
import type { LookMood, LookOccasion } from "../../types/looks";

/**
 * "Trending now" on `/polishes/looks` (#999): a dated palette with a few looks composed from it. The
 * written sets are in `editorial.ts` and `holidays.ts`; `GET /api/looks/trends` computes more from
 * recent arrivals in the catalog.
 */
export interface TrendSet {
  /** `[a-z0-9-]`, at most 30 characters; links to the set use it, and it starts its looks' template ids. */
  id: string;
  /**
   * Of a computed set, whose colors change under a fixed `id`: names the palette (8 hex digits) in the
   * template ids of its looks. A saved look is known by its template and polishes alone, so without it
   * looks of two palettes could be taken for one.
   */
  palette?: string;
  title: string;
  /** One line: why this set, now. */
  whyNow: string;
  /**
   * `season` follows the hemisphere and goes stale; `holiday` has the same dates everywhere and does
   * not; `arrivals` comes from the catalog and is current for as long as the API returns it.
   */
  kind: "season" | "holiday" | "arrivals";
  /** Dates for the northern hemisphere, both included; may wrap the new year. Null for `arrivals`. */
  window: { from: MonthDay; to: MonthDay } | null;
  stops: readonly TrendStop[];
  /** Preferred polish finishes for its color steps (lowercase); empty = any. */
  finishes: readonly string[];
  looks: readonly TrendLook[];
  /** What its looks are for; kept with a look when it is saved. */
  vibe: { occasion: LookOccasion; mood: LookMood };
  source: "editorial" | "computed";
  /** The day (`YYYY-MM-DD`) someone last checked it, or it was computed. */
  reviewedOn: string;
}

export interface MonthDay {
  month: number;
  day: number;
}

export interface TrendStop {
  /** The color in words, e.g. "pine green". */
  name: string;
  lab: OKLab;
}

/** How a look wears a palette; each style is used at most once in a set. */
export type TrendLookStyle = "french" | "gradient" | "mix";

/** A look of a set: which stop goes where (indexes into `stops`). */
export interface TrendLook {
  style: TrendLookStyle;
  base: number;
  accents: readonly [number, number];
  topper?: number;
}

/** `GET /api/looks/trends`: sets computed from the catalog, for the caller. */
export interface LookTrendsResponse {
  sets: TrendSet[];
}
