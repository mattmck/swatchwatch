import { createHash } from "node:crypto";
import {
  COMPUTED_TREND_TITLES,
  composeTrendLooks,
  describeHexColor,
  oklabToHex,
  type OKLab,
  type TrendSet,
  type TrendStop,
} from "swatchwatch-shared";
import { GAP_SQUARE_SQL } from "./gap-square";
import { NEAR_HEX_TIER_SQL } from "./near-hex";

/**
 * Trend sets computed from what is new in the catalog (#999). "New" is when SwatchWatch first saw a
 * shade, not when the brand launched it, and the texts say no more than that.
 */

export const ARRIVAL_DAYS = 60;
/** Fewer new polishes than this say nothing about a trend. */
const MIN_NEW = 30;
const MIN_NEW_FROM_BRANDS = 8;
/** One bottle is not a main color of a brand's news. */
const MIN_PER_BRAND_COLOR = 2;
/** A color or finish stands out when its share among the new polishes is this many times its share before. */
const MIN_LIFT = 1.5;
/** …and at least this many new polishes have it. */
const MIN_PER_GROUP = 4;
const MAX_STOPS = 5;
/** Every set offers a choice of looks, or it is not offered. */
const MIN_LOOKS = 2;

/**
 * The polishes both queries count ($1 = caller, $2 = days): shared catalog shades (never a private
 * submission, a merged or an excluded one), color polishes with a measured color. A brand counts only
 * while its older shades outnumber its new ones: otherwise its listing is being imported, which is no trend.
 */
const POOL_SQL = `
  WITH candidate AS (
    SELECT s.shade_id, s.brand_id, s.finishes, s.oklab_l, s.oklab_a, s.oklab_b,
           ${GAP_SQUARE_SQL} AS square,
           s.created_at >= now() - make_interval(days => $2::int) AS is_new
    FROM shade s
    WHERE s.status = 'active'
      AND s.merged_into_shade_id IS NULL
      AND s.product_category = 'color'
      AND ${NEAR_HEX_TIER_SQL} = 0
  ),
  known_brand AS (
    SELECT brand_id FROM candidate
    GROUP BY brand_id
    HAVING COUNT(*) FILTER (WHERE NOT is_new) > COUNT(*) FILTER (WHERE is_new)
  ),
  mine AS (
    SELECT ui.shade_id, owned.brand_id
    FROM user_inventory_item ui
    JOIN shade owned ON owned.shade_id = ui.shade_id
    WHERE ui.user_id = $1
      AND ui.status = 'owned'
  ),
  pool AS (
    SELECT c.*,
           c.is_new
             AND c.brand_id IN (SELECT brand_id FROM mine)
             AND c.shade_id NOT IN (SELECT shade_id FROM mine) AS from_my_brand
    FROM candidate c
    JOIN known_brand USING (brand_id)
  )`;

const medians = (prefix: string, filter: string) =>
  ["l", "a", "b"]
    .map((axis) => `percentile_cont(0.5) WITHIN GROUP (ORDER BY oklab_${axis}) FILTER (WHERE ${filter}) AS "${prefix}${axis.toUpperCase()}"`)
    .join(",\n         ");

/** Per Gap Map square: how many are new, how many are older, and the middle color of the new ones. */
export const ARRIVAL_COLORS_SQL = `${POOL_SQL}
  SELECT COUNT(*) FILTER (WHERE is_new)::int AS "newCount",
         COUNT(*) FILTER (WHERE NOT is_new)::int AS "olderCount",
         COUNT(*) FILTER (WHERE from_my_brand)::int AS "brandCount",
         (SELECT COUNT(DISTINCT brand_id) FROM pool WHERE from_my_brand)::int AS "brands",
         ${medians("new", "is_new")},
         ${medians("brand", "from_my_brand")}
  FROM pool
  GROUP BY square
  ORDER BY square`;

export const ARRIVAL_FINISHES_SQL = `${POOL_SQL}
  SELECT lower(finish) AS finish,
         COUNT(*) FILTER (WHERE is_new)::int AS "newCount",
         COUNT(*) FILTER (WHERE NOT is_new)::int AS "olderCount"
  FROM pool, unnest(finishes) AS finish
  GROUP BY 1
  ORDER BY 1`;

export interface ArrivalColorRow {
  newCount: number;
  olderCount: number;
  brandCount: number;
  /** Brands behind all the rows' `brandCount` together, the same on every row. */
  brands: number;
  newL: number | null;
  newA: number | null;
  newB: number | null;
  brandL: number | null;
  brandA: number | null;
  brandB: number | null;
}

export interface ArrivalFinishRow {
  finish: string;
  newCount: number;
  olderCount: number;
}

const total = <T>(rows: readonly T[], count: (row: T) => number) => rows.reduce((sum, row) => sum + count(row), 0);

/** The groups whose share among the new polishes stands out, by how many more there are than expected. */
function standingOut<T extends { newCount: number; olderCount: number }>(rows: readonly T[], newTotal: number, olderTotal: number): T[] {
  // One is added, so a group that is all new does not divide by nothing.
  const expected = (row: T) => (newTotal * (row.olderCount + 1)) / (olderTotal + 1);
  return rows
    .filter((row) => row.newCount >= MIN_PER_GROUP && row.newCount >= expected(row) * MIN_LIFT)
    .sort((a, b) => b.newCount - expected(b) - (a.newCount - expected(a)));
}

/** The first `MAX_STOPS` colors, each with its own name. */
function stopsOf(colors: readonly OKLab[]): TrendStop[] {
  const stops = new Map<string, TrendStop>();
  for (const lab of colors) {
    const name = describeHexColor(oklabToHex(lab));
    if (stops.size < MAX_STOPS && !stops.has(name)) stops.set(name, { name, lab });
  }
  return [...stops.values()];
}

const listed = (words: readonly string[]) => new Intl.ListFormat("en-GB", { type: "conjunction" }).format(words);
const capitalized = (text: string) => `${text[0].toUpperCase()}${text.slice(1)}`;
const labOf = (l: number | null, a: number | null, b: number | null): OKLab[] => (l === null || a === null || b === null ? [] : [{ L: l, a, b }]);

/** Which set this is (always the same, so links to it last) and which palette it has today. */
function identityOf(id: keyof typeof COMPUTED_TREND_TITLES, stops: readonly TrendStop[]) {
  const colors = stops.map((stop) => oklabToHex(stop.lab)).join();
  return { id, title: COMPUTED_TREND_TITLES[id], palette: createHash("sha256").update(colors).digest("hex").slice(0, 8) };
}

/** Up to two sets, none when the catalog has too little to say. Pure. */
export function arrivalTrendSets(colors: readonly ArrivalColorRow[], finishes: readonly ArrivalFinishRow[], today: string): TrendSet[] {
  const newTotal = total(colors, (row) => row.newCount);
  const olderTotal = total(colors, (row) => row.olderCount);
  const shared = { kind: "arrivals", window: null, source: "computed", reviewedOn: today } as const;
  const sets: TrendSet[] = [];

  if (newTotal >= MIN_NEW) {
    const stops = stopsOf(standingOut(colors, newTotal, olderTotal).flatMap((row) => labOf(row.newL, row.newA, row.newB)));
    const looks = composeTrendLooks(stops);
    if (looks.length >= MIN_LOOKS) {
      const newFinishes = standingOut(finishes, newTotal, olderTotal).slice(0, 2).map((row) => row.finish);
      const words = listed([...stops.slice(0, 2).map((s) => s.name), ...newFinishes.slice(0, 1)]);
      sets.push({
        ...shared,
        ...identityOf("arriving-now", stops),
        whyNow: `${capitalized(words)} stand out among the ${newTotal} polishes new to SwatchWatch in the last ${ARRIVAL_DAYS} days.`,
        stops,
        finishes: newFinishes,
        looks,
        vibe: { occasion: "everyday", mood: "bold" },
      });
    }
  }

  const fromBrands = total(colors, (row) => row.brandCount);
  if (fromBrands >= MIN_NEW_FROM_BRANDS) {
    const most = colors.filter((row) => row.brandCount >= MIN_PER_BRAND_COLOR).sort((a, b) => b.brandCount - a.brandCount);
    const stops = stopsOf(most.flatMap((row) => labOf(row.brandL, row.brandA, row.brandB)));
    const looks = composeTrendLooks(stops);
    const { brands } = colors[0];
    if (looks.length >= MIN_LOOKS) {
      sets.push({
        ...shared,
        ...identityOf("your-brands", stops),
        whyNow: `The main colors of ${fromBrands} new polishes from ${brands > 1 ? `${brands} brands` : "a brand"} you own, seen in the last ${ARRIVAL_DAYS} days.`,
        stops,
        finishes: [],
        looks,
        vibe: { occasion: "everyday", mood: "playful" },
      });
    }
  }
  return sets;
}
