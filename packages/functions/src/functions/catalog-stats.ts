import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import type { CatalogStatsResponse } from "swatchwatch-shared";
import { cacheGetJson, cacheSetJson } from "../lib/cache";
import { query } from "../lib/db";
import { internalServerError } from "../lib/errors";
import { withCors } from "../lib/http";

const CACHE_KEY = "catalog:stats";
const CACHE_TTL_SECONDS = 60 * 60;

/**
 * This instance's last answer, on top of the shared Redis cache (which may be off). The promise is
 * kept while the count runs, so any number of visitors at once cost one query.
 */
let current: { expiresAt: number; stats: Promise<CatalogStatsResponse> } | null = null;

async function loadStats(): Promise<CatalogStatsResponse> {
  const cached = await cacheGetJson<CatalogStatsResponse>(CACHE_KEY);
  if (cached) return cached;
  // What catalog search can find: no private or excluded shades, no accessories.
  const result = await query<CatalogStatsResponse>(
    `SELECT COUNT(DISTINCT s.brand_id)::int AS brands,
            COUNT(*)::int                   AS shades
     FROM shade s
     WHERE s.status = 'active'
       AND s.product_category <> 'accessory'`
  );
  const stats = { brands: result.rows[0]?.brands ?? 0, shades: result.rows[0]?.shades ?? 0 };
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
 * How many brands and shades the shared catalog has, for the landing page. Anonymous: two totals,
 * nothing about any user. At most a few hours old (an hour each in Redis, on this instance and in the browser).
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
