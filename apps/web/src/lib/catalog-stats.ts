import type { CatalogStatsResponse } from "swatchwatch-shared";

// Not `lib/api.ts`: that would load the whole API client on the landing page for one request.
export const CATALOG_STATS_URL = `${process.env.NEXT_PUBLIC_API_URL || "http://localhost:7071/api"}/catalog/stats`;

let request: Promise<CatalogStatsResponse | null> | null = null;

/** The catalog's totals and color sample, asked for once per page load; null when they cannot be had. */
export function loadCatalogStats(): Promise<CatalogStatsResponse | null> {
  request ??= fetch(CATALOG_STATS_URL)
    .then((response) => (response.ok ? (response.json() as Promise<CatalogStatsResponse>) : null))
    // A copy from before the sample was added may still be in the browser's cache.
    .then((stats) => stats && { ...stats, colors: stats.colors ?? [] })
    .catch(() => null)
    .then((stats) => {
      if (!stats) request = null;
      return stats;
    });
  return request;
}
