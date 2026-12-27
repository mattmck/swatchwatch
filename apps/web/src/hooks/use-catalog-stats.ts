"use client";

import { useEffect, useState } from "react";
import type { CatalogStatsResponse } from "swatchwatch-shared";
import { loadCatalogStats } from "@/lib/catalog-stats";

/** The catalog's totals and colors: undefined until they come, null when they never do. */
export function useCatalogStats(): CatalogStatsResponse | null | undefined {
  const [stats, setStats] = useState<CatalogStatsResponse | null>();
  useEffect(() => {
    let gone = false;
    void loadCatalogStats().then((loaded) => {
      if (!gone) setStats(loaded);
    });
    return () => {
      gone = true;
    };
  }, []);
  return stats;
}
