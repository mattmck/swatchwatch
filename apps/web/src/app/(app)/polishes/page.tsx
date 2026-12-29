"use client";

import { Suspense, useState, useEffect, useMemo, useCallback, useLayoutEffect, useRef, type MouseEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { Polish, PolishStatus, PolishUpdateRequest } from "swatchwatch-shared";
import {
  NO_PLACE,
  STORAGE_ASSIGN_MAX,
  addToSelection,
  canHavePlace,
  emptySelection,
  isSelected,
  isSelectionFull,
  isUntriedInventory,
  moreElsewhereText,
  pageSelectionState,
  PILE_DESTASH_NOTE,
  pileProblem,
  placedElsewhere,
  polishCount,
  resolveDisplayHex,
  selectAllOffer,
  selectOnly,
  selectedAllText,
  shownCollection,
  togglePageSelected,
  toggleSelected,
  wholeListOverflow,
  wholeListOverflowOffer,
} from "swatchwatch-shared";
import { ApiError, getPolishDupes, listPolishIds, listPolishes, recalcPolishHex } from "@/lib/api";
import { type Undertone } from "@/lib/color-utils";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ArrowDown, ArrowUp, ArrowUpDown, ListChecks, Loader2, Search, SlidersHorizontal, Sparkles } from "lucide-react";
import { ColorDot } from "@/components/color-dot";
import { NoColorNote } from "@/components/no-color-note";
import { ThermalMark } from "@/components/thermal-mark";
import { PolishSwatch } from "@/components/polish-tip";
import { LogManiButton } from "@/components/log-mani-button";
import { PlaceFilter, placeFilterName } from "@/components/storage/place-filter";
import { PlacePickerDialog } from "@/components/storage/place-picker-dialog";
import { PlaceTag } from "@/components/storage/place-tag";
import { SelectBox, SelectionBar } from "@/components/storage/selection-bar";
import { useListSelection } from "@/hooks/use-list-selection";
import { useStoragePlaces } from "@/hooks/use-storage-places";
import { moveShades, storagePlaces } from "@/lib/storage-places";
import { onPlacesChanged } from "@/lib/storage-places-store";
import { useUserFeatures, useUserFeaturesState } from "@/lib/use-user-features";
import { WishlistShare } from "@/components/wishlist-share";
import { WishlistValue } from "@/components/wishlist-value";
import { CollectionQuickActions, type QuickActionSource } from "@/components/collection-quick-actions";
import { StatusChip, UntriedBadge } from "@/components/status-chip";
import { StatusMenu, StatusPresets } from "@/components/status-filter";
import { PolishesPageActions } from "@/components/polishes-page-actions";
import { isArchivingChange, isOwnedPolish, quantityChangeUpdate } from "@/lib/inventory-status";
import { showArchivedToast } from "@/components/archived-toast";
import { showStatusToast } from "@/components/status-toast";
import {
  applyInventoryPatch,
  applyOptimistic,
  collectionActionRequest,
  commitOptimistic,
  optimisticPolish,
  rollbackOptimistic,
  statusChangeEvent,
  type CollectionAction,
} from "@/lib/collection-actions";
import { changeFreshPolish, notWrittenMessage, PolishChangedError } from "@/lib/fresh-row";
import { notifyPolishChanged, onPolishChanged } from "@/lib/polish-changes";
import { askBeforeRemoval } from "@/lib/removal-question";
import {
  buildPolishesListQueryString,
  canFilterByPlace,
  chosenPreset,
  clampPageAfterLoad,
  countActiveFilters,
  hasActiveFilters,
  canHoldOwned,
  listsSelectableOnly,
  normalizeStatuses,
  parsePolishesListState,
  pickListOf,
  statusPresetFor,
  toApiFilters,
  type PolishesListState,
  type SortDirection,
  type SortKey,
  type StatusPreset,
} from "@/lib/polish-list-url";
import { backSteps } from "@/lib/back-step";
import { selectionListKey } from "@/lib/list-selections";
import { looksFromPileHref } from "@/lib/looks-url";
import { trackEvent } from "@/lib/telemetry";
import { currentCacheContext, ownedListCacheQuery, readOwnedList, writeOwnedList } from "@/lib/api-cache";
import { claimOfflineShown, isApiUnreachable, loadErrorMessage, savedCopyAgeBucket, unreachableMessage } from "@/lib/offline";
import { trackCollectionOfflineShown } from "@/lib/metrics-events";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useOnlineRetry } from "@/hooks/use-online-retry";
import { SavedCopyBanner } from "@/components/saved-copy-banner";
import { DUPE_GRADE_META, dupeHintLabel, dupeHintTitle, dupeHref } from "@/lib/dupes";
import { useDupeHints } from "@/hooks/use-dupe-hints";
import { useAddGuard } from "@/hooks/use-add-guard";
import { AddGuardDialog } from "@/components/add-guard-dialog";
import { shadeGuardKey, wishlistInsteadUpdate, type AddGuardIntent } from "@/lib/add-guard";
import { Pagination } from "@/components/pagination";
import { BrandSpinner } from "@/components/brand-spinner";
import { ErrorState } from "@/components/error-state";
import { PolishesEmptyState } from "@/components/polishes-empty-state";
import { emptyStateOffersImport, polishesEmptyStateKind, shouldFocusSearch } from "@/lib/onboarding";
import { buildFinishOptions, knownFinishNames } from "@/lib/finish-options";
import { FinishBadges } from "@/components/finish-badges";
import { BuyFromBrandLink } from "@/components/buy-from-brand-link";
import { ColorFamilyChips } from "@/components/color-family-chips";
import { ProductCategoryChips, ProductCategoryPill, showsTopperSwatch } from "@/components/product-category";
import { MarkAccessoryButton } from "@/components/admin-catalog-panel";
import { parseProductCategoryParam } from "@/lib/product-category-filter";
import { parseColorFamilyParam, serializeColorFamilies } from "@/lib/color-family-filter";
import { SwatchThumbnail } from "@/components/swatch-thumbnail";
import { runRecalcHexFlow } from "@/lib/recalc-hex-flow";
import { useAuth, useDevAuth, useUnconfiguredAuth } from "@/hooks/use-auth";
import { useReferenceData } from "@/hooks/use-reference-data";
import { buildMsalConfig } from "@/lib/msal-config";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { detailHref } from "@/lib/detail-href";
import { focusNext } from "@/lib/focus-next";

const LIST_TITLES: Record<StatusPreset, string> = {
  all: "All Polishes",
  collection: "My Collection",
  wishlist: "Wishlist",
  custom: "Polishes",
};
/** Idle time after the last keystroke before the search box triggers a fetch. */
const SEARCH_DEBOUNCE_MS = 350;
/** Sort choices for the mobile card list (the table's column headers are not shown there). */
const MOBILE_SORT_OPTIONS: ReadonlyArray<{ key: SortKey; label: string }> = [
  { key: "brand", label: "Brand" },
  { key: "name", label: "Name" },
  { key: "status", label: "Status" },
  { key: "finish", label: "Finish" },
  { key: "collection", label: "Collection" },
];
const IS_DEV_BYPASS = process.env.NEXT_PUBLIC_AUTH_DEV_BYPASS === "true";
const HAS_B2C_CONFIG = buildMsalConfig() !== null;

/** The PUT response carries no `buyUrl` or brand price (#267), so keep the ones already on the row. */
function keepBuyUrl(updated: Polish, previous: Polish): Polish {
  return updated.buyUrl === undefined && previous.buyUrl !== undefined
    ? {
        ...updated,
        buyUrl: previous.buyUrl,
        buyPrice: previous.buyPrice,
        buyCurrency: previous.buyCurrency,
        buyPriceSeenAt: previous.buyPriceSeenAt,
      }
    : updated;
}

export default function PolishesPage() {
  return (
    <Suspense fallback={<PolishesPageFallback />}>
      <PolishesPageInner />
    </Suspense>
  );
}

function PolishesPageInner() {
  if (IS_DEV_BYPASS) {
    return <DevPolishesPage />;
  }

  if (!HAS_B2C_CONFIG) {
    return <UnconfiguredPolishesPage />;
  }

  return <B2CPolishesPage />;
}

function PolishesPageFallback() {
  return (
    <div className="flex min-h-[420px] items-center justify-center">
      <BrandSpinner />
    </div>
  );
}

function DevPolishesPage() {
  const { isAdmin } = useDevAuth();
  return <PolishesPageContentBoundary isAdmin={isAdmin} />;
}

function B2CPolishesPage() {
  const { isAdmin } = useAuth();
  return <PolishesPageContentBoundary isAdmin={isAdmin} />;
}

function UnconfiguredPolishesPage() {
  const { isAdmin } = useUnconfiguredAuth();
  return <PolishesPageContentBoundary isAdmin={isAdmin} />;
}

function PolishesPageContentBoundary({ isAdmin }: { isAdmin: boolean }) {
  return (
    <Suspense fallback={<BrandSpinner label="Loading polishes…" />}>
      <PolishesPageContent isAdmin={isAdmin} />
    </Suspense>
  );
}

function PolishesPageContent({ isAdmin }: { isAdmin: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchParamsString = searchParams.toString();
  const skipNextPageResetRef = useRef(false);
  // The address this page wrote last: its echo is not a navigation. And the address the write effect
  // saw last, so it knows when a change came from outside.
  const lastWrittenQueryRef = useRef<string | null>(null);
  const seenQueryRef = useRef(searchParamsString);
  const [polishes, setPolishes] = useState<Polish[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Offline: when the API is unreachable and a saved copy of this view exists, `savedAt` is when
  // that copy was loaded. It is shown read-only under a banner (writes and export are disabled).
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const offline = savedAt !== null;
  // The saved first page is on screen while the request runs: quantity/status writes would send
  // values from the copy, so they wait for fresh data.
  const [showingWarmCopy, setShowingWarmCopy] = useState(false);
  const { tick: retryTick, retry: retryNow } = useOnlineRetry();
  const hasLoadedRef = useRef(false);
  // Bumped to read the page again after polishes left the list (#927).
  const [refreshTick, setRefreshTick] = useState(0);
  const pendingWritesRef = useRef(0);
  const refreshDueRef = useRef(false);
  const placesDueRef = useRef(false);
  const { finishTypes } = useReferenceData();
  const features = useUserFeatures();
  const finishOptions = useMemo(() => buildFinishOptions(finishTypes), [finishTypes]);
  const knownFinishes = useMemo(() => knownFinishNames(finishTypes), [finishTypes]);

  // Filters (URL state: see lib/polish-list-url.ts; legacy scope/availability links are mapped
  // to `status` once and the canonical URL is written back).
  const [initialState] = useState(() => parsePolishesListState(searchParams));
  // `?focus=search` (getting-started checklist, empty states) opens with the search box focused.
  const [focusSearchOnLoad] = useState(() => shouldFocusSearch(searchParams));
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState(initialState.search);
  const [statuses, setStatuses] = useState<PolishStatus[]>(initialState.statuses);
  const [untried, setUntried] = useState(initialState.untried);
  const [toneFilter, setToneFilter] = useState<Undertone | "all">(initialState.toneFilter);
  const [finishFilter, setFinishFilter] = useState<string>(initialState.finishFilter);
  // Canonical comma-separated color families (`red,pink`, #103); "" = no family filter.
  const [familyFilter, setFamilyFilter] = useState<string>(initialState.familyFilter);
  const selectedFamilies = useMemo(() => parseColorFamilyParam(familyFilter), [familyFilter]);
  // Canonical comma-separated product categories (`color,topper`, #349); "" = every category.
  const [categoryFilter, setCategoryFilter] = useState<string>(initialState.categoryFilter);
  const selectedCategories = useMemo(() => parseProductCategoryParam(categoryFilter), [categoryFilter]);
  // Where it lives (#1117). A link's place is kept until it is known whether the feature is on.
  const [placeFilter, setPlaceFilter] = useState(initialState.placeFilter);
  const { known: featuresKnown } = useUserFeaturesState();
  const places = useStoragePlaces();
  // Deleted, or never the user's: the page says so (#1134). Without the filter it would show everything instead. Not from
  // places that could not be read again: this one may be new.
  const placeGone =
    placeFilter !== "" && places.places !== null && !places.loading && !places.failed && placeFilterName(placeFilter, places.places) === null;
  if (placeFilter && ((featuresKnown && !features.storagePlaces) || !canFilterByPlace({ statuses }))) {
    setPlaceFilter("");
  }
  const [sortKey, setSortKey] = useState<SortKey>(initialState.sortKey);
  const [sortDirection, setSortDirection] = useState<SortDirection>(initialState.sortDirection);
  const statusesKey = statuses.join(",");

  // Pagination
  const [page, setPage] = useState(initialState.page);
  const [pageSize, setPageSize] = useState(initialState.pageSize);
  const [recalcPendingById, setRecalcPendingById] = useState<
    Record<string, boolean>
  >({});
  // Rows with a status/tried request in flight (their quick actions are disabled meanwhile).
  const [actionPendingById, setActionPendingById] = useState<Record<string, boolean>>({});
  const [debouncedSearch, setDebouncedSearch] = useState(initialState.search);

  // Keep local state in sync with browser URL changes (back/forward, the Polishes link).
  useEffect(() => {
    if (searchParamsString === lastWrittenQueryRef.current) return;
    lastWrittenQueryRef.current = null;
    const next = parsePolishesListState(new URLSearchParams(searchParamsString));

    // The URL only ever carries the debounced search, so compare against that: comparing the
    // live input would revert characters typed between the debounce firing and the URL echo.
    const searchChangedFromUrl = debouncedSearch !== next.search;
    const statusesChangedFromUrl = statusesKey !== next.statuses.join(",");
    const filtersChangedFromUrl =
      statusesChangedFromUrl ||
      untried !== next.untried ||
      toneFilter !== next.toneFilter ||
      finishFilter !== next.finishFilter ||
      familyFilter !== next.familyFilter ||
      categoryFilter !== next.categoryFilter ||
      placeFilter !== next.placeFilter ||
      sortKey !== next.sortKey ||
      sortDirection !== next.sortDirection;
    const paginationChangedFromUrl = page !== next.page || pageSize !== next.pageSize;

    if (!filtersChangedFromUrl && !paginationChangedFromUrl && !searchChangedFromUrl) {
      return;
    }

    // Avoid resetting page to 1 when filter updates are driven by URL navigation. Only then: with the
    // filters unchanged no reset follows, and the flag would swallow the next search's (#928).
    if (filtersChangedFromUrl || searchChangedFromUrl) skipNextPageResetRef.current = true;

    if (searchChangedFromUrl) {
      setSearch(next.search);
      setDebouncedSearch(next.search);
    }
    if (statusesChangedFromUrl) setStatuses(next.statuses);
    setUntried(next.untried);
    setToneFilter(next.toneFilter);
    setFinishFilter(next.finishFilter);
    setFamilyFilter(next.familyFilter);
    setCategoryFilter(next.categoryFilter);
    setPlaceFilter(next.placeFilter);
    setSortKey(next.sortKey);
    setSortDirection(next.sortDirection);
    setPage(next.page);
    setPageSize(next.pageSize);
  }, [searchParamsString]);

  // Filter/sort state the API request and URL are built from (page/pageSize applied separately).
  const listState = useMemo<PolishesListState>(
    () => ({
      search: debouncedSearch,
      statuses: statusesKey ? (statusesKey.split(",") as PolishStatus[]) : [],
      untried,
      toneFilter,
      finishFilter,
      familyFilter,
      categoryFilter,
      placeFilter,
      sortKey,
      sortDirection,
      page: 1,
      pageSize: 0,
    }),
    [debouncedSearch, statusesKey, untried, toneFilter, finishFilter, familyFilter, categoryFilter, placeFilter, sortKey, sortDirection]
  );

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      setDebouncedSearch(search);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timeoutId);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    // With a signal the request is this effect's own: a shared one may be from before the change that asked for it.
    const controller = new AbortController();

    async function fetchPolishesPage() {
      // Saved copy of the first owned page (stale-while-revalidate): shown at once on a cold
      // view while the request runs, and the fallback when the API cannot be reached.
      const cacheQuery = ownedListCacheQuery({ ...listState, page, pageSize });
      const readSaved = () => {
        const ctx = cacheQuery ? currentCacheContext() : null;
        return ctx && cacheQuery ? readOwnedList(ctx, cacheQuery) : null;
      };
      try {
        // A message on screen stays until the retry has an answer: the empty list behind it is not one.
        setLoading(true);

        const warm = hasLoadedRef.current ? null : readSaved();
        if (warm) {
          setPolishes(warm.data.polishes);
          setTotal(warm.data.total);
          setHasLoaded(true);
          setShowingWarmCopy(true);
        }

        const baseFilters = toApiFilters(listState);

        const response = await listPolishes(
          {
            ...baseFilters,
            page,
            pageSize,
          },
          { signal: controller.signal }
        );

        if (!cancelled) {
          setPolishes(response.polishes);
          setTotal(response.total);
          setError(null);
          setSavedAt(null);
          const ctx = cacheQuery ? currentCacheContext() : null;
          if (ctx && cacheQuery) writeOwnedList(ctx, cacheQuery, response);
        }
      } catch (err: unknown) {
        const message = loadErrorMessage(err, "Your polishes could not be loaded. Try again.");
        if (!cancelled) {
          const saved = isApiUnreachable(err) ? readSaved() : null;
          if (saved) {
            setPolishes(saved.data.polishes);
            setTotal(saved.data.total);
            setError(null);
            setSavedAt(saved.savedAt);
          } else {
            setSavedAt(null);
            setError(isApiUnreachable(err) ? unreachableMessage("view") : message);
          }
        }
      } finally {
        if (!cancelled) {
          hasLoadedRef.current = true;
          setShowingWarmCopy(false);
          setHasLoaded(true);
          setLoading(false);
        }
      }
    }
    void fetchPolishesPage();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [listState, page, pageSize, retryTick, refreshTick]);

  // Once per saved copy shown (a retry that fails again keeps the same copy).
  useEffect(() => {
    if (savedAt !== null && claimOfflineShown(`list:${ownedListCacheQuery({ ...listState, page, pageSize })}:${savedAt}`)) {
      trackCollectionOfflineShown({ surface: "list", age: savedCopyAgeBucket(savedAt, Date.now()) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedAt]);

  // Reset page when filters change (but keep initial URL-restored page). Compares against the
  // last seen filters instead of a "did mount" flag, so React Strict Mode's second effect run on
  // mount cannot reset a restored page either (#348).
  const filtersKey = JSON.stringify([
    debouncedSearch, statusesKey, untried, toneFilter, finishFilter, familyFilter, categoryFilter, placeFilter, sortKey, sortDirection,
  ]);
  const lastFiltersKeyRef = useRef(filtersKey);
  useEffect(() => {
    if (lastFiltersKeyRef.current === filtersKey) return;
    lastFiltersKeyRef.current = filtersKey;
    if (skipNextPageResetRef.current) {
      skipNextPageResetRef.current = false;
      return;
    }
    setPage(1);
  }, [filtersKey]);

  const queryString = useMemo(
    () => buildPolishesListQueryString({ ...listState, page, pageSize }),
    [listState, page, pageSize]
  );
  const returnToHref = queryString ? `${pathname}?${queryString}` : pathname;

  /** Select mode has just ended, and its step in the history is not gone yet. */
  const modeEndingRef = useRef(false);

  // Persist list state in URL to support back/forward restoration.
  useEffect(() => {
    const nextQuery = queryString;
    const currentQuery = searchParamsString;
    const navigated = seenQueryRef.current !== currentQuery && lastWrittenQueryRef.current !== currentQuery;
    seenQueryRef.current = currentQuery;
    if (nextQuery === currentQuery) return;
    // A navigation: the state above is still the old view's and follows in the next render. Writing it
    // now would undo the navigation, and the two effects would then take turns without end.
    if (navigated) return;

    const write = () => {
      lastWrittenQueryRef.current = nextQuery;
      router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, { scroll: false });
    };
    // Another tab can end select mode, which takes a step back in the history: written now, the new address
    // would go with it. At any other time it is written at once, also under an open dialog.
    if (modeEndingRef.current) backSteps.whenClosed(write);
    else write();
  }, [pathname, queryString, router, searchParamsString]);

  const statusPreset = statusPresetFor(statuses);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterCount = countActiveFilters({ statuses, untried, toneFilter, finishFilter, familyFilter, categoryFilter, placeFilter });

  const handleSort = useCallback((key: SortKey) => {
    if (sortKey === key) {
      setSortDirection((currentDirection) => (currentDirection === "asc" ? "desc" : "asc"));
      return;
    }
    setSortKey(key);
    setSortDirection("asc");
  }, [sortKey]);

  const renderSortIcon = (column: SortKey) => {
    if (sortKey !== column) {
      return <ArrowUpDown className="h-3.5 w-3.5 text-muted-foreground/70" />;
    }
    return sortDirection === "asc"
      ? <ArrowUp className="h-3.5 w-3.5 text-primary" />
      : <ArrowDown className="h-3.5 w-3.5 text-primary" />;
  };
  const getAriaSort = (column: SortKey): "ascending" | "descending" | "none" => {
    if (sortKey !== column) return "none";
    return sortDirection === "asc" ? "ascending" : "descending";
  };

  const totalPages = Math.ceil(total / pageSize);
  const pageItems = polishes;
  // Dupe hints (#265) for catalog and wishlist rows: one batch request per page, not per row.
  const dupeHints = useDupeHints(pageItems);
  // Add guard (#266): adding a not-owned shade shows its owned near-dupes first.
  const { guardAdd, active: activeGuard, choose: chooseGuard, isChecking: isGuardChecking } = useAddGuard();

  // Clamp a page past the end only once real data is in (#348): on mount `total` is still 0, and
  // clamping then rewrote a restored `?page=N` to page 1. A failed load keeps the page too.
  useEffect(() => {
    const nextPage = clampPageAfterLoad({ page, total, pageSize, hasLoaded: hasLoaded && !error, loading });
    if (nextPage !== null) setPage(nextPage); // eslint-disable-line react-hooks/set-state-in-effect
  }, [page, total, pageSize, hasLoaded, error, loading]);

  /**
   * A saved change that takes a polish off this list, puts it back, or moves it in a list sorted
   * by status: the pages after it have moved, so read this one again. Waits for the other changes under way, which a page read in
   * between would show as they were.
   */
  const settleWrite = useCallback(
    (before: Polish["status"], after: Polish["status"]) => {
      pendingWritesRef.current -= 1;
      if (before !== after) placesDueRef.current = true;
      const listed = (status: Polish["status"]) =>
        (statusesKey === "" || statusesKey.split(",").includes(status ?? "")) && (!placeFilter || canHavePlace(status));
      const moved = sortKey === "status" && before !== after;
      if (moved || listed(before) !== listed(after)) refreshDueRef.current = true;
      if (pendingWritesRef.current > 0) return;
      // A place counts what the user has in it: one archived, bought or wished for changes that number.
      if (placesDueRef.current && features.storagePlaces) void storagePlaces.refresh();
      placesDueRef.current = false;
      if (!refreshDueRef.current) return;
      refreshDueRef.current = false;
      setRefreshTick((tick) => tick + 1);
    },
    [statusesKey, sortKey, placeFilter, features.storagePlaces]
  );

  // The place was deleted on another device while its polishes are on screen: they are not in it any more.
  const showsGonePlace = placeGone && polishes.length > 0;
  useEffect(() => {
    if (showsGonePlace) setRefreshTick((tick) => tick + 1); // eslint-disable-line react-hooks/set-state-in-effect
  }, [showsGonePlace]);

  /** Marks this page's own changes, which its list shows already (`notifyPolishChanged`). */
  const sourceRef = useRef({});
  // An archive's reason or Undo, or an add in Photo Match or on the Gap Map undone from its toast while
  // this list is open.
  useEffect(
    () =>
      onPolishChanged((changed) => {
        setPolishes((prev) => prev.map((p) => (p.id === changed.id ? keepBuyUrl(changed, p) : p)));
        pendingWritesRef.current += 1;
        // It may not belong in this list any more, by its status or as untried.
        refreshDueRef.current = true;
        placesDueRef.current = true;
        settleWrite("owned", changed.status);
      }, sourceRef.current),
    [settleWrite]
  );

  // Polishes were moved, or a place was renamed: here, or by a toast's Undo.
  useEffect(
    () =>
      onPlacesChanged(() => {
        // After the changes of rows that are on their way, like every other refresh.
        pendingWritesRef.current += 1;
        refreshDueRef.current = true;
        settleWrite("owned", "owned");
      }),
    [settleWrite]
  );

  /**
   * A change was not written, because the row was out of date or the request failed. The row shows the
   * polish as it is now, or as it was; false when only a failure is left to tell.
   */
  const settleRefused = useCallback(
    (original: Polish, optimistic: Polish, err: unknown): boolean => {
      if (err instanceof PolishChangedError) {
        const now = keepBuyUrl(err.current, original);
        settleWrite(original.status, now.status);
        setPolishes((prev) => commitOptimistic(prev, original.id, optimistic, now));
        notifyPolishChanged(now, sourceRef.current);
        const { title, description } = notWrittenMessage(err);
        toast(title, { description });
        return true;
      }
      // Gone from the catalog too: read the list again, so it shows as it is now.
      if (err instanceof ApiError && err.status === 404) refreshDueRef.current = true;
      settleWrite(original.status, original.status);
      setPolishes((prev) => rollbackOptimistic(prev, original.id, optimistic, original));
      return false;
    },
    [settleWrite]
  );

  // Optimistic inventory update (stepper, add guard). `changeOf` is asked again about the polish as it is
  // now, which may not be what this list shows (#1039). Rollback only touches the row if no newer change
  // replaced it (see lib/collection-actions.ts).
  const applyInventoryChange = useCallback(
    (
      original: Polish,
      changeOf: (polish: Polish) => Pick<PolishUpdateRequest, "quantity" | "status">,
      onSaved?: () => void
    ) => {
      const polishId = original.id;
      const optimistic = applyInventoryPatch(original, changeOf(original));
      setPolishes((prev) => applyOptimistic(prev, polishId, optimistic));
      pendingWritesRef.current += 1;

      changeFreshPolish(original, (now) => ({ method: "update", body: changeOf(now) }))
        .then((updated) => {
          settleWrite(original.status, updated.status);
          setPolishes((prev) => commitOptimistic(prev, polishId, optimistic, keepBuyUrl(updated, original)));
          notifyPolishChanged(updated, sourceRef.current);
          if (updated.status !== original.status) {
            trackEvent("collection.status_changed", statusChangeEvent(original.status, updated.status ?? null, "stepper"));
          }
          if (updated.status && isArchivingChange(original, { status: updated.status })) showArchivedToast({ polish: updated });
          onSaved?.();
        })
        .catch((err: unknown) => {
          if (!settleRefused(original, optimistic, err)) toast.error(`Couldn’t update ${original.brand} ${original.name}`);
        });
    },
    [settleRefused, settleWrite]
  );

  const handleQuantityChange = useCallback(
    (polishId: string, delta: number) => {
      const original = polishes.find((p) => p.id === polishId);
      if (!original) return;

      if (delta > 0 && !isOwnedPolish(original)) {
        void guardAdd({
          guardKey: shadeGuardKey(original.id),
          shadeLabel: `${original.brand} ${original.name}`,
          status: original.status,
          intent: "own",
          surface: "polishes-list",
          hint: dupeHints[original.id],
          loadDupes: () => getPolishDupes(original.id),
          proceed: (intent) => {
            if (intent === "wishlist") {
              applyInventoryChange(original, wishlistInsteadUpdate, () =>
                toast.success("Added to wishlist", {
                  description: `${original.brand} ${original.name} is on your wishlist.`,
                })
              );
              return;
            }
            applyInventoryChange(original, (now) => quantityChangeUpdate(now, delta));
          },
        });
        return;
      }

      applyInventoryChange(original, (now) => quantityChangeUpdate(now, delta));
    },
    [polishes, dupeHints, guardAdd, applyInventoryChange]
  );

  // Optimistic status / tried-date quick actions with rollback on error.
  const runCollectionAction = useCallback(
    (original: Polish, action: CollectionAction, source: QuickActionSource) => {
      const polishId = original.id;
      if (!collectionActionRequest(original, action)) return;

      const optimistic = optimisticPolish(original, action);
      setPolishes((prev) => applyOptimistic(prev, polishId, optimistic));
      setActionPendingById((prev) => ({ ...prev, [polishId]: true }));
      pendingWritesRef.current += 1;

      const settle = () =>
        setActionPendingById((prev) => {
          const next = { ...prev };
          delete next[polishId];
          return next;
        });

      // What Undo puts back: the polish as it was right before the write, not as this row shows it.
      let before = original;
      let asked = false;
      changeFreshPolish(
        original,
        (now) => {
          before = now;
          return collectionActionRequest(now, action);
        },
        {
          ask: (now, details) => {
            asked = true;
            return askBeforeRemoval(now, details);
          },
        }
      )
        .then((updated) => {
          settleWrite(original.status, updated.status);
          setPolishes((prev) => commitOptimistic(prev, polishId, optimistic, keepBuyUrl(updated, original)));
          notifyPolishChanged(updated, sourceRef.current);
          if (action.kind === "set-tried") {
            trackEvent("collection.tried_changed", { tried: action.date !== null, via: source });
            return;
          }
          // Asked, and kept on the wishlist.
          if (updated.status === original.status) return;
          trackEvent("collection.status_changed", statusChangeEvent(original.status, updated.status ?? null, source));
          // It may leave this list with the change, so say where it went. Nothing brings back what a yes deleted.
          const offWishlist = action.kind === "remove-from-wishlist";
          showStatusToast({ before, polish: updated, offWishlist, canUndo: !asked, source });
        })
        .catch((err: unknown) => {
          if (settleRefused(original, optimistic, err)) return;
          toast.error(`Couldn’t update ${original.brand} ${original.name}`, {
            description: loadErrorMessage(err, "Try again in a moment."),
          });
        })
        .finally(settle);
    },
    [settleRefused, settleWrite]
  );

  const handleCollectionAction = useCallback(
    (polishId: string, action: CollectionAction, source: QuickActionSource) => {
      const original = polishes.find((p) => p.id === polishId);
      if (!original || actionPendingById[polishId]) return;

      // Add guard (#266): "Add" / "♡ wishlist" on a shade the caller does not own yet shows its
      // owned near-dupes first, like the stepper's Add.
      const intent: AddGuardIntent | null =
        action.kind === "set-status" && !isOwnedPolish(original) && action.status !== original.status
          ? action.status === "owned"
            ? "own"
            : action.status === "wishlist"
              ? "wishlist"
              : null
          : null;
      if (!intent) {
        runCollectionAction(original, action, source);
        return;
      }

      void guardAdd({
        guardKey: shadeGuardKey(original.id),
        shadeLabel: `${original.brand} ${original.name}`,
        status: original.status,
        intent,
        surface: "polishes-list",
        hint: dupeHints[original.id],
        loadDupes: () => getPolishDupes(original.id),
        proceed: (finalIntent) => {
          runCollectionAction(
            original,
            finalIntent === "wishlist" ? { kind: "set-status", status: "wishlist" } : action,
            source
          );
        },
      });
    },
    [actionPendingById, polishes, dupeHints, guardAdd, runCollectionAction]
  );

  const handleRecalcHex = useCallback(async (polishId: string) => {
    await runRecalcHexFlow({
      polishId,
      recalc: recalcPolishHex,
      knownFinishes,
      setPendingById: setRecalcPendingById,
      setPolishes,
      toast,
    });
  }, [knownFinishes]);

  // Admin "Accessory" row action: show the new category (pill, swatch, untried badge) without a refetch.
  const markRowCategory = useCallback((polishId: string, productCategory: Polish["productCategory"]) => {
    setPolishes((prev) =>
      prev.map((p) =>
        p.id === polishId ? { ...p, productCategory, isUntried: isUntriedInventory({ ...p, productCategory }) } : p
      )
    );
  }, []);

  // Which list is shown (All / My Collection / Wishlist) is not a filter to clear; an odd
  // combination of statuses from the menu is.
  const clearAllFilters = () => {
    setSearch("");
    if (statusPreset === "custom") setStatuses([]);
    setUntried(false);
    setToneFilter("all");
    setFinishFilter("all");
    setFamilyFilter("");
    setCategoryFilter("");
    setPlaceFilter("");
  };

  // Empty collection/wishlist → every polish, with the search box ready to type in.
  const browseCatalog = () => {
    setStatuses([]);
    setUntried(false);
    requestAnimationFrame(() => searchInputRef.current?.focus());
  };

  // A place's number is of everything there, owned and Destash, and this list may leave one of the two out. Only
  // known while nothing else narrows the list, and with both numbers in.
  const elsewhere =
    placeFilter && hasLoaded && !loading && !error && !offline && places.places !== null && !places.loading &&
    !hasActiveFilters({ ...listState, statuses: [], placeFilter: "" })
      ? placedElsewhere(
          statuses,
          placeFilter === NO_PLACE ? places.withoutPlace : (places.places.find((place) => place.id === placeFilter)?.count ?? 0),
          total
        )
      : null;
  const showBoth = () => elsewhere && setStatuses((current) => normalizeStatuses([...current, elsewhere.status]));

  // Select mode (#1117): only where every row is a polish the user has, so that something can be done with each. It is
  // there for places and for piles (#1130). How it ends, and what survives that, is in `useListSelection`.
  const placeName = placeFilter ? placeFilterName(placeFilter, places.places) : null;
  const canUseSelection = features.storagePlaces || features.looks;
  // Until the features are known what was ticked is kept for whichever of them is on.
  const selectable = listsSelectableOnly({ statuses, placeFilter }, featuresKnown ? features : { storagePlaces: true, looks: true });
  const canSelect = canUseSelection && !offline && !error && selectable;
  const { selecting, selection, setSelection, ...selectMode } = useListSelection({
    list: selectionListKey(statuses, placeFilter),
    selectable,
    enabled: featuresKnown ? canUseSelection : null,
    max: STORAGE_ASSIGN_MAX,
    showList: (list) => {
      const [statusList, place] = list.split("|");
      setStatuses(statusList ? (statusList.split(",") as PolishStatus[]) : []);
      setPlaceFilter(place);
    },
    // The bar and the boxes are gone, and the focus with them.
    onEnd: () => focusNext("#select-polishes"),
  });
  useLayoutEffect(() => {
    if (!selecting) return;
    return () => {
      modeEndingRef.current = true;
      backSteps.whenClosed(() => (modeEndingRef.current = false));
    };
  }, [selecting]);
  const [movingOpen, setMovingOpen] = useState(false);
  /** What the dialog is about: fixed when it opens, and kept while it closes, when nothing is ticked any more. */
  const [movingIds, setMovingIds] = useState<readonly string[]>([]);
  const pageIds = useMemo(() => pageItems.map((polish) => polish.id), [pageItems]);
  const pageState = pageSelectionState(selection, pageIds);
  const moveSelection = async (place: Parameters<typeof moveShades>[1]) => {
    const [only] = movingIds.length === 1 ? pageItems.filter((polish) => polish.id === movingIds[0]) : [];
    await moveShades(movingIds, place, only && `${only.brand} ${only.name}`);
    // Still in select mode: the next bin is the likely next step.
    setSelection(() => emptySelection(STORAGE_ASSIGN_MAX));
  };
  // The Destash list has nothing a pile could be made of; from a mixed list Looks says what it left out.
  const offersPile = features.looks && canHoldOwned({ statuses });
  const noPile = pileProblem(selection.ids.length);
  // Known of the page on screen only, so it is said without a number.
  const pileNote = noPile ?? (pageItems.some(({ id, status }) => status === "destash" && isSelected(selection, id)) ? PILE_DESTASH_NOTE : null);
  // All of the list and not only its page (#1134), once the page is ticked.
  const [wholeList, setWholeList] = useState<{ key: string; ids: string[]; total: number } | null>(null);
  /** Asking for all of them. */
  const [asking, setAsking] = useState<AbortController | null>(null);
  const wholeListRef = useRef<HTMLDivElement>(null);
  const readList = selecting && wholeList?.key === filtersKey && wholeList.ids.length > 0 ? wholeList : null;
  const wholeListTicked = readList?.ids.every((id) => isSelected(selection, id)) ? readList : null;
  const pageOffer = selecting && !loading && !wholeListTicked ? selectAllOffer(selection, pageIds, total) : null;
  // It was asked for, and does not fit beside what is ticked on other lists.
  const overflow = pageOffer && readList && readList.total <= STORAGE_ASSIGN_MAX ? wholeListOverflow(selection, readList.ids) : null;
  const allOffer = overflow && readList ? wholeListOverflowOffer(selection, overflow, readList.total) : pageOffer;
  // Whatever is done meanwhile calls the request off: another tick, Clear, a move, another search, the end of the mode.
  // Its answer is about the list and the ticks as they were when it was asked for.
  const askingRef = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => askingRef.current?.abort(), [selection, selecting, filtersKey, movingOpen]);
  const tickWholeList = async () => {
    if (asking) return;
    const request = new AbortController();
    askingRef.current = request;
    setAsking(request);
    try {
      const { ids, total: found } = await listPolishIds(toApiFilters(listState), { limit: STORAGE_ASSIGN_MAX, signal: request.signal });
      if (request.signal.aborted) return;
      setWholeList({ key: filtersKey, ids, total: found });
      const only = overflow !== null || found > STORAGE_ASSIGN_MAX;
      // It is said instead, with the way to tick only these.
      if (!only && wholeListOverflow(selection, ids)) return;
      setSelection((current) => (only ? selectOnly(current, ids) : addToSelection(current, ids)));
      // The button goes, and the focus with it.
      wholeListRef.current?.focus({ preventScroll: true });
    } catch (err: unknown) {
      if (request.signal.aborted) return;
      toast.error("They could not all be selected", { description: loadErrorMessage(err, "Try again in a moment.") });
    } finally {
      setAsking((current) => (current === request ? null : current));
    }
  };
  /** While selecting, a polish is one large box: a tap beside the small one must not open its page. */
  const tickRow = (polish: Polish) =>
    selecting
      ? {
          onClick: (event: MouseEvent) => {
            // The box answers for itself.
            if (event.target instanceof Element && event.target.closest("label")) return;
            setSelection((current) => toggleSelected(current, polish.id));
          },
        }
      : {};
  const selectBox = (polish: Polish) => {
    const checked = isSelected(selection, polish.id);
    return (
      <SelectBox
        label={`Select ${polish.brand} ${polish.name}`}
        checked={checked}
        disabled={!checked && isSelectionFull(selection)}
        onChange={() => setSelection((current) => toggleSelected(current, polish.id))}
      />
    );
  };
  const selectPageBox = (
    <SelectBox
      label="Select all on this page"
      checked={pageState === "all"}
      mixed={pageState === "some"}
      disabled={pageState !== "all" && isSelectionFull(selection)}
      onChange={() => setSelection((current) => togglePageSelected(current, pageIds))}
    />
  );
  const selectButton = canSelect && (
    <Button
      id="select-polishes"
      type="button"
      variant={selecting ? "secondary" : "outline"}
      size="sm"
      aria-pressed={selecting}
      onClick={() => (selecting ? selectMode.stop() : selectMode.start())}
    >
      <ListChecks aria-hidden="true" />
      Select
    </Button>
  );

  // In My Collection and Wishlist every polish has the status the heading names.
  const oneStatus = statuses.length === 1;
  const isWide = useMediaQuery("(min-width: 1024px)");
  // The table has room for a column of its own from here on; below that the place is under the name.
  const placeColumn = isAdmin ? "2xl:table-cell" : "xl:table-cell";
  const underName = isAdmin ? "2xl:hidden" : "xl:hidden";
  const showEmptyState = hasLoaded && !error && pageItems.length === 0;
  const emptyStateKind = placeGone
    ? "place-gone"
    : polishesEmptyStateKind({ search, statuses, untried, toneFilter, finishFilter, familyFilter, categoryFilter, placeFilter });
  // One Import button on the page: the header's, unless the empty state below has its own.
  const showHeaderImport = !(showEmptyState && emptyStateOffersImport(emptyStateKind));

  const heading = placeName ?? (placeGone ? "Place not found" : LIST_TITLES[statusPreset]);

  // Full-page spinner only before the first result: unmounting the page on every refetch
  // would drop the search input (and its focus) mid-typing.
  if (loading && !hasLoaded) {
    return (
      <div>
        <h1 className="heading-page">{heading}</h1>
        <BrandSpinner label="Loading polishes…" />
      </div>
    );
  }

  // Row actions shared by the desktop table and the mobile cards, so both layouts use the same
  // handlers (add guard, optimistic updates, mani logging).
  const renderRowActions = (polish: Polish) => (
    <>
      {features.maniLog && isOwnedPolish(polish) && (
        <LogManiButton polish={polish} variant="icon" disabled={offline} />
      )}
      <CollectionQuickActions
        polish={polish}
        pending={offline || showingWarmCopy || actionPendingById[polish.id] === true || isGuardChecking(shadeGuardKey(polish.id))}
        onAction={(action, source) => handleCollectionAction(polish.id, action, source)}
        onQuantityChange={(delta) => handleQuantityChange(polish.id, delta)}
      />
    </>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h1 className="heading-page break-words">{heading}</h1>
          <p className="text-muted-foreground tabular-nums">
            {error ? "Not loaded" : `${total.toLocaleString()} ${total === 1 ? "polish" : "polishes"}`}
          </p>
        </div>
        <PolishesPageActions
          offline={offline}
          showImport={showHeaderImport}
          // As typed, also when the list has not caught up yet: a dialog opened right after the last key.
          pickFrom={pickListOf({ ...listState, search }, placeName)}
        />
      </div>
      {/* An empty list says it in its place. */}
      {elsewhere && total > 0 && (
        <p className="-mt-3 flex flex-wrap items-center gap-x-1 text-sm text-muted-foreground">
          {moreElsewhereText(elsewhere)}
          <Button type="button" variant="link" size="sm" className="h-auto px-1 py-0 pointer-coarse:min-h-11" onClick={showBoth}>
            Show them too
          </Button>
        </p>
      )}

      {savedAt !== null && (
        <SavedCopyBanner savedAt={savedAt} subject="collection" retrying={loading} onRetry={retryNow} />
      )}

      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 lg:gap-3">
          <div className="flex min-w-0 flex-1 basis-full items-center gap-2 lg:max-w-sm lg:basis-auto">
            <Input
              ref={searchInputRef}
              enterKeyHint="search"
              autoComplete="off"
              autoFocus={focusSearchOnLoad}
              aria-label="Search polishes"
              placeholder="Brand, name or color"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Button
              type="button"
              variant={filterCount > 0 ? "secondary" : "outline"}
              className="lg:hidden"
              aria-expanded={filtersOpen}
              aria-controls="polish-filters"
              onClick={() => setFiltersOpen((open) => !open)}
            >
              <SlidersHorizontal aria-hidden="true" />
              Filters
              {filterCount > 0 && <span className="tabular-nums">({filterCount})</span>}
            </Button>
          </div>
          <StatusPresets chosen={chosenPreset({ statuses, placeFilter })} onStatusesChange={setStatuses} className="max-md:w-full" />
          {isWide && selectButton && <span className="ml-auto">{selectButton}</span>}
        </div>

        {/* Narrow screens: folded behind the Filters button, so the list is on the first screen. */}
        <div id="polish-filters" className={cn("space-y-3", !filtersOpen && "max-lg:hidden")}>
          <div className="flex flex-wrap items-center gap-2">
            <StatusMenu
              statuses={statuses}
              untried={untried}
              onStatusesChange={setStatuses}
              onUntriedChange={setUntried}
            />
            <Select value={toneFilter} onValueChange={(v) => setToneFilter(v as Undertone | "all")}>
              <SelectTrigger size="sm" className="w-[130px]" aria-label="Undertone">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Any tone</SelectItem>
                <SelectItem value="warm">Warm</SelectItem>
                <SelectItem value="cool">Cool</SelectItem>
                <SelectItem value="neutral">Neutral</SelectItem>
              </SelectContent>
            </Select>
            <Select value={finishFilter} onValueChange={setFinishFilter}>
              <SelectTrigger size="sm" className="w-[150px]" aria-label="Finish">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Any finish</SelectItem>
                {finishOptions.map((finish) => (
                  <SelectItem key={finish.value} value={finish.value}>
                    {finish.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {features.storagePlaces && canFilterByPlace({ statuses }) && (
              <PlaceFilter value={placeFilter} onChange={setPlaceFilter} state={places} />
            )}
            {filterCount > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="text-brand-purple dark:text-brand-lilac"
                onClick={clearAllFilters}
              >
                Clear filters
              </Button>
            )}
          </div>
          <ColorFamilyChips
            value={selectedFamilies}
            onChange={(next) => setFamilyFilter(serializeColorFamilies(next))}
          />
          <ProductCategoryChips value={selectedCategories} onChange={(next) => setCategoryFilter(next.join(","))} />
        </div>
      </div>

      {statusPreset === "wishlist" && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          {/* What the wishlist adds up to (brand list prices, per currency; all wishlist rows, not the page). */}
          <WishlistValue refreshKey={total} />
          {/* Opt-in public wishlist link (#268); hidden unless the server flag is on. */}
          <WishlistShare empty={showEmptyState && emptyStateKind === "wishlist"} />
        </div>
      )}

      {/* In place of the list: the search box and the filters stay, with what was typed in them. */}
      {error && <ErrorState message={error} onRetry={retryNow} />}

      {showEmptyState && (
        <PolishesEmptyState
          kind={emptyStateKind}
          onBrowseCatalog={browseCatalog}
          onClearFilters={
            emptyStateKind === "place" || emptyStateKind === "place-gone"
              ? () => {
                  clearAllFilters();
                  setStatuses(["owned"]);
                }
              : clearAllFilters
          }
          place={placeFilter === NO_PLACE ? null : (placeName ?? undefined)}
          elsewhere={elsewhere}
          onShowBoth={showBoth}
          onSearchCatalog={
            statuses.length > 0 || placeFilter
              ? () => {
                  setStatuses([]);
                  setPlaceFilter("");
                }
              : undefined
          }
        />
      )}

      {/* Table (replaced by the empty state above: a full-width table cell clips it on phones) */}
      <div
        className={`relative overflow-hidden rounded-2xl border bg-card transition-opacity ${
          loading ? "opacity-60" : ""
        } ${showEmptyState || error ? "hidden" : ""}`}
        aria-busy={loading}
      >
        {selecting && (
          <div
            ref={wholeListRef}
            tabIndex={-1}
            data-testid="whole-list"
            className={cn(
              "flex flex-wrap items-center gap-x-3 gap-y-1 text-sm outline-none",
              (allOffer || wholeListTicked) && "border-b border-border/60 bg-muted/60 px-4 py-2"
            )}
          >
            <p role="status">
              {wholeListTicked
                ? selectedAllText(wholeListTicked.ids.length, wholeListTicked.total)
                : allOffer && (allOffer.note ?? `All ${pageIds.length} on this page are ticked.`)}
            </p>
            {allOffer && (
              <Button type="button" variant="link" className="h-auto px-0 py-1 pointer-coarse:min-h-11" aria-disabled={asking !== null} onClick={() => void tickWholeList()}>
                {asking ? "Selecting…" : allOffer.label}
              </Button>
            )}
          </div>
        )}
        {/* Narrow screens: one card per polish with its actions inline (below lg). Only one of the two
            layouts is rendered: both would double the work of every filter, page and quick action. */}
        {!isWide && (
        <div>
          <div className="flex items-center gap-2 border-b border-border/60 py-2 pl-4 pr-3">
            {/* In the place of the word, which the list beside it says too. */}
            {selecting ? (
              <span className="-ml-3">{selectPageBox}</span>
            ) : (
              <span className="text-xs font-medium text-muted-foreground">Sort</span>
            )}
            <Select value={sortKey} onValueChange={(v) => setSortKey(v as SortKey)}>
              <SelectTrigger className={cn("h-8", selectButton ? "w-[118px]" : "w-[140px]")} aria-label="Sort polishes by">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MOBILE_SORT_OPTIONS.map((option) => (
                  <SelectItem key={option.key} value={option.key}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label={sortDirection === "asc" ? "Sorted ascending, switch to descending" : "Sorted descending, switch to ascending"}
              onClick={() => setSortDirection((d) => (d === "asc" ? "desc" : "asc"))}
            >
              {sortDirection === "asc" ? <ArrowUp aria-hidden="true" /> : <ArrowDown aria-hidden="true" />}
            </Button>
            {selectButton && <span className="ml-auto">{selectButton}</span>}
          </div>
          {pageItems.length === 0 ? null : (
            <ul className="divide-y divide-border/60" aria-label="Polishes">
              {pageItems.map((polish) => {
                const recalcPending = recalcPendingById[polish.id] === true;
                const dupeHint = isOwnedPolish(polish) ? undefined : dupeHints[polish.id];
                const dupeLabel = dupeHintLabel(dupeHint);
                const displayHex = resolveDisplayHex(polish);
                const isTopper = showsTopperSwatch(polish.productCategory);
                return (
                  <li
                    key={polish.id}
                    className={cn("space-y-2 py-3 pl-4 pr-3", selecting && "cursor-pointer select-none has-[:checked]:bg-muted")}
                    data-testid="polish-card"
                    {...tickRow(polish)}
                  >
                    {/* Tapping anywhere up here opens the polish: the name's link covers it. */}
                    <div className="relative flex items-start gap-3">
                      {selecting && <span className="-ml-3 -mr-2 self-center">{selectBox(polish)}</span>}
                      <PolishSwatch polish={polish} size="lg" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm text-muted-foreground">{polish.brand}</p>
                        {selecting ? (
                          <span className="break-words text-base font-semibold">{polish.name}</span>
                        ) : (
                          <Link
                            href={`/polishes/detail?id=${polish.id}&returnTo=${encodeURIComponent(returnToHref)}`}
                            className="break-words text-base font-semibold underline decoration-foreground/30 underline-offset-4 outline-none after:absolute after:inset-0 after:rounded-md hover:underline focus-visible:after:ring-2 focus-visible:after:ring-ring"
                          >
                            {polish.name}
                          </Link>
                        )}
                        <ThermalMark polish={polish} />
                        <ProductCategoryPill category={polish.productCategory} className="ml-1.5 align-middle" />
                        {/* Above the name's link, which covers the card. */}
                        <div className="relative z-10 w-fit empty:hidden">
                          {!selecting && <NoColorNote polish={polish} returnTo={returnToHref} />}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          {!oneStatus && <StatusChip status={polish.status} />}
                          {features.maniLog && polish.isUntried && <UntriedBadge />}
                          <FinishBadges polish={polish} finishTypes={finishTypes} max={2} />
                        </div>
                        <PlaceTag polish={polish} className="mt-1" />
                        {!selecting && (polish.buyUrl || (dupeLabel && dupeHint?.best)) && (
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2 [&_a]:relative [&_a]:z-10 [&_a]:after:absolute [&_a]:after:-inset-x-1 [&_a]:after:-bottom-2 [&_a]:after:-top-3">
                            {/* Above the name's link, with room around the small text for a finger. */}
                            <BuyFromBrandLink
                              url={polish.buyUrl}
                              brand={polish.brand}
                              name={polish.name}
                              price={isOwnedPolish(polish) ? null : polish}
                              className="flex w-fit"
                            />
                            {dupeLabel && dupeHint?.best && (
                              <Link
                                href={dupeHref(dupeHint.best, returnToHref)}
                                title={dupeHintTitle(dupeHint) ?? undefined}
                                aria-label={dupeHintTitle(dupeHint) ?? dupeLabel}
                                className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none ${DUPE_GRADE_META[dupeHint.best.grade].badgeClassName}`}
                              >
                                <ColorDot hex={dupeHint.best.displayHex} size="sm" className="h-2.5 w-2.5" />
                                {dupeLabel}
                              </Link>
                            )}
                          </div>
                        )}
                      </div>
                      {polish.swatchImageUrl && (
                        <SwatchThumbnail
                          src={polish.swatchImageUrl}
                          displaySize={56}
                          alt=""
                          hideWhenMissing
                          className="size-14 shrink-0 rounded-lg object-cover"
                        />
                      )}
                    </div>
                    {/* While polishes are being ticked, a card is only that. */}
                    {!selecting && (
                    <div className="flex flex-wrap items-center justify-end gap-1">
                      {displayHex && !isTopper && (
                        <Link
                          href={`/polishes/search?color=${displayHex.replace("#", "")}`}
                          className="mr-auto inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs pointer-coarse:h-11 text-muted-foreground hover:text-primary"
                          aria-label={`Find colors similar to ${polish.name}`}
                        >
                          <Search className="size-3.5" aria-hidden="true" /> Similar
                        </Link>
                      )}
                      {isAdmin && (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={recalcPending || offline}
                          onClick={() => handleRecalcHex(polish.id)}
                        >
                          {recalcPending ? <Loader2 className="size-3 animate-spin" /> : <Sparkles className="size-3" />}
                          {recalcPending ? "Submitting…" : "Recalc"}
                        </Button>
                      )}
                      {isAdmin && (
                        <MarkAccessoryButton
                          shadeId={polish.id}
                          productCategory={polish.productCategory}
                          disabled={offline}
                          onMarked={(productCategory) => markRowCategory(polish.id, productCategory)}
                        />
                      )}
                      {renderRowActions(polish)}
                    </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        )}

        {/* lg and up: the full sortable table. */}
        {isWide && (
        <div>
        <Table>
          <TableHeader className="sticky top-0 z-10">
            <TableRow className="border-b bg-card hover:bg-card">
              {selecting && <TableHead className="w-10 pr-0">{selectPageBox}</TableHead>}
              <TableHead className="w-28" aria-sort={getAriaSort("status")}>
                <button
                  type="button"
                  className="flex items-center gap-1 text-xs font-medium"
                  onClick={() => handleSort("status")}
                  aria-label="Sort by status"
                >
                  <span>Status</span>
                  {renderSortIcon("status")}
                </button>
              </TableHead>
              <TableHead className="w-14 text-xs">Color</TableHead>
              <TableHead className="w-14 text-xs">Picture</TableHead>
              <TableHead aria-sort={getAriaSort("brand")}>
                <button
                  type="button"
                  className="flex items-center gap-1 text-xs font-medium"
                  onClick={() => handleSort("brand")}
                  aria-label="Sort by brand"
                >
                  <span>Brand</span>
                  {renderSortIcon("brand")}
                </button>
              </TableHead>
              <TableHead aria-sort={getAriaSort("name")}>
                <button
                  type="button"
                  className="flex items-center gap-1 text-xs font-medium"
                  onClick={() => handleSort("name")}
                  aria-label="Sort by name"
                >
                  <span>Name</span>
                  {renderSortIcon("name")}
                </button>
              </TableHead>
              <TableHead className="w-12 text-xs">Similar</TableHead>
              <TableHead aria-sort={getAriaSort("finish")}>
                <button
                  type="button"
                  className="flex items-center gap-1 text-xs font-medium"
                  onClick={() => handleSort("finish")}
                  aria-label="Sort by finish"
                >
                  <span>Finish</span>
                  {renderSortIcon("finish")}
                </button>
              </TableHead>
              <TableHead className="hidden xl:table-cell" aria-sort={getAriaSort("collection")}>
                <button
                  type="button"
                  className="flex items-center gap-1 text-xs font-medium"
                  onClick={() => handleSort("collection")}
                  aria-label="Sort by collection"
                >
                  <span>Collection</span>
                  {renderSortIcon("collection")}
                </button>
              </TableHead>
              {features.storagePlaces && <TableHead className={cn("hidden text-xs", placeColumn)}>Place</TableHead>}
              {isAdmin && !selecting && (
                <TableHead className="w-16 text-right text-xs">Admin</TableHead>
              )}
              {!selecting && <TableHead className="w-40 text-right text-xs">Actions</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {pageItems.length === 0 ? null : (
              pageItems.map((polish) => {
                const recalcPending = recalcPendingById[polish.id] === true;
                const owned = isOwnedPolish(polish);
                const dupeHint = owned ? undefined : dupeHints[polish.id];
                const dupeLabel = dupeHintLabel(dupeHint);
                return (
                  <TableRow
                    key={polish.id}
                    className={cn("hover:bg-muted/60", selecting && "cursor-pointer select-none")}
                    data-state={selecting && isSelected(selection, polish.id) ? "selected" : undefined}
                    {...tickRow(polish)}
                  >
                    {selecting && <TableCell className="pr-0">{selectBox(polish)}</TableCell>}
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1">
                        <StatusChip status={polish.status} />
                        {features.maniLog && polish.isUntried && <UntriedBadge />}
                      </div>
                    </TableCell>
                          <TableCell>
                      <PolishSwatch polish={polish} />
                    </TableCell>
              <TableCell>
                      {polish.swatchImageUrl && selecting ? (
                        <SwatchThumbnail
                          src={polish.swatchImageUrl}
                          displaySize={40}
                          alt=""
                          hideWhenMissing
                          className="h-10 w-10 rounded-md border object-cover"
                        />
                      ) : polish.swatchImageUrl ? (
                        <Link href={detailHref(polish.id, returnToHref)} tabIndex={-1} aria-hidden="true" className="inline-block">
                          {/* The name beside it is the same link, so this one is for the mouse only. */}
                          <SwatchThumbnail
                            src={polish.swatchImageUrl}
                            displaySize={40}
                            alt=""
                            hideWhenMissing
                            className="h-10 w-10 rounded-md border object-cover transition-opacity hover:opacity-85"
                          />
                        </Link>
                      ) : (
                        <span className="sr-only">No picture</span>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{polish.brand}</TableCell>
                    <TableCell className="whitespace-normal">
                      {/* Name block (name + buy link), then the pills: right-aligned beside it where there is room (#350), below it otherwise, so a name is not broken word by word. */}
                      <div className={cn("flex flex-col gap-1 2xl:flex-row 2xl:items-start 2xl:gap-2", isAdmin ? "min-w-24" : "min-w-44")}>
                        <div className="min-w-0 flex-1">
                          {selecting ? (
                            <span className="break-words font-semibold">{polish.name}</span>
                          ) : (
                            <Link
                              href={detailHref(polish.id, returnToHref)}
                              className="break-words font-semibold underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground"
                            >
                              {polish.name}
                            </Link>
                          )}
                          <ThermalMark polish={polish} />
                          <ProductCategoryPill category={polish.productCategory} className="ml-1.5 align-middle" />
                          {!selecting && (
                            <>
                              <BuyFromBrandLink
                                url={polish.buyUrl}
                                brand={polish.brand}
                                name={polish.name}
                                price={isOwnedPolish(polish) ? null : polish}
                                className="mt-0.5 flex w-fit"
                              />
                              <NoColorNote polish={polish} returnTo={returnToHref} />
                            </>
                          )}
                          <PlaceTag polish={polish} className={cn("mt-0.5", underName)} />
                        </div>
                        {!selecting && dupeLabel && dupeHint?.best && (
                          <div className="flex shrink-0 flex-wrap gap-1 2xl:ml-auto 2xl:justify-end">
                            <Link
                              href={dupeHref(dupeHint.best, returnToHref)}
                              title={dupeHintTitle(dupeHint) ?? undefined}
                              aria-label={dupeHintTitle(dupeHint) ?? dupeLabel}
                              className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none ${DUPE_GRADE_META[dupeHint.best.grade].badgeClassName}`}
                            >
                              <ColorDot hex={dupeHint.best.displayHex} size="sm" className="h-2.5 w-2.5" />
                              {dupeLabel}
                            </Link>
                          </div>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-center">
                      {!selecting && resolveDisplayHex(polish) && !showsTopperSwatch(polish.productCategory) && (
                        <Link
                          href={`/polishes/search?color=${resolveDisplayHex(polish)!.replace("#", "")}`}
                          className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:text-primary pointer-coarse:size-11"
                          aria-label={`Find colors similar to ${polish.name}`}
                        >
                          <Search className="size-4" aria-hidden="true" />
                        </Link>
                      )}
                    </TableCell>
                    <TableCell>
                      <FinishBadges polish={polish} finishTypes={finishTypes} max={3} />
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground xl:table-cell">
                      {shownCollection(polish) ?? "\u2014"}
                    </TableCell>
                    {features.storagePlaces && (
                      <TableCell className={cn("hidden max-w-40", placeColumn)}>
                        <PlaceTag polish={polish} className="text-sm" />
                      </TableCell>
                    )}
                    {isAdmin && !selecting && (
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1">
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="outline"
                          className="pointer-coarse:size-11"
                          aria-label={`Recalculate the color of ${polish.name}`}
                          title="Recalculate the color"
                          disabled={recalcPending || offline}
                          onClick={() => handleRecalcHex(polish.id)}
                        >
                          {recalcPending ? (
                            <Loader2 className="size-3 animate-spin" />
                          ) : (
                            <Sparkles className="size-3" />
                          )}
                        </Button>
                        <MarkAccessoryButton
                          shadeId={polish.id}
                          productCategory={polish.productCategory}
                          disabled={offline}
                          compact
                          onMarked={(productCategory) => markRowCategory(polish.id, productCategory)}
                        />
                        </div>
                      </TableCell>
                    )}
                    {!selecting && (
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1">{renderRowActions(polish)}</div>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
        </div>
        )}
      </div>

      {selecting && (
        <SelectionBar
          selection={selection}
          onClear={() => setSelection(() => emptySelection(STORAGE_ASSIGN_MAX))}
          onDone={selectMode.stop}
          note={
            offersPile && pileNote && (
              <p id="pile-note" className="order-2 w-full text-xs text-muted-foreground">
                {pileNote}
              </p>
            )
          }
        >
          {/* Never `disabled`: the focus comes back to it from the dialog, with nothing ticked by then. */}
          {features.storagePlaces && (
            <Button
              type="button"
              size="sm"
              variant={offersPile ? "outline" : "default"}
              aria-disabled={selection.ids.length === 0}
              className="aria-disabled:opacity-50"
              onClick={() => {
                if (selection.ids.length === 0) return;
                setMovingIds(selection.ids);
                setMovingOpen(true);
              }}
            >
              Move to…
            </Button>
          )}
          {offersPile &&
            (noPile ? (
              <Button type="button" size="sm" aria-disabled aria-describedby="pile-note" className="opacity-50">
                Start a pile
              </Button>
            ) : (
              <Button asChild size="sm">
                <Link href={looksFromPileHref(selection.ids)} aria-describedby={pileNote ? "pile-note" : undefined}>
                  Start a pile
                </Link>
              </Button>
            ))}
        </SelectionBar>
      )}
      {features.storagePlaces && (
        <PlacePickerDialog
          open={movingOpen}
          onOpenChange={setMovingOpen}
          title={`Move ${polishCount(movingIds.length)}`}
          onPick={moveSelection}
        />
      )}

      <AddGuardDialog guard={activeGuard} onChoice={chooseGuard} returnTo={returnToHref} />

      {/* Pagination */}
      {total > 0 && !error && (
      <Pagination
        currentPage={page}
        totalPages={totalPages}
        totalItems={total}
        pageSize={pageSize}
        onPageChange={(nextPage) => {
          setPage(nextPage);
          // The controls sit under the table: bring the new page's first rows into view.
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
        onPageSizeChange={(newSize) => {
          setPageSize(newSize);
          setPage(1); // Reset to first page when page size changes
        }}
      />
      )}
    </div>
  );
}
