"use client";

import { useState, useMemo, useCallback, useEffect, useRef, Suspense, type Dispatch, type SetStateAction } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { Polish, PolishUpdateRequest } from "swatchwatch-shared";
import { compareColorSearchRank, isEstimatedDisplayHex, polishHasFinish, resolveDisplayHex } from "swatchwatch-shared";
import type { IconType } from "react-icons";
import { BsCurrencyDollar, BsPlusLg, BsQuestionCircleFill, BsTrash3Fill } from "react-icons/bs";
import { GiPerfumeBottle } from "react-icons/gi";
import { ArrowDown, ArrowLeft, ChevronDown, ChevronUp, Loader2, SlidersHorizontal } from "lucide-react";
import { getPolishDupes, listAllPolishes, listPolishes, updatePolish } from "@/lib/api";
import { buildBrandOptions, matchesBrandFilter } from "@/lib/polish-filters";
import { isArchivingChange, isOwnedPolish, quantityChangeUpdate } from "@/lib/inventory-status";
import { showArchivedToast } from "@/components/archived-toast";
import { applyInventoryPatch } from "@/lib/collection-actions";
import {
  colorDistance,
  hexToHsl,
  hslToHex,
  undertone,
  type Undertone,
  type HSL,
} from "@/lib/color-utils";
import {
  getHarmonyTypeOptions,
  generateHarmonyColors,
  generateHarmonyPalette,
  type HarmonyType,
} from "@/lib/color-harmonies";
import { ColorWheel, type WheelMode, type SnapDot, type HarmonyDot } from "@/components/color-wheel";
import { ColorSearchResults } from "@/components/color-search-results";
import { Button } from "@/components/ui/button";
import { ColorDot } from "@/components/color-dot";
import { BrandSpinner } from "@/components/brand-spinner";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useReferenceData } from "@/hooks/use-reference-data";
import { useAddGuard } from "@/hooks/use-add-guard";
import { AddGuardDialog } from "@/components/add-guard-dialog";
import { shadeGuardKey, wishlistInsteadUpdate } from "@/lib/add-guard";
import {
  buildColorSearchQueryString,
  parseColorSearchState,
  type ColorSearchUrlState,
} from "@/lib/color-search-url";
import { returnToLabel } from "@/lib/detail-href";
import { CATALOG_SEARCH_HREF } from "@/lib/onboarding";
import { loadErrorMessage } from "@/lib/offline";
import {
  LatestLoader,
  contextNearbyTargets,
  listNearbyTargets,
  nearbyQueryKey,
  takeTurns,
  uniqueHexes,
  type NearbyQuery,
  type NearbyTargetsInput,
} from "@/lib/color-search-nearby";
import { toast } from "sonner";

type ResultsScope = "all" | "collection";
type HarmonyColorSet = "any" | "all" | "collection";
type ColorPolish = Polish & { colorHex: string }; // colorHex is a computed display hex
type ColorAvailability = "have" | "buy" | "virtual";
type ColorAvailabilityInfo = {
  status: ColorAvailability;
  ownedMatch: { polish: ColorPolish; distance: number } | null;
  purchaseMatch: { polish: ColorPolish; distance: number } | null;
};
type WantedColorStatus = {
  hex: string;
  availability: ColorAvailabilityInfo;
};
type RecommendedPalette = {
  id: string;
  harmony: HarmonyType;
  sourceHex: string;
  slotHexes: string[];
  slotStatuses: ColorAvailabilityInfo[];
  haveCoverage: number;
  buyCoverage: number;
  virtualCoverage: number;
  fitQuality: number;
  score: number;
};

/** Max OKLAB distance (used to normalize to 0-1 for display) */
const MAX_DISTANCE = 0.5;
const AVAILABILITY_MATCH_THRESHOLD = 0.075;

const AVAILABILITY_META: Record<ColorAvailability, { label: string; color: string }> = {
  have: { label: "Have", color: "#22C55E" },
  buy: { label: "Buy", color: "#F59E0B" },
  virtual: { label: "No match", color: "#6B7280" },
};
const AVAILABILITY_ICON: Record<ColorAvailability, IconType> = {
  have: GiPerfumeBottle,
  buy: BsCurrencyDollar,
  virtual: BsQuestionCircleFill,
};

const HARMONY_SYMBOLS: Record<HarmonyType, string> = {
  similar: "\u25EF",
  complementary: "\u25D0",
  "split-complementary": "\u25D4\u25D1",
  analogous: "\u25C9\u25C9\u25C9",
  triadic: "\u25B3",
  tetradic: "\u25AD",
  monochromatic: "\u25D2",
};
const ALL_HARMONY_SYMBOL = "\u2726";
const URL_WRITE_DEBOUNCE_MS = 200;
/** Catalog rows the API ranks nearest the current target colors (`?nearHex=`). */
const NEARBY_CATALOG_PAGE_SIZE = 120;
/** While the color moves (hover, lightness slider), ask for nearby catalog rows at most this often. */
const NEARBY_FETCH_MIN_INTERVAL_MS = 300;

/** Catalog rows from one `?nearHex=` query, and the query key they were fetched for. */
type NearbyRows = { key: string | null; rows: Polish[]; failedKey: string | null };
const EMPTY_NEARBY_ROWS: NearbyRows = { key: null, rows: [], failedKey: null };

/** Owned rows win over catalog rows for the same shade (both carry the caller's status). */
function mergePolishes(owned: Polish[], nearby: Polish[]): Polish[] {
  const byId = new Map<string, Polish>();
  for (const polish of nearby) byId.set(polish.id, polish);
  for (const polish of owned) byId.set(polish.id, polish);
  return [...byId.values()];
}

function findClosestPolish(
  targetHex: string,
  polishes: ColorPolish[],
): { polish: ColorPolish; distance: number } | null {
  if (polishes.length === 0) return null;

  let closest: ColorPolish | null = null;
  let minDistance = Infinity;
  for (const polish of polishes) {
    const d = colorDistance(targetHex, polish.colorHex);
    if (d < minDistance) {
      minDistance = d;
      closest = polish;
    }
  }

  if (!closest) return null;
  return { polish: closest, distance: minDistance };
}

function useWheelSize(defaultSize = 280, mobileSize = 240) {
  const [size, setSize] = useState(defaultSize);
  useEffect(() => {
    // Phones: shrink the wheel so it and the lightness slider fit beside each other (375px → 215).
    const update = () =>
      setSize(window.innerWidth < 640 ? Math.max(180, Math.min(mobileSize, window.innerWidth - 160)) : defaultSize);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [defaultSize, mobileSize]);
  return size;
}

/**
 * Render the Color Search page UI and manage its state, data, and interactions.
 *
 * Manages loading and fetching of polishes, color selection and preview, harmony generation,
 * palette anchoring and recommendations, filtering (brand, finish, tone, availability, scope),
 * and actions that update polish quantities or apply recommended palettes.
 *
 * @returns The rendered Color Search page content as a React element
 */
function ColorSearchPageContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchParamsString = searchParams.toString();
  // URL state (#348): filters, selection and focus survive back navigation from a detail page.
  const [initialUrlState] = useState(() => parseColorSearchState(searchParams));
  const [initialHsl] = useState(() => (initialUrlState.color ? hexToHsl(initialUrlState.color) : null));
  const { finishTypes, harmonyTypes } = useReferenceData();
  const finishOptions = useMemo(
    () =>
      finishTypes
        .map((finish) => ({
          value: finish.name,
          label: finish.displayName,
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [finishTypes],
  );
  const harmonyTypeOptions = useMemo(
    () => getHarmonyTypeOptions(harmonyTypes),
    [harmonyTypes],
  );
  const selectableHarmonyTypeOptions = useMemo(
    () => harmonyTypeOptions.filter((h) => h.value !== "similar"),
    [harmonyTypeOptions],
  );
  const harmonyLabelByValue = useMemo(
    () => new Map(harmonyTypeOptions.map((h) => [h.value, h.label])),
    [harmonyTypeOptions],
  );
  // The whole owned color collection (complete, so collection results and "have" are exact),
  // plus the catalog rows nearest the current target colors, ranked over the whole catalog by
  // the API (`?nearHex=`) instead of ranking a fetched sample here: one page for the colors the
  // list is ranked against, and one for the rest of the page's colors when those differ.
  const [ownedPolishes, setOwnedPolishes] = useState<Polish[]>([]);
  const [listNearby, setListNearby] = useState<NearbyRows>(EMPTY_NEARBY_ROWS);
  const [contextNearby, setContextNearby] = useState<NearbyRows>(EMPTY_NEARBY_ROWS);
  // Context rows kept from an earlier query are still real catalog rows ranked on the client,
  // so they never push a nearer row out of the list.
  const nearbyPolishes = useMemo(
    () => mergePolishes(listNearby.rows, contextNearby.rows),
    [listNearby.rows, contextNearby.rows]
  );
  const allPolishes = useMemo(() => mergePolishes(ownedPolishes, nearbyPolishes), [ownedPolishes, nearbyPolishes]);
  const [ownedLoading, setOwnedLoading] = useState(true);
  /** Polishes changed here: the collection may still be loading then, and arrive as it was before. */
  const changedRef = useRef(new Map<string, Polish>());
  const resultsRef = useRef<HTMLDivElement>(null);
  const wheelSize = useWheelSize();
  const [harmonyType, setHarmonyType] = useState<HarmonyType>(
    initialUrlState.harmony === "all" ? "complementary" : initialUrlState.harmony === "palette" ? "similar" : initialUrlState.harmony
  );
  /** Opened to list the polishes closest to the palette's own colors (#1016), until a color is picked. */
  const [matchPalette, setMatchPalette] = useState(initialUrlState.harmony === "palette");
  const [includeAllHarmonies, setIncludeAllHarmonies] = useState(initialUrlState.harmony === "all");
  const [wheelMode, setWheelMode] = useState<WheelMode>(initialUrlState.wheelMode);
  const [harmonyColorSet, setHarmonyColorSet] = useState<HarmonyColorSet>(initialUrlState.harmonyColorSet);
  const [resultsScope, setResultsScope] = useState<ResultsScope>(initialUrlState.resultsScope);
  const [toneFilter, setToneFilter] = useState<Undertone | "all">(initialUrlState.toneFilter);
  const [brandFilter, setBrandFilter] = useState<string>(initialUrlState.brandFilter);
  const [finishFilter, setFinishFilter] = useState<string>(initialUrlState.finishFilter);
  const [availabilityFilter, setAvailabilityFilter] = useState<"all" | "owned" | "wishlist">(
    initialUrlState.availabilityFilter
  );
  const [lightness, setLightness] = useState(initialHsl?.l ?? 0.5);
  const [selectedHsl, setSelectedHsl] = useState<HSL | null>(initialHsl);
  const [paletteAnchors, setPaletteAnchors] = useState<string[]>(initialUrlState.paletteAnchors);
  // Page that opened this search (e.g. a look's "Color Lab" link, #386); kept in the URL.
  const [openedFrom, setOpenedFrom] = useState<string | null>(initialUrlState.returnTo);
  const [anchorFeedback, setAnchorFeedback] = useState<string | null>(null);
  const [previewHex, setPreviewHex] = useState<string | null>(null);
  const [externalHoverHex, setExternalHoverHex] = useState<string | null>(null);
  const [focusedTargetHex, setFocusedTargetHex] = useState<string | null>(initialUrlState.target);
  const [wheelPanelCollapsed, setWheelPanelCollapsed] = useState(false);
  // Phones: folded unless the link asks for a harmony, so the results are near the wheel. The static
  // HTML holds only the Suspense fallback (`useSearchParams`), so reading the width cannot mismatch it.
  const [harmoniesPanelCollapsed, setHarmoniesPanelCollapsed] = useState(
    () => ["similar", "palette"].includes(initialUrlState.harmony) && typeof window !== "undefined" && window.innerWidth < 768
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [activeRecommendedPaletteId, setActiveRecommendedPaletteId] = useState<string | null>(
    initialUrlState.paletteId
  );
  // The clicked (locked) target is URL state; the ref serves callbacks, the state the URL.
  const lockedTargetRef = useRef<string | null>(initialUrlState.target);
  const [lockedTarget, setLockedTargetState] = useState<string | null>(initialUrlState.target);
  const setLockedTarget = useCallback((hex: string | null) => {
    lockedTargetRef.current = hex;
    setLockedTargetState(hex);
  }, []);

  // Derive selectedHex from selectedHsl so lightness slider updates it
  const selectedHex = useMemo(
    () => (selectedHsl ? hslToHex(selectedHsl) : null),
    [selectedHsl]
  );

  // Sync lightness slider → selectedHsl so harmony colors update in realtime
  useEffect(() => {
    setSelectedHsl((prev) => { // eslint-disable-line react-hooks/set-state-in-effect
      if (!prev || prev.l === lightness) return prev;
      return { ...prev, l: lightness };
    });
  }, [lightness]);

  const isSimilarMode = !includeAllHarmonies && harmonyType === "similar";
  const isPaletteMode = matchPalette && isSimilarMode && paletteAnchors.length > 1;

  // Canonical URL for the current state (hover, panels and toasts stay in memory).
  const urlState = useMemo<ColorSearchUrlState>(
    () => ({
      color: selectedHex,
      harmony: includeAllHarmonies ? "all" : isPaletteMode ? "palette" : harmonyType,
      wheelMode,
      harmonyColorSet,
      resultsScope,
      toneFilter,
      brandFilter,
      finishFilter,
      availabilityFilter,
      paletteAnchors,
      target: lockedTarget,
      paletteId: activeRecommendedPaletteId,
      returnTo: openedFrom,
    }),
    [
      selectedHex, includeAllHarmonies, isPaletteMode, harmonyType, wheelMode, harmonyColorSet, resultsScope, toneFilter,
      brandFilter, finishFilter, availabilityFilter, paletteAnchors, lockedTarget, activeRecommendedPaletteId,
      openedFrom,
    ]
  );
  const queryString = useMemo(() => buildColorSearchQueryString(urlState), [urlState]);
  const returnToHref = queryString ? `${pathname}?${queryString}` : pathname;
  const lastWrittenQueryRef = useRef<string | null>(null);

  // Apply URL changes we did not write ourselves (back/forward, a link while mounted).
  useEffect(() => {
    if (searchParamsString === lastWrittenQueryRef.current) return;
    const next = parseColorSearchState(new URLSearchParams(searchParamsString));
    const nextHsl = next.color ? hexToHsl(next.color) : null;
    /* eslint-disable react-hooks/set-state-in-effect */
    setSelectedHsl(nextHsl);
    if (nextHsl) setLightness(nextHsl.l);
    setIncludeAllHarmonies(next.harmony === "all");
    if (next.harmony !== "all") setHarmonyType(next.harmony === "palette" ? "similar" : next.harmony);
    setMatchPalette(next.harmony === "palette");
    setWheelMode(next.wheelMode);
    setHarmonyColorSet(next.harmonyColorSet);
    setResultsScope(next.resultsScope);
    setToneFilter(next.toneFilter);
    setBrandFilter(next.brandFilter);
    setFinishFilter(next.finishFilter);
    setAvailabilityFilter(next.availabilityFilter);
    setPaletteAnchors(next.paletteAnchors);
    setLockedTarget(next.target);
    setFocusedTargetHex(next.target);
    setActiveRecommendedPaletteId(next.paletteId);
    setOpenedFrom(next.returnTo);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [searchParamsString, setLockedTarget]);

  // Write the state back (debounced: the lightness slider changes it on every tick).
  useEffect(() => {
    if (queryString === searchParamsString) return;
    const timeoutId = window.setTimeout(() => {
      lastWrittenQueryRef.current = queryString;
      router.replace(queryString ? `${pathname}?${queryString}` : pathname, { scroll: false });
    }, URL_WRITE_DEBOUNCE_MS);
    return () => window.clearTimeout(timeoutId);
  }, [pathname, queryString, router, searchParamsString]);

  useEffect(() => {
    let cancelled = false;

    // Color search compares hexes: color polishes only (#349).
    listAllPolishes({ status: ["owned"], categories: ["color"] })
      .then((rows) => {
        if (!cancelled) {
          const changed = changedRef.current;
          setOwnedPolishes([...rows.filter((p) => !changed.has(p.id)), ...[...changed.values()].filter(isOwnedPolish)]);
        }
      })
      .catch((err: unknown) => {
        // The catalog part still works; say why "My Collection" is empty.
        if (!cancelled) toast.error(loadErrorMessage(err, "Your collection could not be loaded."));
      })
      .finally(() => {
        if (!cancelled) {
          setOwnedLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // The color we're actively matching against (hover takes priority over click)
  const activeHex = previewHex ?? selectedHex;
  const recommendationHarmonyFilter: "all" | HarmonyType =
    includeAllHarmonies || isSimilarMode ? "all" : harmonyType;

  // Polishes that have a display hex (vendor, detected, or name)
  const colorPolishes: ColorPolish[] = useMemo(
    () => allPolishes.reduce<ColorPolish[]>((acc, p) => {
      const hex = resolveDisplayHex(p);
      if (hex) acc.push({ ...p, colorHex: hex });
      return acc;
    }, []),
    [allPolishes]
  );

  // Owned polishes with colors — used for snap dots
  const ownedColorPolishes = useMemo(
    () => colorPolishes.filter(isOwnedPolish),
    [colorPolishes]
  );
  // Have / Buy never rests on a color guessed from the name (#929), like the list's match % and the
  // dupe check.
  const measuredOwned = useMemo(() => ownedColorPolishes.filter((p) => !isEstimatedDisplayHex(p)), [ownedColorPolishes]);
  const measuredUnowned = useMemo(
    () => colorPolishes.filter((p) => !isOwnedPolish(p) && !isEstimatedDisplayHex(p)),
    [colorPolishes]
  );
  const getAvailabilityForHex = useCallback(
    (hex: string): ColorAvailabilityInfo => {
      const ownedMatch = findClosestPolish(hex, measuredOwned);
      if (ownedMatch && ownedMatch.distance <= AVAILABILITY_MATCH_THRESHOLD) {
        return { status: "have", ownedMatch, purchaseMatch: null };
      }

      const purchaseMatch = findClosestPolish(hex, measuredUnowned);
      if (purchaseMatch && purchaseMatch.distance <= AVAILABILITY_MATCH_THRESHOLD) {
        return { status: "buy", ownedMatch: null, purchaseMatch };
      }

      return { status: "virtual", ownedMatch: null, purchaseMatch: null };
    },
    [measuredOwned, measuredUnowned],
  );

  const scopedColorPolishes = useMemo(
    () => (resultsScope === "collection" ? ownedColorPolishes : colorPolishes),
    [resultsScope, ownedColorPolishes, colorPolishes]
  );
  // The selected brand stays listed even though the nearby query is then narrowed to it.
  const brandOptions = useMemo(
    () => buildBrandOptions(brandFilter !== "all" ? [...colorPolishes, { brand: brandFilter }] : colorPolishes),
    [colorPolishes, brandFilter]
  );

  const filteredScopedColorPolishes = useMemo(() => {
    let result = scopedColorPolishes;
    if (brandFilter !== "all") {
      const normalizedBrand = brandFilter.toLowerCase();
      result = result.filter((p) => matchesBrandFilter(p.brand, normalizedBrand));
    }
    if (finishFilter !== "all") {
      result = result.filter((p) => polishHasFinish(p, finishFilter));
    }
    if (toneFilter !== "all") {
      result = result.filter((p) => undertone(p.colorHex) === toneFilter);
    }
    if (availabilityFilter !== "all") {
      result = result.filter((p) =>
        availabilityFilter === "owned" ? isOwnedPolish(p) : p.status === "wishlist"
      );
    }
    return result;
  }, [scopedColorPolishes, brandFilter, finishFilter, toneFilter, availabilityFilter]);

  // Snap dots for the wheel
  const snapDots: SnapDot[] = useMemo(
    () =>
      ownedColorPolishes.map((p) => ({
        hex: p.colorHex,
        hsl: hexToHsl(p.colorHex),
      })),
    [ownedColorPolishes]
  );

  const constrainHarmonyHexes = useCallback(
    (hexes: string[], sourceHex: string | null): string[] => {
      const canonicalHexes = hexes.map((hex) => hex.toUpperCase());
      if (harmonyColorSet === "any") return canonicalHexes;

      const candidates = harmonyColorSet === "collection" ? ownedColorPolishes : colorPolishes;
      if (candidates.length === 0) return canonicalHexes;

      const sourceCanonical = sourceHex?.toUpperCase() ?? null;
      return canonicalHexes.map((hex) => {
        if (sourceCanonical && hex === sourceCanonical) return hex;
        const nearest = findClosestPolish(hex, candidates);
        return nearest?.polish.colorHex.toUpperCase() ?? hex;
      });
    },
    [harmonyColorSet, ownedColorPolishes, colorPolishes],
  );

  // Harmony target colors before snapping to polishes — pinned to selectedHex so they don't
  // shift on hover. These (not the snapped ones) drive the nearby catalog query, so the query
  // never depends on its own results.
  const rawHarmonyColors = useMemo(() => {
    if (!selectedHex) return [];
    if (includeAllHarmonies) {
      return uniqueHexes(
        harmonyTypeOptions
          .map((item) => item.value)
          .filter((value): value is HarmonyType => value !== "similar")
          .flatMap((value) => generateHarmonyColors(selectedHex, value))
      );
    }
    return generateHarmonyColors(selectedHex, harmonyType);
  }, [selectedHex, harmonyType, includeAllHarmonies, harmonyTypeOptions]);

  // Generate harmony target colors, snapped to polishes per the harmony color set
  const harmonyColors = useMemo(
    () => (selectedHex ? constrainHarmonyHexes(rawHarmonyColors, selectedHex) : []),
    [selectedHex, rawHarmonyColors, constrainHarmonyHexes]
  );

  // Catalog rows nearest the colors the page matches against, ranked over the whole catalog by
  // the API. Brand and finish filters, and tone and Wishlist for the list, go to the server so a filtered
  // view is ranked over all its shades (#926). The list's own query follows what the list is ranked against (the hover color only in
  // Similar mode); the context query (focused colors, palette slots, harmony snapping) never
  // includes the hover color, so moving over the wheel in a harmony mode asks for nothing.
  // The recommended palettes' slots before snapping (same seeds and harmonies as
  // recommendedPalettes below), so the query never depends on its own results.
  const paletteSlotHexes = useMemo(() => {
    const seeds = uniqueHexes(paletteAnchors.length > 0 ? paletteAnchors : [selectedHex]);
    const harmonies = harmonyTypeOptions
      .map((item) => item.value)
      .filter((h): h is HarmonyType => h !== "similar")
      .filter((h) => recommendationHarmonyFilter === "all" || recommendationHarmonyFilter === h);
    return uniqueHexes(seeds.flatMap((seed) => harmonies.flatMap((h) => generateHarmonyPalette(seed, h))));
  }, [paletteAnchors, selectedHex, harmonyTypeOptions, recommendationHarmonyFilter]);

  const nearbyTargetsInput = useMemo<NearbyTargetsInput>(
    () => ({
      hoverHex: previewHex,
      selectedHex,
      focusedTargetHex,
      similarMode: isSimilarMode,
      paletteMode: isPaletteMode,
      paletteAnchors,
      rawHarmonyColors,
      paletteSlotHexes,
    }),
    [previewHex, selectedHex, focusedTargetHex, isSimilarMode, isPaletteMode, paletteAnchors, rawHarmonyColors, paletteSlotHexes]
  );
  const brandQuery = brandFilter !== "all" ? brandFilter : undefined;
  const finishQuery = finishFilter !== "all" ? finishFilter : undefined;
  const toneQuery = toneFilter !== "all" ? toneFilter : undefined;
  const listTargetsKey = listNearbyTargets(nearbyTargetsInput).join(",");
  const contextTargetsKey = contextNearbyTargets(nearbyTargetsInput).join(",");
  const listQuery = useMemo<NearbyQuery>(
    () => ({
      nearHex: listTargetsKey ? listTargetsKey.split(",") : [],
      brand: brandQuery,
      finish: finishQuery,
      tone: toneQuery,
      wishlist: availabilityFilter === "wishlist",
      perColor: isPaletteMode,
    }),
    [listTargetsKey, brandQuery, finishQuery, toneQuery, availabilityFilter, isPaletteMode]
  );
  const contextQuery = useMemo<NearbyQuery>(
    () => ({ nearHex: contextTargetsKey ? contextTargetsKey.split(",") : [], brand: brandQuery, finish: finishQuery }),
    [contextTargetsKey, brandQuery, finishQuery]
  );
  const listQueryKey = nearbyQueryKey(listQuery);
  const contextQueryKey = nearbyQueryKey(contextQuery);

  // Throttled, latest-wins loaders: rows follow a moving color (at most one request per
  // interval each), a slow older response never replaces a newer one, and superseded requests
  // are aborted.
  const listLoaderRef = useRef<LatestLoader<NearbyQuery, Polish[]> | null>(null);
  const contextLoaderRef = useRef<LatestLoader<NearbyQuery, Polish[]> | null>(null);
  useEffect(() => {
    const createLoader = (setRows: Dispatch<SetStateAction<NearbyRows>>) =>
      new LatestLoader<NearbyQuery, Polish[]>({
        minIntervalMs: NEARBY_FETCH_MIN_INTERVAL_MS,
        load: (query, signal) => {
          const lists = query.perColor ? query.nearHex.map((hex) => [hex]) : [query.nearHex];
          return Promise.all(
            lists.map((nearHex) =>
              listPolishes(
                {
                  categories: ["color"],
                  nearHex,
                  brand: query.brand,
                  finish: query.finish,
                  tone: query.tone,
                  ...(query.wishlist ? { status: ["wishlist" as const] } : {}),
                  pageSize: Math.ceil(NEARBY_CATALOG_PAGE_SIZE / lists.length),
                },
                { signal }
              )
            )
          ).then((responses) => mergePolishes([], responses.flatMap((response) => response.polishes)));
        },
        onLoaded: (key, rows) => setRows({ key, rows, failedKey: null }),
        onFailed: (key) => setRows((prev) => ({ ...prev, failedKey: key })),
      });
    const listLoader = createLoader(setListNearby);
    const contextLoader = createLoader(setContextNearby);
    listLoaderRef.current = listLoader;
    contextLoaderRef.current = contextLoader;
    return () => {
      listLoader.dispose();
      contextLoader.dispose();
      listLoaderRef.current = null;
      contextLoaderRef.current = null;
    };
  }, []);
  useEffect(() => {
    listLoaderRef.current?.request(listQueryKey, listQuery);
  }, [listQueryKey, listQuery]);
  useEffect(() => {
    // Same colors as the list: its rows already cover them.
    const key = contextQueryKey === listQueryKey ? null : contextQueryKey;
    contextLoaderRef.current?.request(key, contextQuery);
  }, [contextQueryKey, listQueryKey, contextQuery]);

  // The list is ranked on the client the moment the color moves; until the catalog rows for the
  // new colors arrive, it may miss nearer catalog shades (My Collection is always complete).
  const catalogInResults = resultsScope === "all";
  const catalogFailed = catalogInResults && listQueryKey !== null && listNearby.failedKey === listQueryKey;
  const catalogPending =
    catalogInResults && listQueryKey !== null && listNearby.key !== listQueryKey && !catalogFailed;

  // Harmony target dots for the color wheel (diamonds)
  const harmonyDots: HarmonyDot[] = useMemo(() => {
    if (!selectedHex || isSimilarMode || harmonyColors.length === 0) return [];
    return harmonyColors.map((hex) => {
      const hsl = hexToHsl(hex);
      let closestSnapIndex: number | null = null;
      if (wheelMode === "snap" && snapDots.length > 0) {
        let minDist = Infinity;
        for (let i = 0; i < snapDots.length; i++) {
          const d = colorDistance(hex, snapDots[i].hex);
          if (d < minDist) {
            minDist = d;
            closestSnapIndex = i;
          }
        }
      }
      return { hex, hsl, closestSnapIndex };
    });
  }, [selectedHex, isSimilarMode, harmonyColors, wheelMode, snapDots]);

  const wantedColorStatuses = useMemo<WantedColorStatus[]>(
    () => paletteAnchors.map((hex) => ({ hex, availability: getAvailabilityForHex(hex) })),
    [paletteAnchors, getAvailabilityForHex],
  );

  const recommendedPalettes = useMemo<RecommendedPalette[]>(() => {
    const seeds = uniqueHexes(
      paletteAnchors.length > 0
        ? paletteAnchors
        : selectedHex
          ? [selectedHex]
          : [],
    );
    if (seeds.length === 0) return [];

    const fitColors = uniqueHexes(
      paletteAnchors.length > 0
        ? paletteAnchors
        : selectedHex
          ? [selectedHex]
          : [],
    );
    const harmonies = harmonyTypeOptions.map((item) => item.value).filter(
      (h): h is HarmonyType => h !== "similar",
    );
    const seen = new Set<string>();
    const candidates: RecommendedPalette[] = [];

    for (const sourceHex of seeds) {
      for (const harmony of harmonies) {
        if (recommendationHarmonyFilter !== "all" && recommendationHarmonyFilter !== harmony) continue;

        const rawSlots = generateHarmonyPalette(sourceHex, harmony);
        const slotHexes = constrainHarmonyHexes(rawSlots, sourceHex);
        const key = `${harmony}:${slotHexes.join(",")}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const slotStatuses = slotHexes.map((hex) => getAvailabilityForHex(hex));
        const haveCount = slotStatuses.filter((s) => s.status === "have").length;
        const buyCount = slotStatuses.filter((s) => s.status === "buy").length;
        const slotCount = slotHexes.length;
        const haveCoverage = haveCount / slotCount;
        const buyCoverage = buyCount / slotCount;
        const virtualCoverage = 1 - haveCoverage - buyCoverage;

        let avgMinDistance = 0;
        if (fitColors.length > 0) {
          let sumMin = 0;
          for (const fitHex of fitColors) {
            let minDist = Infinity;
            for (const slotHex of slotHexes) {
              const d = colorDistance(fitHex, slotHex);
              if (d < minDist) minDist = d;
            }
            sumMin += minDist;
          }
          avgMinDistance = sumMin / fitColors.length;
        }
        const fitQuality = fitColors.length > 0 ? 1 - Math.min(avgMinDistance / 0.25, 1) : 0.5;
        const score = haveCoverage * 0.7 + buyCoverage * 0.2 + fitQuality * 0.1;

        candidates.push({
          id: `${harmony}-${sourceHex}-${slotHexes.join("-")}`,
          harmony,
          sourceHex,
          slotHexes,
          slotStatuses,
          haveCoverage,
          buyCoverage,
          virtualCoverage,
          fitQuality,
          score,
        });
      }
    }

    return candidates.sort((a, b) => {
      if (b.haveCoverage !== a.haveCoverage) return b.haveCoverage - a.haveCoverage;
      if (b.buyCoverage !== a.buyCoverage) return b.buyCoverage - a.buyCoverage;
      return b.score - a.score;
    }).slice(0, 12);
  }, [
    paletteAnchors,
    selectedHex,
    recommendationHarmonyFilter,
    constrainHarmonyHexes,
    getAvailabilityForHex,
    harmonyTypeOptions,
  ]);

  const activeRecommendedPalette = useMemo(
    () => recommendedPalettes.find((candidate) => candidate.id === activeRecommendedPaletteId) ?? null,
    [recommendedPalettes, activeRecommendedPaletteId],
  );

  // Colors to match against — includes source for harmony modes
  const targetColors = useMemo(() => {
    if (activeRecommendedPalette) {
      return activeRecommendedPalette.slotHexes;
    }
    if (isPaletteMode) return paletteAnchors;
    if (isSimilarMode) {
      return activeHex ? [activeHex] : [];
    }
    if (!selectedHex) return [];
    return [selectedHex, ...harmonyColors];
  }, [activeRecommendedPalette, isPaletteMode, paletteAnchors, isSimilarMode, activeHex, selectedHex, harmonyColors]);

  // Sort polishes by distance — if a target is focused, match only that color. Hexes guessed
  // from the color name rank after every measured one (`compareColorSearchRank`, like `?nearHex=`).
  const sortedPolishes = useMemo(() => {
    const colorsToMatch = focusedTargetHex ? [focusedTargetHex] : targetColors;
    if (colorsToMatch.length === 0) return [];
    const ranked = filteredScopedColorPolishes
      .map((p) => {
        let minDist = Infinity;
        let matchedHarmonyHex = colorsToMatch[0];
        let matchedHarmonyIndex = 0;
        for (let i = 0; i < colorsToMatch.length; i++) {
          const d = colorDistance(colorsToMatch[i], p.colorHex);
          if (d < minDist) {
            minDist = d;
            matchedHarmonyHex = colorsToMatch[i];
            matchedHarmonyIndex = i;
          }
        }
        return {
          ...p,
          distance: Math.min(minDist / MAX_DISTANCE, 1),
          estimated: isEstimatedDisplayHex(p),
          matchedHarmonyHex,
          matchedHarmonyIndex,
        };
      })
      .sort(compareColorSearchRank);
    return isPaletteMode ? takeTurns(ranked) : ranked;
  }, [focusedTargetHex, targetColors, filteredScopedColorPolishes, isPaletteMode]);

  const handleHover = useCallback(
    (hex: string, _hsl: HSL) => { // eslint-disable-line @typescript-eslint/no-unused-vars
      setPreviewHex(hex);
    },
    []
  );

  const handleSelect = useCallback((hex: string, hsl: HSL) => {
    // Touch screens send no mouse-leave: without this the list would stay on the tapped color
    // while the lightness slider moves the selected one.
    setPreviewHex(null);
    setSelectedHsl(hsl);
    setLightness(hsl.l);
    setMatchPalette(false);
    setActiveRecommendedPaletteId(null);
    // Clear focus/lock on new wheel selection
    setLockedTarget(null);
    setFocusedTargetHex(null);
  }, [setLockedTarget]);

  const handleExternalColorSelect = useCallback((hex: string) => {
    const hsl = hexToHsl(hex);
    setSelectedHsl(hsl);
    setLightness(hsl.l);
    setMatchPalette(false);
    setActiveRecommendedPaletteId(null);
  }, []);

  const addPaletteAnchorHex = useCallback((hex: string | null) => {
    if (!hex) {
      setAnchorFeedback("Pick a color first");
      return;
    }
    const canonical = hex.toUpperCase();
    setPaletteAnchors((prev) => {
      if (prev.includes(canonical)) {
        setAnchorFeedback(`${canonical} is already in your palette`);
        return prev;
      }
      setAnchorFeedback(`Added ${canonical}`);
      return [...prev, canonical].slice(-8);
    });
  }, []);

  const handleAddFocusedPaletteAnchor = useCallback(() => {
    const hex = focusedTargetHex ?? selectedHex ?? activeHex;
    addPaletteAnchorHex(hex);
  }, [focusedTargetHex, selectedHex, activeHex, addPaletteAnchorHex]);
  const handleRemoveSelectedPaletteColor = useCallback(() => {
    const hex = (focusedTargetHex ?? selectedHex)?.toUpperCase();
    if (!hex) {
      setAnchorFeedback("Tap the color to remove first");
      return;
    }
    setPaletteAnchors((prev) => {
      const next = prev.filter((c) => c !== hex);
      if (next.length === prev.length) {
        setAnchorFeedback(`${hex} is not in your palette`);
        return prev;
      }
      setAnchorFeedback(`Removed ${hex}`);
      return next;
    });
  }, [focusedTargetHex, selectedHex]);
  const iconColorForHex = useCallback((hex: string) => {
    const l = hexToHsl(hex).l;
    return l > 0.62 ? "#111827" : "#F8FAFC";
  }, []);

  const handleClearPaletteAnchors = useCallback(() => {
    setPaletteAnchors([]);
    setAnchorFeedback(null);
  }, []);

  useEffect(() => {
    if (!anchorFeedback) return;
    const t = window.setTimeout(() => setAnchorFeedback(null), 1800);
    return () => window.clearTimeout(t);
  }, [anchorFeedback]);

  // Swatch hover/click handlers — affect wheel marker + table filter
  const handleSwatchHover = useCallback((hex: string) => {
    setExternalHoverHex(hex);
    setFocusedTargetHex(hex);
  }, []);

  const handleSwatchLeave = useCallback(() => {
    setExternalHoverHex(null);
    setFocusedTargetHex(lockedTargetRef.current);
  }, []);

  const handleSwatchClick = useCallback((hex: string) => {
    if (lockedTargetRef.current === hex) {
      setLockedTarget(null);
      setFocusedTargetHex(null);
    } else {
      setLockedTarget(hex);
      setFocusedTargetHex(hex);
    }
  }, [setLockedTarget]);

  // Row color dot hover — affects wheel marker only, not table filter
  const handleColorHover = useCallback((hex: string) => {
    setExternalHoverHex(hex);
  }, []);

  const handleColorLeave = useCallback(() => {
    setExternalHoverHex(null);
  }, []);

  const handleMouseLeaveWheel = useCallback(() => {
    setPreviewHex(null);
  }, []);

  // Add guard (#266): adding a not-owned shade shows its owned near-dupes first.
  const { guardAdd, active: activeGuard, choose: chooseGuard, isChecking: isGuardChecking } = useAddGuard();
  const isAddPending = useCallback(
    (polishId: string) => isGuardChecking(shadeGuardKey(polishId)),
    [isGuardChecking]
  );

  // Put a changed row in both lists: replaced in the nearby rows, and in or out of the owned
  // collection by its new status.
  const upsertPolish = useCallback((next: Polish) => {
    changedRef.current.set(next.id, next);
    const replaceRow = (prev: NearbyRows): NearbyRows => ({
      ...prev,
      rows: prev.rows.map((p) => (p.id === next.id ? next : p)),
    });
    setListNearby(replaceRow);
    setContextNearby(replaceRow);
    setOwnedPolishes((prev) => {
      const without = prev.filter((p) => p.id !== next.id);
      return isOwnedPolish(next) ? [...without, next] : without;
    });
  }, []);

  // Optimistic inventory update (rolled back on failure)
  const applyInventoryChange = useCallback(
    (original: Polish, change: Pick<PolishUpdateRequest, "quantity" | "status">) => {
      upsertPolish(applyInventoryPatch(original, change));

      updatePolish(original.id, change)
        .then((updated) => {
          upsertPolish(updated);
          if (isArchivingChange(original, change)) {
            showArchivedToast({ polish: updated, onUpdated: upsertPolish });
          }
        })
        .catch(() => {
          upsertPolish(original);
          toast.error(`Couldn’t update ${original.brand} ${original.name}`);
        });
    },
    [upsertPolish]
  );

  const handleQuantityChange = useCallback(
    (polishId: string, delta: number) => {
      const original = allPolishes.find((p) => p.id === polishId);
      if (!original) return;

      if (delta > 0 && !isOwnedPolish(original)) {
        void guardAdd({
          guardKey: shadeGuardKey(original.id),
          shadeLabel: `${original.brand} ${original.name}`,
          status: original.status,
          intent: "own",
          surface: "color-search",
          loadDupes: () => getPolishDupes(original.id),
          proceed: (intent) => {
            if (intent === "wishlist") {
              applyInventoryChange(original, wishlistInsteadUpdate());
              toast.success("Added to wishlist", {
                description: `${original.brand} ${original.name} is on your wishlist.`,
              });
              return;
            }
            applyInventoryChange(original, quantityChangeUpdate(original, delta));
          },
        });
        return;
      }

      applyInventoryChange(original, quantityChangeUpdate(original, delta));
    },
    [allPolishes, guardAdd, applyInventoryChange]
  );

  const handleApplyRecommendedPalette = useCallback((
    candidate: RecommendedPalette,
    focusedHex?: string,
  ) => {
    const sourceHex = candidate.sourceHex.toUpperCase();
    const sourceHsl = hexToHsl(sourceHex);
    const harmonyLabel = harmonyLabelByValue.get(candidate.harmony) ?? candidate.harmony;
    const normalizedFocusHex = focusedHex?.toUpperCase() ?? null;

    setLockedTarget(normalizedFocusHex);
    setFocusedTargetHex(normalizedFocusHex);
    setExternalHoverHex(null);
    setPreviewHex(null);
    setActiveRecommendedPaletteId(candidate.id);
    setIncludeAllHarmonies(false);
    setMatchPalette(false);
    setHarmonyType(candidate.harmony);
    setSelectedHsl(sourceHsl);
    setLightness(sourceHsl.l);
    setAnchorFeedback(`The list now shows polishes for this ${harmonyLabel} palette`);
  }, [harmonyLabelByValue, setLockedTarget]);

  // The closest measured polish: named under the wheel on phones, where the list is below the screen.
  const closest = sortedPolishes[0];
  const collectionLoading = ownedLoading && resultsScope === "collection";

  const filterCount = [toneFilter, brandFilter, finishFilter, availabilityFilter].filter((v) => v !== "all").length;
  const layoutCols = "xl:grid-cols-[minmax(360px,_460px)_minmax(0,_1fr)]";

  return (
    <div className="space-y-4 sm:space-y-6">
      <div>
        {openedFrom ? (
          <Link
            href={openedFrom}
            className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            Back to {returnToLabel(openedFrom)}
          </Link>
        ) : null}
        <h1 className="heading-page">Color Search</h1>
        <p className="text-muted-foreground">
          Pick a color to see the polishes closest to it, or{" "}
          <Link href={CATALOG_SEARCH_HREF} className="text-primary underline underline-offset-4">
            search by name
          </Link>
          .
        </p>
      </div>

      <div className={`grid gap-4 sm:gap-6 ${layoutCols}`}>
        <div className="min-w-0 space-y-4 sm:space-y-6 xl:col-start-1">
          <Card className="relative gap-3 overflow-hidden py-4 sm:py-6">
            <span
              aria-hidden
              className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-brand-pink-soft via-brand-lilac to-brand-purple"
            />
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle>Pick a color</CardTitle>
                </div>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  onClick={() => setWheelPanelCollapsed((prev) => !prev)}
                  aria-expanded={!wheelPanelCollapsed}
                  aria-label={wheelPanelCollapsed ? "Expand color wheel panel" : "Collapse color wheel panel"}
                >
                  {wheelPanelCollapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
                </Button>
              </div>
            </CardHeader>
            {wheelPanelCollapsed ? (
              <CardContent className="pt-0">
                <p className="text-xs text-muted-foreground">
                  {selectedHex ? <>Showing <span className="font-mono">{selectedHex}</span>.</> : "No color picked yet."}
                </p>
              </CardContent>
            ) : (
              <CardContent className="space-y-4 px-4 sm:px-6">
                <div className="mx-auto flex w-fit items-center gap-2 sm:gap-4" onMouseLeave={handleMouseLeaveWheel}>
                  <div className="rounded-[2rem] bg-gradient-brand p-[2px] shadow-glow-brand">
                    <div className="glass rounded-[calc(2rem-2px)] p-1.5 sm:p-3">
                      <div className="rounded-full border border-white/60 bg-background/65 p-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.65)]">
                        <ColorWheel
                          lightness={lightness}
                          onHover={handleHover}
                          onSelect={handleSelect}
                          selectedHsl={selectedHsl}
                          size={wheelSize}
                          wheelMode={wheelMode}
                          snapDots={snapDots}
                          externalHoverHex={externalHoverHex}
                          harmonyDots={harmonyDots}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex h-[292px] flex-col items-center justify-between rounded-xl border bg-muted/35 px-2 py-3">
                    <span className="text-xs text-muted-foreground">Light</span>
                    <div className="flex items-center justify-center">
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={lightness}
                        onChange={(e) => {
                          setPreviewHex(null);
                          setMatchPalette(false);
                          setLightness(parseFloat(e.target.value));
                        }}
                        className="h-[200px] w-8 accent-primary"
                        aria-label="Lightness"
                        aria-orientation="vertical"
                        {...({ orient: "vertical" } as object)}
                        style={{
                          writingMode: "vertical-lr",
                          WebkitAppearance: "slider-vertical",
                          direction: "rtl",
                          background: `linear-gradient(to top, #000, ${hslToHex({ h: selectedHsl?.h ?? 0, s: selectedHsl?.s ?? 1, l: 0.5 })}, #fff)`,
                          borderRadius: "9999px",
                        }}
                      />
                    </div>
                    <span className="text-xs text-muted-foreground">Dark</span>
                  </div>
                </div>

                {activeHex && closest && (
                  <Button
                    type="button"
                    variant="secondary"
                    className="w-full justify-start xl:hidden"
                    onClick={() => resultsRef.current?.scrollIntoView()}
                  >
                    <ColorDot hex={closest.colorHex} size="sm" className="shrink-0" />
                    <span className="min-w-0 truncate">
                      {isSimilarMode ? "Closest" : "Best match"}: {closest.name}
                    </span>
                    <span className="sr-only">. Go to the list</span>
                    <ArrowDown className="ml-auto" aria-hidden="true" />
                  </Button>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {/* A real color input: the way in without a mouse or finger, and it shows the pick. */}
                  <label className="flex min-h-9 cursor-pointer items-center gap-2 rounded-full border bg-background px-3 text-xs focus-within:ring-2 focus-within:ring-ring pointer-coarse:min-h-11">
                    <input
                      type="color"
                      aria-label="Color"
                      value={(selectedHex ?? "#ffffff").toLowerCase()}
                      onChange={(e) => handleSelect(e.target.value, hexToHsl(e.target.value))}
                      className="size-5 cursor-pointer appearance-none overflow-hidden rounded-full border bg-transparent p-0 outline-none [&::-moz-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-0"
                    />
                    <span className={selectedHex ? "font-mono" : "text-muted-foreground"}>
                      {selectedHex ?? "No color yet"}
                    </span>
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    variant={wheelMode === "snap" ? "default" : "outline"}
                    aria-pressed={wheelMode === "snap"}
                    onClick={() => setWheelMode((prev) => (prev === "snap" ? "free" : "snap"))}
                    title="Show your polishes on the wheel and pick only from them"
                  >
                    My colors only
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      addPaletteAnchorHex(selectedHex);
                      setHarmoniesPanelCollapsed(false);
                    }}
                    disabled={!selectedHex}
                  >
                    <BsPlusLg className="size-3" aria-hidden="true" />
                    Add to palette
                  </Button>
                </div>
              </CardContent>
            )}
          </Card>

          <Card className="relative gap-3 overflow-hidden py-4 sm:py-6">
            <span
              aria-hidden
              className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-brand-lilac via-brand-pink-soft to-brand-purple"
            />
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle>Harmonies</CardTitle>
                  <CardDescription className="mt-1">Colors that go well together.</CardDescription>
                </div>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  onClick={() => setHarmoniesPanelCollapsed((prev) => !prev)}
                  aria-expanded={!harmoniesPanelCollapsed}
                  aria-label={harmoniesPanelCollapsed ? "Expand harmonies panel" : "Collapse harmonies panel"}
                >
                  {harmoniesPanelCollapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
                </Button>
              </div>
            </CardHeader>
            {!harmoniesPanelCollapsed && (
              <CardContent className="space-y-4">
              <div className="space-y-1">
                <p id="harmony-type" className="text-xs text-muted-foreground">Kind of harmony</p>
                <div role="group" aria-labelledby="harmony-type" className="flex flex-wrap gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant={includeAllHarmonies ? "default" : "outline"}
                    aria-pressed={includeAllHarmonies}
                    className="font-medium"
                    onClick={() => {
                      setIncludeAllHarmonies(true);
                      setMatchPalette(false);
                      setActiveRecommendedPaletteId(null);
                      setLockedTarget(null);
                      setFocusedTargetHex(null);
                    }}
                  >
                    <span aria-hidden="true">{ALL_HARMONY_SYMBOL}</span>
                    All
                  </Button>
                  {selectableHarmonyTypeOptions.map((h) => (
                    <Button
                      key={h.value}
                      type="button"
                      size="sm"
                      variant={!includeAllHarmonies && harmonyType === h.value ? "default" : "outline"}
                      aria-pressed={!includeAllHarmonies && harmonyType === h.value}
                      className="font-medium"
                      onClick={() => {
                        setIncludeAllHarmonies(false);
                        setHarmonyType(h.value);
                        setMatchPalette(false);
                        setActiveRecommendedPaletteId(null);
                        setLockedTarget(null);
                        setFocusedTargetHex(null);
                      }}
                    >
                      <span aria-hidden="true">{HARMONY_SYMBOLS[h.value]}</span>
                      {h.label}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <p id="harmony-set" className="text-xs text-muted-foreground">Build palettes from</p>
                <div role="group" aria-labelledby="harmony-set" className="flex w-full rounded-lg border bg-muted p-1">
                  <Button
                    variant={harmonyColorSet === "any" ? "default" : "ghost"}
                    aria-pressed={harmonyColorSet === "any"}
                    size="sm"
                    className="flex-1 px-2"
                    onClick={() => setHarmonyColorSet("any")}
                  >
                    Any color
                  </Button>
                  <Button
                    variant={harmonyColorSet === "all" ? "default" : "ghost"}
                    aria-pressed={harmonyColorSet === "all"}
                    size="sm"
                    className="flex-1 px-2"
                    onClick={() => setHarmonyColorSet("all")}
                  >
                    The catalog
                  </Button>
                  <Button
                    variant={harmonyColorSet === "collection" ? "default" : "ghost"}
                    aria-pressed={harmonyColorSet === "collection"}
                    size="sm"
                    className="flex-1 px-2"
                    onClick={() => setHarmonyColorSet("collection")}
                  >
                    My polishes
                  </Button>
                </div>
              </div>

              <div className="space-y-2 rounded-md border p-3">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium">Your palette</p>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">
                      {paletteAnchors.length} color{paletteAnchors.length === 1 ? "" : "s"}
                    </span>
                    {paletteAnchors.length > 0 && (
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="outline"
                        className="h-6 w-6 pointer-coarse:size-11 border-brand-lilac/60 text-muted-foreground hover:border-brand-purple/60 hover:text-foreground"
                        onClick={handleClearPaletteAnchors}
                        aria-label="Clear your palette"
                        title="Clear your palette"
                      >
                        <BsTrash3Fill className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </div>
                {anchorFeedback && (
                  <p className="text-xs text-muted-foreground" role="status">{anchorFeedback}</p>
                )}
                <div className="flex items-stretch gap-2">
                  <div className="flex min-h-11 flex-1 overflow-hidden rounded-md border">
                    {wantedColorStatuses.length === 0 ? (
                      <p className="self-center px-3 py-1.5 text-xs text-muted-foreground">
                        Add the colors you want to combine.
                      </p>
                    ) : (
                      wantedColorStatuses.map(({ hex, availability }) => {
                        const status = availability.status;
                        const Icon = AVAILABILITY_ICON[status];
                        return (
                        <button
                          key={hex}
                          type="button"
                          className={`relative flex-1 transition-all duration-150 ${
                            focusedTargetHex === hex
                              ? "z-10 scale-[1.06] ring-2 ring-brand-purple/75 ring-offset-1 ring-offset-background shadow-glow-brand outline outline-1 outline-white/85"
                              : "hover:opacity-90 hover:scale-[1.01]"
                          }`}
                          style={{ backgroundColor: hex }}
                          title={`${hex}: ${AVAILABILITY_META[status].label}`}
                          aria-label={`${hex}: ${AVAILABILITY_META[status].label}`}
                          onMouseEnter={() => handleSwatchHover(hex)}
                          onMouseLeave={handleSwatchLeave}
                            onClick={() => {
                              handleSwatchClick(hex);
                              handleExternalColorSelect(hex);
                          }}
                        >
                          {focusedTargetHex === hex && (
                            <span className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full border border-white bg-brand-purple shadow-glow-purple" />
                          )}
                          <span className="absolute inset-0 flex items-center justify-center">
                            <Icon className="h-4 w-4" style={{ color: iconColorForHex(hex) }} />
                          </span>
                        </button>
                      );
                      })
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="secondary"
                      className="h-10 w-10"
                      onClick={handleAddFocusedPaletteAnchor}
                      disabled={!focusedTargetHex && !selectedHex}
                      aria-label="Add the picked color to your palette"
                      title="Add the picked color to your palette"
                    >
                      <BsPlusLg className="h-4 w-4" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="outline"
                      className="h-10 w-10"
                      onClick={handleRemoveSelectedPaletteColor}
                      disabled={paletteAnchors.length === 0 || (!focusedTargetHex && !selectedHex)}
                      aria-label="Remove the picked color from your palette"
                      title="Remove the picked color from your palette"
                    >
                      <BsTrash3Fill className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </div>

              <div className="space-y-2 rounded-md border bg-muted/30 p-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium">Recommended Palettes</p>
                  <p className="text-xs text-muted-foreground">
                    {recommendationHarmonyFilter === "all"
                      ? "Most owned first"
                      : `Showing ${harmonyLabelByValue.get(recommendationHarmonyFilter) ?? "selected"} only`}
                  </p>
                </div>
                {recommendedPalettes.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Pick a color on the wheel to see palettes for it.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {recommendedPalettes.map((candidate) => {
                      const harmonyName = harmonyLabelByValue.get(candidate.harmony) ?? candidate.harmony;
                      return (
                        <div
                          key={candidate.id}
                          className={`glass cursor-pointer rounded-lg border bg-background/70 p-2 shadow-[0_12px_26px_rgba(66,16,126,0.12)] transition-all ${
                            activeRecommendedPalette?.id === candidate.id
                              ? "border-brand-purple/65 ring-2 ring-brand-purple/35 shadow-glow-brand"
                              : "border-brand-lilac/45 hover:shadow-glow-brand"
                          }`}
                          onClick={() => handleApplyRecommendedPalette(candidate)}
                        >
                          {/* A button for the keyboard; its click is handled by the card around it. */}
                          <button
                            type="button"
                            aria-pressed={activeRecommendedPalette?.id === candidate.id}
                            className="mb-1 flex min-h-8 w-full items-center justify-between gap-2 rounded text-left pointer-coarse:min-h-11 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <span
                                className="inline-flex h-5 w-5 items-center justify-center rounded border text-xs"
                                aria-hidden="true"
                              >
                                {HARMONY_SYMBOLS[candidate.harmony]}
                              </span>
                              <span className="truncate text-xs font-medium">{harmonyName}</span>
                            </span>
                            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                              Have {(candidate.haveCoverage * 100).toFixed(0)}%, buy{" "}
                              {(candidate.buyCoverage * 100).toFixed(0)}%
                            </span>
                          </button>
                          <div className="flex h-10 overflow-hidden rounded-md border pointer-coarse:h-11">
                            {candidate.slotHexes.map((hex, index) => {
                              const status = candidate.slotStatuses[index]?.status ?? "virtual";
                              const Icon = AVAILABILITY_ICON[status];
                              return (
                                <button
                                  key={`${candidate.id}-${hex}-${index}`}
                                  type="button"
                                  className={`relative flex-1 transition-all duration-150 ${
                                    focusedTargetHex === hex
                                      ? "z-10 scale-[1.06] ring-2 ring-brand-purple/75 ring-offset-1 ring-offset-background shadow-glow-brand outline outline-1 outline-white/85"
                                      : "hover:opacity-90 hover:scale-[1.01]"
                                  }`}
                                  style={{ backgroundColor: hex }}
                                  title={`${hex}: ${AVAILABILITY_META[status].label}`}
                                  aria-label={`${hex}: ${AVAILABILITY_META[status].label}`}
                                  onMouseEnter={() => handleSwatchHover(hex)}
                                  onMouseLeave={handleSwatchLeave}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    handleApplyRecommendedPalette(candidate, hex);
                                  }}
                                >
                                  {focusedTargetHex === hex && (
                                    <span className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full border border-white bg-brand-purple shadow-glow-purple" />
                                  )}
                                  <span className="absolute inset-0 flex items-center justify-center">
                                    <Icon className="h-4 w-4" style={{ color: iconColorForHex(hex) }} />
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              </CardContent>
            )}
          </Card>
        </div>

        <Card ref={resultsRef} className="relative min-w-0 scroll-mt-2 gap-4 overflow-hidden py-4 sm:py-6 xl:col-start-2">
          <span
            aria-hidden
            className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-brand-purple via-brand-lilac to-brand-pink-soft"
          />
          <CardHeader>
            <CardTitle>{isPaletteMode ? "Closest to your palette" : isSimilarMode ? "Closest polishes" : "Polishes for this harmony"}</CardTitle>
            {!isSimilarMode && (
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto justify-self-start px-0"
                onClick={() => {
                  setIncludeAllHarmonies(false);
                  setHarmonyType("similar");
                  setActiveRecommendedPaletteId(null);
                  setLockedTarget(null);
                  setFocusedTargetHex(null);
                }}
              >
                Back to the closest polishes
              </Button>
            )}
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div role="group" aria-label="Show" className="flex rounded-lg border bg-muted p-1">
                <Button
                  aria-pressed={resultsScope === "all"}
                  variant={resultsScope === "all" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => setResultsScope("all")}
                >
                  All
                </Button>
                <Button
                  aria-pressed={resultsScope === "collection"}
                  variant={resultsScope === "collection" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => setResultsScope("collection")}
                >
                  My Collection
                </Button>
              </div>
              <Button
                type="button"
                size="sm"
                variant={filterCount > 0 ? "secondary" : "outline"}
                className="md:hidden"
                aria-expanded={filtersOpen}
                aria-controls="color-search-filters"
                onClick={() => setFiltersOpen((open) => !open)}
              >
                <SlidersHorizontal aria-hidden="true" />
                Filters
                {filterCount > 0 && <span className="tabular-nums">({filterCount})</span>}
              </Button>
              <div
                id="color-search-filters"
                className={`flex flex-wrap items-center gap-2 max-md:basis-full ${filtersOpen ? "" : "max-md:hidden"}`}
              >
              <Select
                value={toneFilter}
                onValueChange={(v) => setToneFilter(v as Undertone | "all")}
              >
                <SelectTrigger size="sm" className="w-[140px] max-md:flex-1" aria-label="Undertone">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Any tone</SelectItem>
                  <SelectItem value="warm">Warm</SelectItem>
                  <SelectItem value="cool">Cool</SelectItem>
                  <SelectItem value="neutral">Neutral</SelectItem>
                </SelectContent>
              </Select>
              <Select
                value={brandFilter}
                onValueChange={setBrandFilter}
              >
                <SelectTrigger size="sm" className="w-[180px] max-md:flex-1" aria-label="Brand">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Any brand</SelectItem>
                  {brandOptions.map((brand) => (
                    <SelectItem key={brand} value={brand}>
                      {brand}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={finishFilter}
                onValueChange={setFinishFilter}
              >
                <SelectTrigger size="sm" className="w-[160px] max-md:flex-1" aria-label="Finish">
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
              <Select
                value={availabilityFilter}
                onValueChange={(v) => setAvailabilityFilter(v as "all" | "owned" | "wishlist")}
              >
                <SelectTrigger size="sm" className="w-[170px] max-md:flex-1" aria-label="Status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Any status</SelectItem>
                  <SelectItem value="owned">Owned</SelectItem>
                  <SelectItem value="wishlist">Wishlist</SelectItem>
                </SelectContent>
              </Select>
              {filterCount > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setToneFilter("all");
                    setBrandFilter("all");
                    setFinishFilter("all");
                    setAvailabilityFilter("all");
                  }}
                >
                  Clear filters
                </Button>
              )}
              </div>
            </div>

            {activeHex && targetColors.length > 0 && collectionLoading ? (
              <BrandSpinner label="Loading your collection…" />
            ) : activeHex && targetColors.length > 0 ? (
              <>
              <p
                aria-live="polite"
                className={`flex min-h-4 items-center gap-1.5 text-xs text-muted-foreground transition-opacity ${
                  catalogPending || catalogFailed ? "opacity-100 delay-150" : "opacity-0"
                }`}
              >
                {catalogFailed ? (
                  "Couldn't load catalog matches for this color. Showing your collection and earlier matches."
                ) : catalogPending ? (
                  <>
                    <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                    Updating catalog matches…
                  </>
                ) : null}
              </p>
              <ColorSearchResults
                polishes={sortedPolishes}
                countLabel={
                  isPaletteMode && !focusedTargetHex
                    ? "The closest to each color in turn. Tap a color to see only its polishes."
                    : resultsScope === "all"
                      ? "Closest first"
                      : undefined
                }
                provisional={catalogPending}
                harmonyColors={targetColors}
                showMatchDots={isPaletteMode || !isSimilarMode}
                finishTypes={finishTypes}
                focusedTargetHex={focusedTargetHex}
                onQuantityChange={handleQuantityChange}
                isAddPending={isAddPending}
                onAddFocus={(hex) => {
                  handleExternalColorSelect(hex);
                  addPaletteAnchorHex(hex);
                }}
                onSwatchHover={handleSwatchHover}
                onSwatchLeave={handleSwatchLeave}
                onSwatchClick={handleSwatchClick}
                onColorSelect={handleExternalColorSelect}
                onColorHover={handleColorHover}
                onColorLeave={handleColorLeave}
                returnTo={returnToHref}
              />
              </>
            ) : (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Tap a color on the wheel. The polishes closest to it show up here.
              </p>
            )}
          </CardContent>
        </Card>

      </div>
      <AddGuardDialog guard={activeGuard} onChoice={chooseGuard} returnTo={returnToHref} />
    </div>
  );
}

export default function ColorSearchPage() {
  return (
    <Suspense fallback={<BrandSpinner label="Loading color search…" />}>
      <ColorSearchPageContent />
    </Suspense>
  );
}
