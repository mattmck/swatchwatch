"use client";

import { useEffect, useState } from "react";
import type { CatalogStatsResponse } from "swatchwatch-shared";
import { catalogCountsLine } from "@/lib/catalog-counts";

// Not `lib/api.ts`: that would load the whole API client on the landing page for two numbers.
const STATS_URL = `${process.env.NEXT_PUBLIC_API_URL || "http://localhost:7071/api"}/catalog/stats`;

/**
 * How big the catalog is, read from the API after the page has shown. The line keeps its height
 * while it is empty, so nothing moves when the numbers come, or when they never do.
 */
export function MarketingCatalogCounts() {
  const [line, setLine] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(STATS_URL, { signal: controller.signal })
      .then((response) => (response.ok ? (response.json() as Promise<CatalogStatsResponse>) : null))
      .then((stats) => stats && setLine(catalogCountsLine(stats)))
      .catch(() => {
        // Without the numbers the page is complete.
      });
    return () => controller.abort();
  }, []);

  return (
    <p className="mt-3 min-h-5 text-sm font-medium text-brand-purple-deep dark:text-brand-lilac sm:min-h-6 sm:text-base">
      {line}
    </p>
  );
}
