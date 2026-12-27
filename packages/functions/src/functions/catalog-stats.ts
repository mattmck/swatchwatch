import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import type { CatalogColor, CatalogStatsResponse } from "swatchwatch-shared";
import { cacheGetJson, cacheSetJson } from "../lib/cache";
import { query } from "../lib/db";
import { internalServerError } from "../lib/errors";
import { withCors } from "../lib/http";

const CACHE_KEY = "catalog:stats:v2";
const CACHE_TTL_SECONDS = 60 * 60;

/** The chart the landing page draws: 28 columns of hues and 2 of greys, 5 tips from light to dark in each. */
const HUE_COLUMNS = 28;
const GREY_COLUMNS = 2;
const ROWS = 5;

/**
 * A color chart of the catalog. Taken row by row, a sample would be mostly pinks and greys, so the
 * hues are cut into columns that weigh a crowded hue less (the square root of its count), each column
 * into steps from light to dark, and each step gives one clear color. Greys get columns of their own;
 * colors in between are left out. Only colors a brand published or a product photo shows, each once.
 */
const COLOR_SAMPLE_SQL = `
  WITH visible AS (
    SELECT s.shade_id, s.finishes, s.oklab_l, s.oklab_a, s.oklab_b,
           UPPER(BTRIM(COALESCE(NULLIF(s.vendor_hex, ''), s.detected_hex))) AS hex
    FROM shade s
    WHERE s.status = 'active'
      AND s.product_category = 'color'
      AND s.oklab_l IS NOT NULL
  ), pool AS (
    SELECT DISTINCT ON (hex) shade_id, hex, finishes, oklab_l AS light,
           SQRT(oklab_a * oklab_a + oklab_b * oklab_b) AS chroma,
           DEGREES(ATAN2(oklab_b, oklab_a)) + 345
             - 360 * FLOOR((DEGREES(ATAN2(oklab_b, oklab_a)) + 345) / 360) AS hue
    FROM visible
    WHERE hex ~ '^#[0-9A-F]{6}$'
    ORDER BY hex, shade_id
  ), weighed AS (
    SELECT *, 1 / SQRT(COUNT(*) OVER (PARTITION BY FLOOR(hue / 5))) AS weight
    FROM pool
    WHERE chroma > 0.045
  ), columned AS (
    SELECT *, LEAST($1::int - 1, FLOOR($1::int
             * (SUM(weight) OVER (ORDER BY hue, shade_id) - weight) / SUM(weight) OVER ()))::int AS col
    FROM weighed
  ), stepped AS (
    SELECT shade_id, hex, finishes, chroma, col,
           NTILE($3::int) OVER (PARTITION BY col ORDER BY light DESC, shade_id) AS step
    FROM columned
    UNION ALL
    SELECT shade_id, hex, finishes, chroma, $1::int AS col,
           NTILE($2::int * $3::int) OVER (ORDER BY light DESC, shade_id) AS step
    FROM pool
    WHERE chroma < 0.02
  ), ranked AS (
    SELECT *, ROW_NUMBER() OVER (PARTITION BY col, step ORDER BY chroma DESC, shade_id) AS place,
           COUNT(*) OVER (PARTITION BY col, step) AS size
    FROM stepped
  )
  SELECT hex, finishes
  FROM ranked
  WHERE place = 1 + size / 4
  ORDER BY col, step`;

/**
 * This instance's last answer, on top of the shared Redis cache (which may be off). The promise is
 * kept while the count runs, so any number of visitors at once cost one count.
 */
let current: { expiresAt: number; stats: Promise<CatalogStatsResponse> } | null = null;

async function loadStats(): Promise<CatalogStatsResponse> {
  const cached = await cacheGetJson<CatalogStatsResponse>(CACHE_KEY);
  if (cached) return cached;
  // What catalog search can find: no private or excluded shades, no accessories.
  const [totals, sample] = await Promise.all([
    query<{ brands: number; shades: number }>(
      `SELECT COUNT(DISTINCT s.brand_id)::int AS brands,
              COUNT(*)::int                   AS shades
       FROM shade s
       WHERE s.status = 'active'
         AND s.product_category <> 'accessory'`
    ),
    query<CatalogColor>(COLOR_SAMPLE_SQL, [HUE_COLUMNS, GREY_COLUMNS, ROWS]),
  ]);
  const stats: CatalogStatsResponse = {
    brands: totals.rows[0]?.brands ?? 0,
    shades: totals.rows[0]?.shades ?? 0,
    colors: sample.rows.map(({ hex, finishes }) => ({ hex, finishes: finishes ?? [] })),
  };
  await cacheSetJson(CACHE_KEY, stats, CACHE_TTL_SECONDS);
  return stats;
}

function getStats(): Promise<CatalogStatsResponse> {
  if (current && current.expiresAt > Date.now()) return current.stats;
  const entry = { expiresAt: Date.now() + CACHE_TTL_SECONDS * 1000, stats: loadStats() };
  current = entry;
  // A failure is not kept: the next request counts again.
  entry.stats.catch(() => {
    if (current === entry) current = null;
  });
  return entry.stats;
}

/**
 * GET /api/catalog/stats
 *
 * How many brands and shades the shared catalog has, and a sample of its colors, for the landing page.
 * Anonymous: two totals and up to 150 colors with their finishes, no names and nothing about any user. At most a few hours old (an hour each in Redis, on this instance and in the browser).
 */
async function getCatalogStats(_request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  try {
    const stats = await getStats();
    return { status: 200, headers: { "Cache-Control": `public, max-age=${CACHE_TTL_SECONDS}`, Vary: "Origin" }, jsonBody: stats };
  } catch (error) {
    return internalServerError(context, error, "Failed to count the catalog", "catalog.stats");
  }
}

app.http("catalog-stats", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "catalog/stats",
  handler: withCors(getCatalogStats),
});
