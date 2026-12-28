"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  gapCellKey,
  gapCellToSeedHex,
  isEstimatedDisplayHex,
  parseGapCellKey,
  resolveDisplayHex,
  type GapCellSupply,
  type HueFamily,
  type Polish,
} from "swatchwatch-shared";
import { ArrowRight, ArrowUp, LayoutGrid } from "lucide-react";
import { toast } from "sonner";
import { AddGuardDialog } from "@/components/add-guard-dialog";
import { BrandSpinner } from "@/components/brand-spinner";
import { CollectionQuickActions, type QuickActionSource } from "@/components/collection-quick-actions";
import { ColorDot } from "@/components/color-dot";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAddGuard } from "@/hooks/use-add-guard";
import { shadeGuardKey, type AddGuardIntent } from "@/lib/add-guard";
import { PRIMARY_ADD_POLISH_OPTION } from "@/lib/add-polish-options";
import { showAddedToast } from "@/lib/added-toast";
import { getGapSquares, getPolishDupes, listAllPolishes, listPolishes } from "@/lib/api";
import { bringIntoView } from "@/lib/bring-into-view";
import {
  collectionActionRequest,
  optimisticPolish,
  statusChangeEvent,
  type CollectionAction,
} from "@/lib/collection-actions";
import { DEFAULT_RETURN_TO } from "@/lib/detail-href";
import { readDeviceAccount } from "@/lib/device-account";
import { changedElsewhereMessage, changeFreshPolish, offWishlistMessage, PolishChangedError } from "@/lib/fresh-row";
import { readNotForMe, writeNotForMe } from "@/lib/gap-families";
import { isOwnedPolish } from "@/lib/inventory-status";
import { trackOnboardingStepClicked } from "@/lib/metrics-events";
import { isApiUnreachable, loadErrorMessage } from "@/lib/offline";
import { CATALOG_SEARCH_HREF, GETTING_STARTED_STEPS } from "@/lib/onboarding";
import { onPolishChanged } from "@/lib/polish-changes";
import { safeLocalStorage } from "@/lib/sticky-hints-store";
import { trackEvent } from "@/lib/telemetry";
import { LIST_ROWS, NotForMeList, OwnedList, PolishRow, SquareGrid, SquareLegend, SuggestionList } from "./gaps-components";
import {
  buildGapMap,
  gapSearchHref,
  gapsHref,
  parseGapCellParam,
  polishCount,
  SQUARE_STATE_META,
  squareLabel,
  squareName,
  squaresToFill,
} from "./gaps-utils";

const IMPORT_HREF = GETTING_STARTED_STEPS.find((step) => step.id === "import")?.href ?? "/polishes/import";

/** What the catalog has on one square: the closest few to its color, and how many there are. */
interface Matches {
  key: string;
  rows: Polish[];
  total: number;
}

/**
 * The Gap Map: which colors of the collection are missing, thin or covered, and what would fill
 * them. Loads the user's own polishes and one small table of catalog counts; the catalog itself
 * stays on the server, which answers one square at a time, closest color first. The selected
 * square lives in the URL (`?cell=`, #348), so browser back from another page restores it.
 */
export default function PolishCollectionGapsPage() {
  return (
    <Suspense fallback={<BrandSpinner label="Loading your collection…" />}>
      <GapMapPage />
    </Suspense>
  );
}

function GapMapPage() {
  const [polishes, setPolishes] = useState<Polish[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** Polishes changed from a toast: the collection may still be loading then, and arrive as it was before. */
  const changedRef = useRef(new Map<string, Polish>());
  useEffect(
    () =>
      onPolishChanged((changed) => {
        changedRef.current.set(changed.id, changed);
        setPolishes((prev) => prev && withChanged(prev, changed));
      }),
    []
  );

  useEffect(() => {
    let cancelled = false;
    // Color polishes only: toppers and coats have no color of their own (#349).
    listAllPolishes({ availability: "owned", categories: ["color"], sortBy: "createdAt", sortOrder: "desc" })
      .then((rows) => {
        if (!cancelled) setPolishes([...changedRef.current.values()].reduce(withChanged, rows));
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(loadErrorMessage(err, "Your collection didn’t load. Try again in a moment."));
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (polishes && polishes.length > 0) return <GapMapView polishes={polishes} setPolishes={setPolishes} />;

  return (
    <div className="space-y-2">
      <h1 className="heading-page">Gap Map</h1>
      {polishes ? (
        <EmptyState
          icon={LayoutGrid}
          title="Your gap map needs a few polishes"
          description="Once you own some, this map shows the colors you have plenty of and the ones you’re missing."
          actionLabel={PRIMARY_ADD_POLISH_OPTION.title}
          actionHref={PRIMARY_ADD_POLISH_OPTION.href}
          onAction={() => trackOnboardingStepClicked({ step: "scan", surface: "gaps_empty", ownedCount: 0 })}
          secondaryAction={[
            {
              label: "Import a spreadsheet",
              href: IMPORT_HREF,
              onClick: () => trackOnboardingStepClicked({ step: "import", surface: "gaps_empty", ownedCount: 0 }),
            },
            {
              label: "Search the catalog",
              href: CATALOG_SEARCH_HREF,
              onClick: () => trackOnboardingStepClicked({ step: "search", surface: "gaps_empty", ownedCount: 0 }),
            },
          ]}
          className="min-h-[420px]"
        />
      ) : error ? (
        <ErrorState
          title="Couldn’t load your collection"
          message={error}
          onRetry={() => {
            setError(null);
            setAttempt((n) => n + 1);
          }}
        />
      ) : (
        <BrandSpinner label="Loading your collection…" />
      )}
    </div>
  );
}

/** The owned polishes after one was changed: in, out, or as it is now. */
function withChanged(owned: Polish[], changed: Polish): Polish[] {
  const others = owned.filter((polish) => polish.id !== changed.id);
  const isColor = (changed.productCategory ?? "color") === "color";
  return isOwnedPolish(changed) && isColor ? [changed, ...others] : others;
}

function GapMapView({
  polishes,
  setPolishes,
}: {
  polishes: Polish[];
  setPolishes: React.Dispatch<React.SetStateAction<Polish[] | null>>;
}) {
  const selectedKey = parseGapCellParam(useSearchParams().get("cell"));
  const map = useMemo(() => buildGapMap(polishes), [polishes]);
  const mapRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const detailHeadingRef = useRef<HTMLHeadingElement>(null);
  const suggestionsRef = useRef<HTMLDivElement>(null);
  const ownedIdsRef = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    ownedIdsRef.current = new Set(polishes.map((polish) => polish.id));
  }, [polishes]);
  const selectedKeyRef = useRef(selectedKey);
  useEffect(() => {
    selectedKeyRef.current = selectedKey;
  }, [selectedKey]);

  // Opened with a square in the address (Back, a link, a reload): its details are what the user came
  // for, and on a phone they are below the map (#1016).
  useEffect(() => {
    if (selectedKeyRef.current) bringIntoView(detailRef.current);
  }, []);

  // How much the catalog has per square, for "What to add next".
  const [supply, setSupply] = useState<Record<string, GapCellSupply> | null>(null);
  const [supplyFailed, setSupplyFailed] = useState(false);
  const [supplyAttempt, setSupplyAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    getGapSquares({ signal: controller.signal })
      .then((response) => setSupply(response.squares))
      .catch(() => {
        if (!controller.signal.aborted) setSupplyFailed(true);
      });
    return () => controller.abort();
  }, [supplyAttempt]);

  // The catalog's closest colors on the selected square. Rows of another square are never shown:
  // they are kept with the key they were asked for.
  const [matches, setMatches] = useState<Matches | null>(null);
  const [matchesAttempt, setMatchesAttempt] = useState(0);
  // The last request that was answered or failed; any other one is still on its way.
  const matchesRequest = `${selectedKey}#${matchesAttempt}`;
  const [settled, setSettled] = useState<{ request: string; failed: boolean } | null>(null);
  useEffect(() => {
    if (!selectedKey) return;
    const cell = parseGapCellKey(selectedKey);
    if (!cell) return;
    const controller = new AbortController();
    listPolishes(
      {
        gap: selectedKey,
        nearHex: [gapCellToSeedHex(cell.hueFamily, cell.lightnessBand)],
        availability: "not-owned",
        categories: ["color"],
        pageSize: LIST_ROWS,
      },
      { signal: controller.signal }
    )
      .then((response) => {
        // An add that was saved while this was on its way is on the map already.
        const rows = response.polishes.filter((row) => !ownedIdsRef.current.has(row.id));
        setMatches({ key: selectedKey, rows, total: response.total - (response.polishes.length - rows.length) });
        setSettled({ request: matchesRequest, failed: false });
      })
      .catch(() => {
        if (!controller.signal.aborted) setSettled({ request: matchesRequest, failed: true });
      });
    return () => controller.abort();
  }, [selectedKey, matchesRequest]);

  const shown = matches && matches.key === selectedKey ? matches : null;
  // Nothing to list yet, or every row listed was added ("Show more"): say how the request is doing.
  const needsRows = !shown || (shown.rows.length === 0 && shown.total > 0);
  const matchesLoading = needsRows && settled?.request !== matchesRequest;
  const matchesFailed = needsRows && !matchesLoading && settled?.failed === true;

  const select = useCallback((key: string) => {
    // Not `router.replace`: that fetches the page's data again before the square shows as chosen.
    // Next keeps `useSearchParams` and Back in step with the History API. Only the query is
    // written: the static export needs the path's trailing slash for a reload.
    window.history.replaceState(null, "", `?${new URLSearchParams({ cell: key }).toString()}`);
    // On a phone the details are below the map: a tap has to show what it did.
    bringIntoView(detailRef.current);
  }, []);

  // Add guard (#266), as everywhere a polish is added: owned near-dupes are shown first.
  const { guardAdd, active: activeGuard, choose: chooseGuard, isChecking } = useAddGuard();
  const [saving, setSaving] = useState<ReadonlySet<string>>(() => new Set());

  /** Put a listed row where it now belongs: on the map when owned, else back in the list. */
  const applyRow = useCallback(
    (row: Polish) => {
      if (!isOwnedPolish(row)) {
        setMatches((prev) => prev && { ...prev, rows: prev.rows.map((p) => (p.id === row.id ? row : p)) });
        return;
      }
      setPolishes((prev) => [row, ...(prev ?? []).filter((p) => p.id !== row.id)]);
      const key = buildGapMap([row]).placed[0]?.squareKey;
      // Another square may have been chosen, and loaded, while this was being saved.
      setMatches((prev) =>
        prev && prev.key === key && prev.rows.some((p) => p.id === row.id)
          ? { ...prev, rows: prev.rows.filter((p) => p.id !== row.id), total: Math.max(0, prev.total - 1) }
          : prev
      );
      // Asked for again, not counted here: an answer on its way may or may not have this add in it.
      setSupplyAttempt((n) => n + 1);
      // The row and its buttons are gone from the list, and the focus with them.
      if (selectedKeyRef.current === key) detailHeadingRef.current?.focus({ preventScroll: true });
    },
    [setPolishes]
  );

  // Undo of an add, also one made on an earlier visit: the page above takes it off the map, and the
  // list and the counts are asked for as they now are.
  useEffect(
    () =>
      onPolishChanged((row) => {
        if (isOwnedPolish(row)) return;
        setMatchesAttempt((n) => n + 1);
        setSupplyAttempt((n) => n + 1);
      }),
    []
  );

  const saveAction = useCallback(
    async (polish: Polish, action: CollectionAction, source: QuickActionSource) => {
      if (!collectionActionRequest(polish, action)) return;
      const label = `${polish.brand} ${polish.name}`;
      setSaving((prev) => new Set(prev).add(polish.id));
      try {
        const expected = optimisticPolish(polish, action);
        // What Undo puts back: the polish as it was just before the write, not as this row showed it.
        let before = polish;
        const written = await changeFreshPolish(polish, (now) => {
          before = now;
          return collectionActionRequest(now, action);
        });
        const saved = { ...polish, ...written };
        applyRow(saved);
        if (action.kind === "set-tried") {
          trackEvent("collection.tried_changed", { tried: action.date !== null, via: source });
          toast.success(action.date !== null ? "Marked as tried" : "Marked as untried", { description: label });
          return;
        }
        if (action.kind === "remove-from-wishlist") {
          // Asked, and kept on the wishlist.
          if (saved.status === "wishlist") return;
          trackEvent("collection.status_changed", statusChangeEvent(polish.status, saved.status ?? null, source));
          const { title, description } = offWishlistMessage(saved) ?? { title: "Removed from wishlist", description: label };
          toast.success(title, { description });
          return;
        }
        trackEvent("collection.status_changed", statusChangeEvent(polish.status, expected.status ?? null, source));
        if (saved.status === "owned") showAddedToast(before, saved);
        else if (saved.status === "wishlist") toast.success("Added to wishlist", { description: `${label} is on your wishlist.` });
      } catch (err: unknown) {
        if (err instanceof PolishChangedError) {
          applyRow({ ...polish, ...err.current });
          const { title, description } = changedElsewhereMessage(err.current);
          toast(title, { description });
          return;
        }
        toast.error(`${label} wasn’t changed`, {
          description: isApiUnreachable(err) ? loadErrorMessage(err, "") : "Try again in a moment.",
        });
      } finally {
        setSaving((prev) => {
          const next = new Set(prev);
          next.delete(polish.id);
          return next;
        });
      }
    },
    [applyRow]
  );

  const handleAction = useCallback(
    (polish: Polish, action: CollectionAction, source: QuickActionSource) => {
      const intent: AddGuardIntent | null =
        action.kind !== "set-status"
          ? null
          : action.status === "owned"
            ? "own"
            : action.status === "wishlist"
              ? "wishlist"
              : null;
      if (!intent) {
        void saveAction(polish, action, source);
        return;
      }
      void guardAdd({
        guardKey: shadeGuardKey(polish.id),
        shadeLabel: `${polish.brand} ${polish.name}`,
        status: polish.status,
        intent,
        surface: "gap-map",
        loadDupes: () => getPolishDupes(polish.id),
        proceed: (finalIntent) =>
          saveAction(polish, finalIntent === "wishlist" ? { kind: "set-status", status: "wishlist" } : action, source),
      });
    },
    [guardAdd, saveAction]
  );

  const counts = useMemo(() => {
    const states = [...map.states.values()];
    return { none: states.filter((s) => s === "none").length, few: states.filter((s) => s === "few").length };
  }, [map]);
  const estimatedCount = map.placed.filter((item) => item.estimated).length;
  const [notForMe, setNotForMe] = useState(() => {
    const storage = safeLocalStorage();
    return readNotForMe(storage, readDeviceAccount(storage));
  });
  const changeNotForMe = (families: HueFamily[]) => {
    const storage = safeLocalStorage();
    writeNotForMe(storage, readDeviceAccount(storage), families);
    setNotForMe(families);
    // The button that was used is gone, and the focus with it.
    suggestionsRef.current?.focus({ preventScroll: true });
  };
  const toFill = useMemo(() => (supply ? squaresToFill(map, supply, notForMe) : null), [map, supply, notForMe]);

  const selectedCell = map.analysis.cells.find((cell) => gapCellKey(cell) === selectedKey) ?? null;
  const selectedState = (selectedKey && map.states.get(selectedKey)) || "none";
  const ownedHere = map.placed.filter((item) => item.squareKey === selectedKey);
  const returnTo = gapsHref(selectedKey);

  if (map.placed.length === 0) {
    return (
      <div className="space-y-2">
        <h1 className="heading-page">Gap Map</h1>
        <EmptyState
          icon={LayoutGrid}
          title="Your polishes have no color yet"
          description="The map places each polish by its color, and none of yours has one. Scan a bottle, or open a polish to give it a color."
          actionLabel={PRIMARY_ADD_POLISH_OPTION.title}
          actionHref={PRIMARY_ADD_POLISH_OPTION.href}
          secondaryAction={{ label: "Open my polishes", href: DEFAULT_RETURN_TO }}
          className="min-h-[420px]"
        />
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      <div>
        <h1 className="heading-page">Gap Map</h1>
        <p className="text-muted-foreground">The colors you own, the ones you’re missing, and what would fill them.</p>
      </div>

      <dl className="grid grid-cols-3 gap-2 sm:gap-3">
        <Tile label="On the map" value={map.placed.length} hint="Polishes you own, by color" />
        <Tile label="Colors with none" value={counts.none} hint={`Of ${map.analysis.cells.length} squares`} />
        <Tile label="With just a few" value={counts.few} hint="Room for more" />
      </dl>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:items-start">
        <Card ref={mapRef} className="gap-4 py-4 sm:py-6">
          <CardHeader className="px-3 sm:px-6">
            <CardTitle>Your colors</CardTitle>
            <CardDescription>
              Each number is how many polishes you own in that color. Choose a square to see them and what you could add.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 px-3 sm:px-6">
            <SquareGrid map={map} selectedKey={selectedKey} onSelect={select} />
            <SquareLegend />
            {(estimatedCount > 0 || map.withoutColor > 0) && (
              <div className="space-y-1 text-xs text-muted-foreground">
                {estimatedCount > 0 && (
                  <p>
                    {polishCount(estimatedCount)} placed by an estimated color, a guess from the name, until there is a
                    measured one.
                  </p>
                )}
                {map.withoutColor > 0 && (
                  <p>
                    {polishCount(map.withoutColor)} without a color {map.withoutColor === 1 ? "is" : "are"} not on the map.
                  </p>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card
          ref={detailRef}
          className="gap-4 py-4 sm:py-6 xl:sticky xl:top-6 xl:col-start-2 xl:row-span-2 xl:row-start-1"
        >
          {selectedCell ? (
            <>
              <CardHeader className="px-3 sm:px-6">
                <h2
                  ref={detailHeadingRef}
                  tabIndex={-1}
                  className="heading-card flex items-center gap-3 outline-none"
                >
                  <ColorDot
                    hex={gapCellToSeedHex(selectedCell.hueFamily, selectedCell.lightnessBand)}
                    size="lg"
                    className="shrink-0"
                  />
                  {squareName(selectedCell)}
                </h2>
                <CardDescription>
                  {selectedState === "none"
                    ? SQUARE_STATE_META.none.description
                    : `You own ${polishCount(ownedHere.length)}. ${SQUARE_STATE_META[selectedState].description}`}
                </CardDescription>
                <p role="status" className="sr-only">
                  {squareLabel(selectedCell, selectedState)}.{" "}
                  {shown ? `${polishCount(shown.total)} in the catalog to add.` : ""}
                </p>
              </CardHeader>
              <CardContent className="space-y-6 px-3 sm:px-6">
                {ownedHere.length > 0 && (
                  <section aria-labelledby="gap-owned" className="@container space-y-1">
                    <h3 id="gap-owned" className="text-sm font-semibold">
                      In your collection ({ownedHere.length})
                    </h3>
                    <OwnedList key={selectedKey}>
                      {ownedHere.map((item) => (
                        <PolishRow key={item.polish.id} {...item} returnTo={returnTo} />
                      ))}
                    </OwnedList>
                  </section>
                )}

                <section aria-labelledby="gap-add" aria-busy={matchesLoading} className="@container space-y-1">
                  <h3 id="gap-add" className="text-sm font-semibold">
                    You could add{shown ? ` (${shown.total.toLocaleString("en-US")})` : ""}
                  </h3>
                  {matchesFailed ? (
                    <InlineError
                      message="The catalog didn’t answer."
                      onRetry={() => setMatchesAttempt((n) => n + 1)}
                    />
                  ) : matchesLoading || !shown ? (
                    <p className="py-3 text-sm text-muted-foreground">Finding the closest colors…</p>
                  ) : shown.total === 0 ? (
                    <p className="py-1 text-sm text-muted-foreground">
                      {ownedHere.length > 0
                        ? "You own everything the catalog has in this color."
                        : "Nothing in the catalog has this color, so there is nothing to miss."}
                    </p>
                  ) : shown.rows.length === 0 ? (
                    // The ones listed were all added.
                    <Button type="button" size="sm" variant="outline" onClick={() => setMatchesAttempt((n) => n + 1)}>
                      Show more
                    </Button>
                  ) : (
                    <ul className="divide-y divide-border/70">
                      {shown.rows.map((polish) => (
                        <PolishRow
                          key={polish.id}
                          polish={polish}
                          hex={resolveDisplayHex(polish)}
                          estimated={isEstimatedDisplayHex(polish)}
                          returnTo={returnTo}
                          actions={
                            <CollectionQuickActions
                              polish={polish}
                              pending={saving.has(polish.id) || isChecking(shadeGuardKey(polish.id))}
                              onAction={(action, source) => handleAction(polish, action, source)}
                              onQuantityChange={() => {}}
                            />
                          }
                        />
                      ))}
                    </ul>
                  )}
                </section>

                <div className="flex flex-wrap gap-2">
                  <Button asChild variant="outline">
                    <Link href={gapSearchHref(selectedCell)}>
                      See all in Color Search
                      <ArrowRight aria-hidden="true" />
                    </Link>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="xl:hidden"
                    onClick={() => mapRef.current?.scrollIntoView({ block: "start" })}
                  >
                    <ArrowUp aria-hidden="true" />
                    Back to the map
                  </Button>
                </div>
              </CardContent>
            </>
          ) : (
            <CardHeader className="px-3 sm:px-6">
              <CardTitle>No color chosen</CardTitle>
              <CardDescription>
                Choose a square on the map, or a suggestion, to see your polishes in that color and the closest ones you
                could add.
              </CardDescription>
            </CardHeader>
          )}
        </Card>

        <Card className="gap-4 py-4 sm:py-6">
          <CardHeader className="px-3 sm:px-6">
            <CardTitle>What to add next</CardTitle>
            <CardDescription>The biggest gaps in your collection that the catalog can fill.</CardDescription>
          </CardHeader>
          <CardContent
            ref={suggestionsRef}
            tabIndex={-1}
            role="group"
            aria-label="What to add next"
            className="space-y-3 px-3 outline-none sm:px-6"
          >
            {supply && toFill ? (
              toFill.length > 0 ? (
                <SuggestionList
                  cells={toFill}
                  map={map}
                  supply={supply}
                  onSelect={select}
                  onNotForMe={(family) => changeNotForMe([...notForMe, family])}
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  {notForMe.length > 0
                    ? "Nothing else to suggest right now."
                    : counts.none + counts.few === 0
                      ? "Every color is well covered."
                      : "No big gaps right now. Where you have few or none, the catalog has little to offer too."}
                </p>
              )
            ) : supplyFailed ? (
              <InlineError
                message="Suggestions didn’t load."
                onRetry={() => {
                  setSupplyFailed(false);
                  setSupplyAttempt((n) => n + 1);
                }}
              />
            ) : (
              <p className="text-sm text-muted-foreground">Checking the catalog…</p>
            )}
            <NotForMeList
              families={notForMe}
              onSuggestAgain={(family) => changeNotForMe(notForMe.filter((other) => other !== family))}
            />
          </CardContent>
        </Card>
      </div>

      <AddGuardDialog guard={activeGuard} onChoice={chooseGuard} returnTo={returnTo} />
    </div>
  );
}

function Tile({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <div className="flex flex-col rounded-xl border border-border/70 bg-card p-3 shadow-sm sm:p-4">
      <dt className="text-xs text-muted-foreground sm:text-sm">{label}</dt>
      <dd className="mt-auto pt-1">
        <span className="text-2xl font-bold tabular-nums">{value.toLocaleString("en-US")}</span>
        <span className="hidden text-xs text-muted-foreground sm:block">{hint}</span>
      </dd>
    </div>
  );
}

function InlineError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 py-1 text-sm">
      <p>{message}</p>
      <Button type="button" size="sm" variant="outline" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
