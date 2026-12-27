"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { resolveDisplayHex, type Polish } from "swatchwatch-shared";
import { listAllPolishes } from "@/lib/api";
import { isOwnedPolish } from "@/lib/inventory-status";
import {
  analyzeCollectionGaps,
  classifyHexToGapCell,
} from "@/lib/color-utils";
import { BrandSpinner } from "@/components/brand-spinner";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { trackOnboardingStepClicked } from "@/lib/metrics-events";
import { CATALOG_SEARCH_HREF } from "@/lib/onboarding";
import { LayoutGrid } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CellMatchesList, type CellBoundPolish, CellTip, GapGrid } from "./gaps-components";
import {
  cellKey,
  cellName,
  gapsHref,
  getGapSearchHref,
  getSeverity,
  parseGapCellParam,
  SEVERITY_META,
  sortCellsByGridOrder,
} from "./gaps-utils";

/**
 * Render the collection gap heatmap and selected-cell recommendations.
 *
 * Handles loading/error/empty states and derives cell severity + candidate
 * matches from the current polish catalog. The selected cell lives in the URL (`?cell=`, #348),
 * so browser back from a polish detail page restores it.
 */
export default function PolishCollectionGapsPage() {
  return (
    <Suspense fallback={<BrandSpinner label="Analyzing collection gaps…" />}>
      <PolishCollectionGapsContent />
    </Suspense>
  );
}

function PolishCollectionGapsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlCellKey = parseGapCellParam(searchParams.get("cell"));
  const [polishes, setPolishes] = useState<Polish[]>([]);
  const [loading, setLoading] = useState(true);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadPolishes() {
      try {
        setLoading(true);
        setError(null);
        // Phase 1: the heatmap only needs owned shades, which is a small fast query.
        // Color polishes only: toppers and coats have no meaningful hex (#349).
        const ownedRows = await listAllPolishes({
          availability: "owned",
          categories: ["color"],
          sortBy: "createdAt",
          sortOrder: "desc",
        });
        if (cancelled) return;
        setPolishes(ownedRows);
        setLoading(false);

        // An empty collection renders the "no collection yet" state, which never shows
        // catalog suggestions, so skip the large catalog request entirely.
        if (ownedRows.length === 0) {
          setCatalogLoading(false);
          return;
        }

        // Phase 2: the shared catalog feeds "You could add" suggestions. It is much
        // larger, so it loads in the background after the map is already interactive.
        try {
          const allRows = await listAllPolishes({ categories: ["color"], sortBy: "createdAt", sortOrder: "desc" });
          if (cancelled) return;
          const merged = new Map(allRows.map((polish) => [polish.id, polish]));
          for (const owned of ownedRows) merged.set(owned.id, owned);
          setPolishes(Array.from(merged.values()));
        } catch {
          // Suggestions are optional; the owned-only map stays usable, but say so.
          if (!cancelled) setCatalogError(true);
        } finally {
          if (!cancelled) setCatalogLoading(false);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load collection");
          setLoading(false);
          setCatalogLoading(false);
        }
      }
    }
    loadPolishes();
    return () => {
      cancelled = true;
    };
  }, []);

  const ownedPolishes = useMemo(
    () => polishes.filter(isOwnedPolish),
    [polishes],
  );
  const cellBoundPolishes = useMemo<CellBoundPolish[]>(() => {
    const rows: CellBoundPolish[] = [];
    for (const polish of polishes) {
      const hex = resolveDisplayHex(polish);
      if (!hex) continue;
      const normalizedHex = hex.toUpperCase();
      const cell = classifyHexToGapCell(normalizedHex);
      if (!cell) continue;
      rows.push({
        polish,
        colorHex: normalizedHex,
        hueFamily: cell.hueFamily,
        lightnessBand: cell.lightnessBand,
        owned: isOwnedPolish(polish),
      });
    }
    return rows.sort((a, b) => {
      const byBrand = a.polish.brand.localeCompare(b.polish.brand);
      if (byBrand !== 0) return byBrand;
      return a.polish.name.localeCompare(b.polish.name);
    });
  }, [polishes]);

  const ownedHexes = useMemo(() => {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const polish of ownedPolishes) {
      const hex = resolveDisplayHex(polish);
      if (!hex) continue;
      const canonical = hex.toUpperCase();
      if (!/^#[0-9A-F]{6}$/.test(canonical)) continue;
      if (seen.has(canonical)) continue;
      seen.add(canonical);
      result.push(canonical);
    }
    return result;
  }, [ownedPolishes]);

  const analysis = useMemo(() => analyzeCollectionGaps(ownedHexes), [ownedHexes]);
  const cellsByKey = useMemo(
    () => new Map(analysis.cells.map((cell) => [cellKey(cell), cell])),
    [analysis.cells],
  );

  const missingKeys = useMemo(
    () => new Set(analysis.missing.map((cell) => cellKey(cell))),
    [analysis.missing],
  );
  const thinKeys = useMemo(
    () => new Set(analysis.underrepresented.map((cell) => cellKey(cell))),
    [analysis.underrepresented],
  );

  const recommendedCells = useMemo(() => {
    const prioritized = [
      ...sortCellsByGridOrder(analysis.missing),
      ...analysis.underrepresented
        .filter((cell) => !missingKeys.has(cellKey(cell)))
        .sort((a, b) => a.count - b.count),
    ];
    return prioritized.slice(0, 6);
  }, [analysis.missing, analysis.underrepresented, missingKeys]);

  // URL selection when valid, else the first recommended cell (the previous default).
  const defaultCell = recommendedCells[0] ?? analysis.cells[0] ?? null;
  const selectedCellKey =
    urlCellKey && cellsByKey.has(urlCellKey) ? urlCellKey : defaultCell ? cellKey(defaultCell) : null;
  const setSelectedCellKey = useCallback(
    (key: string) => router.replace(gapsHref(key), { scroll: false }),
    [router]
  );
  const returnToHref = gapsHref(selectedCellKey);
  const selectedCell = selectedCellKey ? cellsByKey.get(selectedCellKey) ?? null : null;
  const selectedSeverity = selectedCell
    ? getSeverity(selectedCell, missingKeys, thinKeys)
    : null;
  const selectedSeverityMeta =
    selectedSeverity ? SEVERITY_META[selectedSeverity] : SEVERITY_META.healthy;
  const selectedCellBoundPolishes = useMemo(() => {
    if (!selectedCell) return [];
    return cellBoundPolishes.filter(
      (item) =>
        item.hueFamily === selectedCell.hueFamily &&
        item.lightnessBand === selectedCell.lightnessBand,
    );
  }, [selectedCell, cellBoundPolishes]);
  const selectedOwnedMatches = useMemo(
    () => selectedCellBoundPolishes.filter((item) => item.owned),
    [selectedCellBoundPolishes],
  );
  const selectedCatalogMatches = useMemo(
    () => selectedCellBoundPolishes.filter((item) => !item.owned),
    [selectedCellBoundPolishes],
  );

  if (loading) return <BrandSpinner label="Analyzing collection gaps…" />;

  if (error) {
    return <ErrorState message={error} onRetry={() => window.location.reload()} />;
  }

  if (ownedPolishes.length === 0) {
    return (
      <div className="space-y-2">
        <h1 className="heading-page">Collection Gap Map</h1>
        <EmptyState
          icon={LayoutGrid}
          title="Your gap map needs a collection"
          description="Once you own a few polishes, this map shows the colors you have plenty of and the ones you're missing."
          actionLabel="Search the catalog"
          actionHref={CATALOG_SEARCH_HREF}
          onAction={() => trackOnboardingStepClicked({ step: "search", surface: "gaps_empty", ownedCount: 0 })}
          className="min-h-[420px]"
        />
      </div>
    );
  }

  if (ownedHexes.length === 0) {
    return (
      <EmptyState
        title="No colors available yet"
        description="We need at least one polish with a detectable display color to build a gap map."
        actionLabel="Open Polishes"
        actionHref="/polishes"
        className="min-h-[420px]"
      />
    );
  }

  const facts = [
    { label: "Colors you own", value: ownedHexes.length },
    { label: SEVERITY_META.missing.label, value: analysis.missing.length },
    { label: SEVERITY_META.thin.label, value: analysis.underrepresented.length },
  ];

  return (
    <div className="space-y-6 sm:space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="heading-page">Collection Gap Map</h1>
          <p className="text-muted-foreground">Which colors you have plenty of, and which are missing.</p>
        </div>
        <Button asChild variant="outline">
          <Link href="/polishes/search">Open Color Search</Link>
        </Button>
      </div>

      <dl className="grid grid-cols-3 gap-x-6 border-y border-border py-4">
        {facts.map(({ label, value }) => (
          <div key={label} className="flex flex-col justify-between gap-1">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="text-2xl font-bold leading-none font-stretch-expanded">{value}</dd>
          </div>
        ))}
      </dl>

      <section aria-labelledby="gap-map" className="space-y-3">
        <h2 id="gap-map" className="heading-section">
          Your colors by hue and lightness
        </h2>
        <ul className="flex flex-wrap items-end gap-x-5 gap-y-2 text-sm text-muted-foreground">
          {(["missing", "thin", "healthy"] as const).map((severity) => (
            <li key={severity} className="flex items-end gap-2">
              <CellTip cell={{ hueFamily: "purples-violets", lightnessBand: "medium" }} severity={severity} />
              {SEVERITY_META[severity].label}
            </li>
          ))}
        </ul>
        <GapGrid
          cellsByKey={cellsByKey}
          missingKeys={missingKeys}
          thinKeys={thinKeys}
          selectedCellKey={selectedCellKey}
          onSelect={setSelectedCellKey}
        />
      </section>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
        {selectedCell && (
          <Card>
            <CardHeader>
              <CardTitle>{cellName(selectedCell)}</CardTitle>
              <CardDescription>
                {selectedSeverityMeta.label}. {selectedSeverityMeta.description}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-6 lg:grid-cols-2">
                <CellMatchesList
                  title="In your collection"
                  items={selectedOwnedMatches}
                  emptyLabel="None yet."
                  returnTo={returnToHref}
                />
                <CellMatchesList
                  title="You could add"
                  items={selectedCatalogMatches}
                  returnTo={returnToHref}
                  emptyLabel={
                    catalogLoading
                      ? "Loading the catalog…"
                      : catalogError
                        ? "The catalog could not be loaded."
                        : "Nothing more in the catalog."
                  }
                />
              </div>
              <Button asChild variant="outline">
                <Link href={getGapSearchHref(selectedCell)}>Search this color</Link>
              </Button>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>What to add next</CardTitle>
            <CardDescription>The emptiest colors first.</CardDescription>
          </CardHeader>
          <CardContent>
            {recommendedCells.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing is missing or thin right now.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {recommendedCells.map((cell) => (
                  <Button
                    key={cellKey(cell)}
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setSelectedCellKey(cellKey(cell))}
                  >
                    {cellName(cell)}
                    <span className="font-normal text-muted-foreground">{cell.count}</span>
                  </Button>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
