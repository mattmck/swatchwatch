"use client";

import { useState, useMemo, useCallback, useEffect, useRef, Suspense, type Dispatch, type SetStateAction } from "react";
import { PolishSwatch, SwatchWords } from "@/components/polish-tip";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { Polish, PolishUpdateRequest } from "swatchwatch-shared";
import { compareColorSearchRank, describeHexColor, isEstimatedDisplayHex, polishHasFinish, resolveDisplayHex } from "swatchwatch-shared";
import type { IconType } from "react-icons";
import { BsCurrencyDollar, BsPlusLg, BsQuestionCircleFill, BsTrash3Fill } from "react-icons/bs";
import { GiPerfumeBottle } from "react-icons/gi";
import { ArrowDown, ArrowLeft, ChevronDown, ChevronUp, Loader2, SlidersHorizontal } from "lucide-react";
import { getNearestColors, getPolishDupes, listAllPolishes, listPolishes } from "@/lib/api";
import { buildBrandOptions, matchesBrandFilter } from "@/lib/polish-filters";
import { isOwnedPolish, quantityChangeUpdate } from "@/lib/inventory-status";
import { showArchivedToast } from "@/components/archived-toast";
import { applyInventoryPatch } from "@/lib/collection-actions";
import { changedElsewhereMessage, changeFreshPolish, PolishChangedError } from "@/lib/fresh-row";
import { onPolishChanged } from "@/lib/polish-changes";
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
import { RetryNotice } from "@/components/retry-notice";
import { Button } from "@/components/ui/button";
import { ColorIdeaLinks } from "@/components/color-idea-links";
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
import { isApiUnreachable, loadErrorMessage } from "@/lib/offline";
import {
  availabilityLabel,
  closestMessage,
  colorAvailability,
  colorWords,
  colorsToCheck,
  nearestTarget,
  snapToPolishes,
  type ColorAvailability,
  type ColorAvailabilityInfo,
  type ColorMatchSources,
  type ColoredPolish,
  type HarmonyColorSet,
} from "@/lib/color-search-match";
import {
  LatestLoader,
  nearbyQueryKey,
  nearestColorsKey,
  nearestFilterKey,
  rankedColors,
  uniqueHexes,
  type NearbyQuery,
  type NearestAnswers,
  type NearestColorsQuery,
} from "@/lib/color-search-nearby";
import { toast } from "sonner";

type ResultsScope = "all" | "collection";
type ColorPolish = Polish & { colorHex: string }; // colorHex is a computed display hex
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
  /** Set while a slot has no answer, so the coverage cannot be told. */
  unsettled: ColorAvailability | null;
  fitQuality: number;
  score: number;
};

const AVAILABILITY_ICON: Partial<Record<ColorAvailability, IconType>> = {
  have: GiPerfumeBottle,
  buy: BsCurrencyDollar,
  none: BsQuestionCircleFill,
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

/**
 * The latest answer of a loader, the key it was asked with, and the newest request that failed, which
 * stays while the user's Try again runs (`retrying`), and with it the notice and the focus in it.
 */
type Loaded<T> = {
  key: string | null;
  value: T;
  failed: { key: string; reason: string; retrying?: boolean } | null;
};
const NO_ROWS: Loaded<{ rows: Polish[]; total: number }> = { key: null, value: { rows: [], total: 0 }, failed: null };
const NO_ANSWERS: Loaded<NearestAnswers> = { key: null, value: { filter: "", byHex: new Map() }, failed: null };

/** Why a load failed, in words a person can use: never the server's own text. */
function failureReason(error: unknown): string {
  return isApiUnreachable(error) ? loadErrorMessage(error, "") : "Something went wrong on our side.";
}

/** Polishes with a color, and that color. */
function withColor(polishes: readonly Polish[]): ColorPolish[] {
  return polishes.reduce<ColorPolish[]>((acc, polish) => {
    const hex = resolveDisplayHex(polish);
    if (hex) acc.push({ ...polish, colorHex: hex });
    return acc;
  }, []);
}

const isMeasured = (polish: Polish) => !isEstimatedDisplayHex(polish);

/** One palette color: what it is called says what the icon means. */
function AvailabilityIcon({ status, hex }: { status: ColorAvailability; hex: string }) {
  const Icon = AVAILABILITY_ICON[status];
  if (!Icon) return null;
  return <Icon className="h-4 w-4" aria-hidden="true" style={{ color: hexToHsl(hex).l > 0.62 ? "#111827" : "#F8FAFC" }} />;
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
  // The whole owned color collection: complete, so it may be ranked here ("My Collection", "Have").
  // Everything about the catalog comes from the API, ranked there: the rows of the list, and per
  // palette color the nearest polish to buy.
  const [ownedRows, setOwnedRows] = useState<Polish[] | null>(null);
  const [ownedFailure, setOwnedFailure] = useState<string | null>(null);
  const [ownedAttempt, setOwnedAttempt] = useState(0);
  const [ownedRetrying, setOwnedRetrying] = useState(false);
  const [listLoaded, setListLoaded] = useState(NO_ROWS);
  const [nearestLoaded, setNearestLoaded] = useState(NO_ANSWERS);
  /** Polishes changed here, as they are now: laid over both lists, which may be older. */
  const [changed, setChanged] = useState<ReadonlyMap<string, Polish>>(() => new Map());
  const ownedPolishes = useMemo(() => {
    const now = [...changed.values()];
    return [...(ownedRows ?? []).filter((p) => !changed.has(p.id)), ...now.filter(isOwnedPolish)];
  }, [ownedRows, changed]);
  const listRows = useMemo(
    () => listLoaded.value.rows.map((p) => changed.get(p.id) ?? p),
    [listLoaded.value.rows, changed]
  );
  const resultsRef = useRef<HTMLDivElement>(null);
  const wheelSize = useWheelSize();
  const [harmonyType, setHarmonyType] = useState<HarmonyType>(
    initialUrlState.harmony === "all" ? "complementary" : initialUrlState.harmony
  );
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
    () => initialUrlState.harmony === "similar" && typeof window !== "undefined" && window.innerWidth < 768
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
    () => (selectedHsl ? hslToHex(selectedHsl).toUpperCase() : null),
    [selectedHsl]
  );

  // Sync lightness slider → selectedHsl so harmony colors update in realtime
  useEffect(() => {
    setSelectedHsl((prev) => { // eslint-disable-line react-hooks/set-state-in-effect
      if (!prev || prev.l === lightness) return prev;
      return { ...prev, l: lightness };
    });
  }, [lightness]);

  // Canonical URL for the current state (hover, panels and toasts stay in memory).
  const urlState = useMemo<ColorSearchUrlState>(
    () => ({
      color: selectedHex,
      harmony: includeAllHarmonies ? "all" : harmonyType,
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
      selectedHex, includeAllHarmonies, harmonyType, wheelMode, harmonyColorSet, resultsScope, toneFilter,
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
    // From here on the address is not ours: Back to the one we wrote last is a change again.
    lastWrittenQueryRef.current = null;
    const next = parseColorSearchState(new URLSearchParams(searchParamsString));
    const nextHsl = next.color ? hexToHsl(next.color) : null;
    /* eslint-disable react-hooks/set-state-in-effect */
    setSelectedHsl(nextHsl);
    if (nextHsl) setLightness(nextHsl.l);
    setIncludeAllHarmonies(next.harmony === "all");
    if (next.harmony !== "all") setHarmonyType(next.harmony);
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
      // Not the router: it fetches the page again for every color, and offline it leaves the page
      // for the browser's own error (#1040). Next keeps useSearchParams() in step with this.
      window.history.replaceState(null, "", `${window.location.pathname}${queryString ? `?${queryString}` : ""}`);
    }, URL_WRITE_DEBOUNCE_MS);
    return () => window.clearTimeout(timeoutId);
  }, [queryString, searchParamsString]);

  useEffect(() => {
    let cancelled = false;

    // Color search compares hexes: color polishes only (#349).
    listAllPolishes({ status: ["owned"], categories: ["color"] })
      .then((rows) => {
        if (cancelled) return;
        setOwnedRows(rows);
        setOwnedFailure(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setOwnedFailure(failureReason(err));
      })
      .finally(() => {
        if (!cancelled) setOwnedRetrying(false);
      });

    return () => {
      cancelled = true;
    };
  }, [ownedAttempt]);
  const retryOwned = useCallback(() => {
    setOwnedRetrying(true);
    setOwnedAttempt((attempt) => attempt + 1);
  }, []);
  const ownedReady = ownedRows !== null;

  // The color we're actively matching against (hover takes priority over click)
  const activeHex = previewHex ?? selectedHex;
  const isSimilarMode = !includeAllHarmonies && harmonyType === "similar";
  const recommendationHarmonyFilter: "all" | HarmonyType =
    includeAllHarmonies || isSimilarMode ? "all" : harmonyType;

  const ownedColorPolishes = useMemo(() => withColor(ownedPolishes), [ownedPolishes]);
  const listColorPolishes = useMemo(() => withColor(listRows), [listRows]);

  const brandQuery = brandFilter !== "all" ? brandFilter : undefined;
  const finishQuery = finishFilter !== "all" ? finishFilter : undefined;
  const toneQuery = toneFilter !== "all" ? toneFilter : undefined;
  const nearestFilter = nearestFilterKey({ brand: brandQuery, finish: finishQuery });

  /** The brand and finish filters, for polishes ranked here; the API applies the same to its own. */
  const fitsProduct = useCallback(
    (p: Polish) =>
      (brandFilter === "all" || matchesBrandFilter(p.brand, brandFilter.toLowerCase())) &&
      (finishFilter === "all" || polishHasFinish(p, finishFilter)),
    [brandFilter, finishFilter]
  );

  // Snap dots for the wheel
  const snapDots: SnapDot[] = useMemo(
    () =>
      ownedColorPolishes.map((p) => ({
        hex: p.colorHex,
        hsl: hexToHsl(p.colorHex),
      })),
    [ownedColorPolishes]
  );

  // Harmony target colors before they are moved to polishes, pinned to selectedHex so they don't
  // shift on hover.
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

  // The recommended palettes before their colors are moved to polishes: each palette color, or the
  // picked one, through each shown harmony.
  const rawPalettes = useMemo(() => {
    const seeds = uniqueHexes(paletteAnchors.length > 0 ? paletteAnchors : [selectedHex]);
    const harmonies = harmonyTypeOptions
      .map((item) => item.value)
      .filter((h) => h !== "similar" && (recommendationHarmonyFilter === "all" || recommendationHarmonyFilter === h));
    return seeds.flatMap((sourceHex) =>
      harmonies.map((harmony) => ({
        id: `${harmony}-${sourceHex}`,
        harmony,
        sourceHex,
        slots: generateHarmonyPalette(sourceHex, harmony),
      }))
    );
  }, [paletteAnchors, selectedHex, harmonyTypeOptions, recommendationHarmonyFilter]);

  // What is known about single colors. Have / Buy never rests on a color guessed from the name
  // (#929), like the list's match % and the dupe check.
  const nearestFailedKey = nearestLoaded.failed?.key ?? null;
  const ownedSources = useMemo<Omit<ColorMatchSources, "toBuyFailed">>(
    () => ({
      owned: ownedReady ? ownedColorPolishes.filter(isMeasured) : null,
      ownedFailed: ownedFailure !== null,
      toBuy: nearestLoaded.value.filter === nearestFilter ? nearestLoaded.value.byHex : new Map(),
      noLongerOwned: withColor([...changed.values()]).filter((p) => !isOwnedPolish(p) && isMeasured(p) && fitsProduct(p)),
    }),
    [ownedReady, ownedColorPolishes, ownedFailure, nearestLoaded.value, nearestFilter, changed, fitsProduct]
  );
  const ownedGuesses = useMemo<ColoredPolish[]>(
    () => ownedColorPolishes.filter((p) => !isMeasured(p)),
    [ownedColorPolishes]
  );

  // The colors to ask about, one by one: those of the palettes while they are on screen (on a phone
  // the panel starts folded), and those a harmony is moved from to the nearest polish of the catalog.
  const palettesNeeded = !harmoniesPanelCollapsed || activeRecommendedPaletteId !== null;
  const nearestQuery = useMemo<NearestColorsQuery>(
    () => ({
      hexes: colorsToCheck({
        set: harmonyColorSet,
        sources: ownedSources,
        ownedGuesses,
        palette: palettesNeeded ? paletteAnchors : [],
        palettes: palettesNeeded ? rawPalettes : [],
        harmony: isSimilarMode ? [] : rawHarmonyColors,
      }),
      brand: brandQuery,
      finish: finishQuery,
    }),
    [
      harmonyColorSet, ownedSources, ownedGuesses, palettesNeeded, paletteAnchors, rawPalettes, isSimilarMode,
      rawHarmonyColors, brandQuery, finishQuery,
    ]
  );
  const nearestKey = nearestColorsKey(nearestQuery, nearestLoaded.value);
  const nearestFailed = nearestKey !== null && nearestFailedKey === nearestKey;
  const matchSources = useMemo<ColorMatchSources>(
    () => ({ ...ownedSources, toBuyFailed: nearestFailed }),
    [ownedSources, nearestFailed]
  );

  // Colors moved to the nearest polish of the chosen set; null until that set's polishes are in.
  const snap = useCallback(
    (hexes: readonly string[], sourceHex: string | null) =>
      snapToPolishes(hexes, sourceHex, harmonyColorSet, matchSources, ownedGuesses),
    [harmonyColorSet, matchSources, ownedGuesses]
  );
  const snappedHarmony = useMemo(
    () => (selectedHex ? snap(rawHarmonyColors, selectedHex) : []),
    [selectedHex, rawHarmonyColors, snap]
  );
  const harmonyColors = useMemo(
    () => snappedHarmony?.map((color) => color.hex) ?? rawHarmonyColors.map((hex) => hex.toUpperCase()),
    [snappedHarmony, rawHarmonyColors]
  );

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
    () => paletteAnchors.map((hex) => ({ hex, availability: colorAvailability({ hex }, matchSources) })),
    [paletteAnchors, matchSources],
  );

  const recommendedPalettes = useMemo<RecommendedPalette[]>(() => {
    const fitColors = uniqueHexes(paletteAnchors.length > 0 ? paletteAnchors : [selectedHex]);
    const seen = new Set<string>();
    const candidates: RecommendedPalette[] = [];

    for (const { id, harmony, sourceHex, slots } of rawPalettes) {
      const colors = snap(slots, sourceHex);
      const slotHexes = colors?.map((color) => color.hex) ?? slots.map((hex) => hex.toUpperCase());
      const key = `${harmony}:${slotHexes.join(",")}`;
      if (seen.has(key)) continue;
      seen.add(key);

      // Not moved to polishes yet: these are not the palette's colors, so nothing is said of them.
      const slotStatuses = colors
        ? colors.map((color) => colorAvailability(color, matchSources))
        : slots.map((): ColorAvailabilityInfo => ({ status: "checking", match: null }));
      const share = (status: ColorAvailability) =>
        slotStatuses.filter((slot) => slot.status === status).length / slotStatuses.length;
      const haveCoverage = share("have");
      const buyCoverage = share("buy");

      let sumMin = 0;
      for (const fitHex of fitColors) sumMin += nearestTarget(fitHex, slotHexes).distance;
      const fitQuality = fitColors.length > 0 ? 1 - Math.min(sumMin / fitColors.length / 0.25, 1) : 0.5;

      candidates.push({
        id,
        harmony,
        sourceHex,
        slotHexes,
        slotStatuses,
        haveCoverage,
        buyCoverage,
        unsettled: slotStatuses.find(({ status }) => status === "checking" || status === "unknown")?.status ?? null,
        fitQuality,
        score: haveCoverage * 0.7 + buyCoverage * 0.2 + fitQuality * 0.1,
      });
    }

    return candidates.sort((a, b) => {
      if (b.haveCoverage !== a.haveCoverage) return b.haveCoverage - a.haveCoverage;
      if (b.buyCoverage !== a.buyCoverage) return b.buyCoverage - a.buyCoverage;
      return b.score - a.score;
    }).slice(0, 12);
  }, [rawPalettes, paletteAnchors, selectedHex, snap, matchSources]);

  // The chosen palette, by harmony and source color, so it stays chosen while its colors move to
  // polishes. Links from before also named every color after these two.
  const activePalette = useMemo(
    () =>
      activeRecommendedPaletteId
        ? (rawPalettes.find(
            ({ id }) => activeRecommendedPaletteId === id || activeRecommendedPaletteId.startsWith(`${id}-`)
          ) ?? null)
        : null,
    [rawPalettes, activeRecommendedPaletteId],
  );
  const activePaletteColors = useMemo(
    () => (activePalette ? snap(activePalette.slots, activePalette.sourceHex) : null),
    [activePalette, snap]
  );

  // The colors shown over the list, the source included for a harmony.
  const targetColors = useMemo(() => {
    if (activePalette) return activePaletteColors?.map((color) => color.hex) ?? activePalette.slots.map((hex) => hex.toUpperCase());
    if (isSimilarMode) return activeHex ? [activeHex] : [];
    return selectedHex ? uniqueHexes([selectedHex, ...harmonyColors]) : [];
  }, [activePalette, activePaletteColors, isSimilarMode, activeHex, selectedHex, harmonyColors]);

  // The colors the list is ranked by. The same ones are asked of the API, so a nearer polish of the
  // catalog cannot be missing (#1028).
  const paletteReady = activePalette ? activePaletteColors !== null : snappedHarmony !== null;
  const rankedByKey = rankedColors({
    hoverHex: previewHex,
    selectedHex,
    focusedTargetHex,
    similarMode: isSimilarMode && !activePalette,
    paletteHexes: paletteReady ? targetColors : null,
  })?.join(",");
  const rankedBy = useMemo(() => (rankedByKey ? rankedByKey.split(",") : []), [rankedByKey]);

  // The owned collection is all here, so it is ranked here, at once; anything else is the API's list.
  const ownedOnly = resultsScope === "collection" || availabilityFilter === "owned";
  const listQuery = useMemo<NearbyQuery>(
    () => ({
      nearHex: ownedOnly ? [] : rankedBy,
      brand: brandQuery,
      finish: finishQuery,
      tone: toneQuery,
      wishlist: availabilityFilter === "wishlist",
    }),
    [ownedOnly, rankedBy, brandQuery, finishQuery, toneQuery, availabilityFilter]
  );
  const listQueryKey = nearbyQueryKey(listQuery);

  // Throttled, latest-wins loaders: answers follow a moving color (at most one request per
  // interval each), and a slow older one never replaces a newer answer or failure.
  const listLoaderRef = useRef<LatestLoader<NearbyQuery, (typeof NO_ROWS)["value"]> | null>(null);
  const nearestLoaderRef = useRef<LatestLoader<NearestColorsQuery, NearestAnswers> | null>(null);
  useEffect(() => {
    const createLoader = <P, T>(
      load: (params: P, signal: AbortSignal) => Promise<T>,
      setLoaded: Dispatch<SetStateAction<Loaded<T>>>
    ) =>
      new LatestLoader<P, T>({
        minIntervalMs: NEARBY_FETCH_MIN_INTERVAL_MS,
        load,
        // An old failure is not true of a color that is being asked for again.
        onStarted: (key) =>
          setLoaded((prev) =>
            prev.failed && !(prev.failed.retrying && prev.failed.key === key) ? { ...prev, failed: null } : prev
          ),
        onLoaded: (key, value) => setLoaded({ key, value, failed: null }),
        onFailed: (key, error) => setLoaded((prev) => ({ ...prev, failed: { key, reason: failureReason(error) } })),
      });
    const listLoader = createLoader(
      (query: NearbyQuery, signal) =>
        listPolishes(
          {
            categories: ["color"],
            nearHex: query.nearHex,
            brand: query.brand,
            finish: query.finish,
            tone: query.tone,
            ...(query.wishlist ? { status: ["wishlist" as const] } : {}),
            pageSize: NEARBY_CATALOG_PAGE_SIZE,
          },
          { signal }
        ).then(({ polishes, total }) => ({ rows: polishes, total })),
      setListLoaded
    );
    const nearestLoader = createLoader(
      (query: NearestColorsQuery, signal) =>
        getNearestColors(query, { signal }).then(({ colors }) => ({
          filter: nearestFilterKey(query),
          byHex: new Map(colors.map(({ hex, nearest }) => [hex, nearest])),
        })),
      setNearestLoaded
    );
    listLoaderRef.current = listLoader;
    nearestLoaderRef.current = nearestLoader;
    return () => {
      listLoader.dispose();
      nearestLoader.dispose();
      listLoaderRef.current = null;
      nearestLoaderRef.current = null;
    };
  }, []);
  // Nothing is asked for twice: rows already here for these colors stay.
  const listCurrent = listQueryKey !== null && listLoaded.key === listQueryKey;
  const requestList = useCallback(
    () => listLoaderRef.current?.request(listCurrent ? null : listQueryKey, listQuery),
    [listCurrent, listQueryKey, listQuery]
  );
  useEffect(() => requestList(), [requestList]);
  const requestNearest = useCallback(
    () => nearestLoaderRef.current?.request(nearestKey, nearestQuery),
    [nearestKey, nearestQuery]
  );
  useEffect(() => requestNearest(), [requestNearest]);
  const retryList = () => {
    setListLoaded((prev) => ({ ...prev, failed: prev.failed && { ...prev.failed, retrying: true } }));
    requestList();
  };
  const retryNearest = () => {
    setNearestLoaded((prev) => ({ ...prev, failed: prev.failed && { ...prev.failed, retrying: true } }));
    requestNearest();
  };

  const rankable = rankedBy.length > 0;
  const listFailure = ownedOnly
    ? ownedFailure
    : listQueryKey !== null && listLoaded.failed?.key === listQueryKey
      ? listLoaded.failed.reason
      : null;
  const listRetrying = ownedOnly ? ownedRetrying : (listLoaded.failed?.retrying ?? false);
  const nearestRetrying = nearestLoaded.failed?.retrying ?? false;
  // "The catalog" and "My polishes" move the harmony's colors to polishes. When those did not load, the
  // list is ranked by the harmony's own colors, and says so: the panel with the choice may be folded.
  const harmonySetFailure =
    harmonyColorSet === "any" || (isSimilarMode && !activePalette) || targetColors.length === 0
      ? null
      : (ownedFailure ?? (harmonyColorSet === "all" && nearestFailed ? (nearestLoaded.failed?.reason ?? null) : null));
  const retryHarmonySet = () => {
    if (ownedFailure) retryOwned();
    if (nearestFailed) retryNearest();
  };
  const harmonySetRetrying = ownedFailure ? ownedRetrying : nearestRetrying;
  const listPending = !listFailure && (ownedOnly ? !ownedReady || !rankable : !listCurrent);

  const sortedPolishes = useMemo(() => {
    if (!rankable) return [];
    const measure = (p: ColorPolish) => {
      const nearest = nearestTarget(p.colorHex, rankedBy);
      return {
        ...p,
        distance: nearest.distance,
        estimated: isEstimatedDisplayHex(p),
        matchedHarmonyHex: nearest.hex,
        matchedHarmonyIndex: nearest.index,
      };
    };
    if (!ownedOnly) {
      // In the API's order. A row taken off the wishlist on this page leaves the wishlist's list.
      return listColorPolishes
        .filter((p) => availabilityFilter !== "wishlist" || p.status === "wishlist")
        .map(measure);
    }
    // Hexes guessed from the name rank after every measured one (`compareColorSearchRank`), as they
    // do for `?nearHex=`.
    return ownedColorPolishes
      .filter(
        (p) =>
          fitsProduct(p) &&
          (toneFilter === "all" || undertone(p.colorHex) === toneFilter) &&
          availabilityFilter !== "wishlist"
      )
      .map(measure)
      .sort(compareColorSearchRank);
  }, [rankable, rankedBy, ownedOnly, listColorPolishes, ownedColorPolishes, fitsProduct, toneFilter, availabilityFilter]);

  // The selected brand stays listed even though the list is then narrowed to it.
  const brandOptions = useMemo(
    () =>
      buildBrandOptions([
        ...ownedColorPolishes,
        ...listColorPolishes,
        ...[...nearestLoaded.value.byHex.values()].filter((match) => match !== null),
        ...(brandFilter !== "all" ? [{ brand: brandFilter }] : []),
      ]),
    [ownedColorPolishes, listColorPolishes, nearestLoaded.value, brandFilter]
  );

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
    setActiveRecommendedPaletteId(null);
    // Clear focus/lock on new wheel selection
    setLockedTarget(null);
    setFocusedTargetHex(null);
  }, [setLockedTarget]);

  const handleExternalColorSelect = useCallback((hex: string) => {
    const hsl = hexToHsl(hex);
    setSelectedHsl(hsl);
    setLightness(hsl.l);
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
        setAnchorFeedback(`${colorWords(canonical)} is already in your palette`);
        return prev;
      }
      setAnchorFeedback(`Added ${colorWords(canonical)}`);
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
        setAnchorFeedback(`${colorWords(hex)} is not in your palette`);
        return prev;
      }
      setAnchorFeedback(`Removed ${colorWords(hex)}`);
      return next;
    });
  }, [focusedTargetHex, selectedHex]);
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

  const upsertPolish = useCallback((next: Polish) => {
    setChanged((prev) => new Map(prev).set(next.id, next));
  }, []);

  useEffect(() => onPolishChanged(upsertPolish), [upsertPolish]);

  /** Polishes with a change on its way: their stepper waits for it. */
  const [savingIds, setSavingIds] = useState<ReadonlySet<string>>(() => new Set());
  const isSaving = useCallback((polishId: string) => savingIds.has(polishId), [savingIds]);

  // Optimistic inventory update (rolled back on failure). `changeOf` is asked again about the polish as
  // it is now, which may not be what this list shows (#1016).
  const applyInventoryChange = useCallback(
    (
      original: Polish,
      changeOf: (polish: Polish) => Pick<PolishUpdateRequest, "quantity" | "status">,
      onSaved?: () => void
    ) => {
      upsertPolish(applyInventoryPatch(original, changeOf(original)));
      setSavingIds((prev) => new Set(prev).add(original.id));

      changeFreshPolish(original, (current) => ({ method: "update", body: changeOf(current) }))
        .then((updated) => {
          upsertPolish(updated);
          if (isOwnedPolish(original) && updated.status === "archived") {
            showArchivedToast({ polish: updated, onUpdated: upsertPolish });
          }
          onSaved?.();
        })
        .catch((err: unknown) => {
          if (err instanceof PolishChangedError) {
            upsertPolish(err.current);
            const { title, description } = changedElsewhereMessage(err.current);
            toast(title, { description });
            return;
          }
          upsertPolish(original);
          toast.error(`Couldn’t update ${original.brand} ${original.name}`);
        })
        .finally(() =>
          setSavingIds((prev) => {
            const next = new Set(prev);
            next.delete(original.id);
            return next;
          })
        );
    },
    [upsertPolish]
  );

  const handleQuantityChange = useCallback(
    (polishId: string, delta: number) => {
      const original = [...ownedPolishes, ...listRows].find((p) => p.id === polishId);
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
              applyInventoryChange(original, wishlistInsteadUpdate, () =>
                toast.success("Added to wishlist", {
                  description: `${original.brand} ${original.name} is on your wishlist.`,
                })
              );
              return;
            }
            applyInventoryChange(original, (polish) => quantityChangeUpdate(polish, delta));
          },
        });
        return;
      }

      applyInventoryChange(original, (polish) => quantityChangeUpdate(polish, delta));
    },
    [ownedPolishes, listRows, guardAdd, applyInventoryChange]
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
    setHarmonyType(candidate.harmony);
    setSelectedHsl(sourceHsl);
    setLightness(sourceHsl.l);
    setAnchorFeedback(`The list now shows polishes for this ${harmonyLabel} palette`);
  }, [harmonyLabelByValue, setLockedTarget]);

  // The closest measured polish: named under the wheel on phones, where the list is below the screen.
  const closest = sortedPolishes[0];
  const closestSaid = listFailure && !listRetrying
    ? "The closest polishes didn’t load"
    : listPending || listRetrying
      ? "Looking for the closest polish…"
      : null;
  const farMessage = listPending || listFailure ? null : closestMessage(closest, rankedBy, ownedOnly ? "collection" : "all");

  // One failure can have a notice in each card; it is announced once, by the list's if there is one.
  // Without a color there is no list, and no notice of it.
  const listNoticeSaysOwned =
    ownedFailure !== null && targetColors.length > 0 && (listFailure ? ownedOnly : harmonySetFailure !== null);
  const listNoticeSaysNearest = !listFailure && !ownedFailure && harmonySetFailure !== null;
  const panelNoticeQuiet = ownedFailure ? listNoticeSaysOwned : listNoticeSaysNearest;

  // Try again goes away with its notice once it worked: the focus then goes to the card it was in.
  const retriedCardRef = useRef<HTMLElement | null>(null);
  const rememberCard = () => {
    retriedCardRef.current = document.activeElement?.closest<HTMLElement>("[data-slot=card]") ?? null;
  };
  useEffect(() => {
    const card = retriedCardRef.current;
    if (!card || ownedRetrying || listLoaded.failed?.retrying || nearestLoaded.failed?.retrying) return;
    retriedCardRef.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    card.tabIndex = -1;
    card.focus({ preventScroll: true });
  }, [ownedRetrying, listLoaded.failed, nearestLoaded.failed]);

  const nearestFiltered = brandFilter !== "all" || finishFilter !== "all";
  const filterCount = [toneFilter, brandFilter, finishFilter, availabilityFilter].filter((v) => v !== "all").length;
  const clearFilters = () => {
    setToneFilter("all");
    setBrandFilter("all");
    setFinishFilter("all");
    setAvailabilityFilter("all");
  };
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
                  {selectedHex ? <>Showing {describeHexColor(selectedHex)} <span className="font-mono">{selectedHex}</span>.</> : "No color picked yet."}
                </p>
              </CardContent>
            ) : (
              <CardContent className="space-y-4 px-4 sm:px-6">
                <div className="mx-auto flex w-fit items-center gap-2 sm:gap-4" onMouseLeave={handleMouseLeaveWheel}>
                  <div>
                    <div>
                      <div className="p-1 sm:p-2">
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

                  <div className="flex h-[292px] flex-col items-center justify-between rounded-xl border bg-muted/35 px-2 py-3 pointer-coarse:px-1">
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
                          setLightness(parseFloat(e.target.value));
                        }}
                        className="h-[200px] w-8 accent-primary pointer-coarse:w-11"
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

                {activeHex && (closest || closestSaid) && (
                  <Button
                    type="button"
                    variant="secondary"
                    className="w-full justify-start xl:hidden"
                    onClick={() => resultsRef.current?.scrollIntoView()}
                  >
                    {closestSaid ? (
                      <span className="min-w-0 truncate font-medium">{closestSaid}</span>
                    ) : (
                      <>
                        <PolishSwatch polish={closest} size="sm" decorative />
                        <span className="min-w-0 truncate">
                          {isSimilarMode ? "Closest" : "Best match"}: {closest.name}
                          <SwatchWords polish={closest} />
                        </span>
                      </>
                    )}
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
                    {selectedHex ? (
                      <span>
                        <span className="inline-block first-letter:uppercase">{describeHexColor(selectedHex)}</span>{" "}
                        <span className="font-mono text-muted-foreground">{selectedHex}</span>
                      </span>
                    ) : (
                      <span className="text-muted-foreground">No color yet</span>
                    )}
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
                {wheelMode === "snap" && ownedFailure && (
                  <RetryNotice
                    message={`Your colors didn’t load, so the wheel can’t show them. ${ownedFailure}`}
                    onRetry={() => {
                      rememberCard();
                      retryOwned();
                    }}
                    busy={ownedRetrying}
                    quiet={listNoticeSaysOwned || !harmoniesPanelCollapsed}
                  />
                )}
                <ColorIdeaLinks hex={selectedHex} />
              </CardContent>
            )}
          </Card>

          <Card className="relative gap-3 overflow-hidden py-4 sm:py-6">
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

              {(ownedFailure || nearestFailed) && (
                <RetryNotice
                  message={`${
                    ownedFailure
                      ? "Your collection didn’t load, so we can’t say which colors you have."
                      : "We couldn’t check which colors you can buy."
                  }${harmonyColorSet === "any" ? "" : " Until then, palettes use any color."} ${ownedFailure ?? nearestLoaded.failed?.reason ?? ""}`}
                  onRetry={() => {
                    rememberCard();
                    retryHarmonySet();
                  }}
                  busy={harmonySetRetrying}
                  quiet={panelNoticeQuiet}
                />
              )}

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
                  <div className="flex min-h-11 min-w-0 flex-1 flex-wrap overflow-hidden rounded-md border">
                    {wantedColorStatuses.length === 0 ? (
                      <p className="self-center px-3 py-1.5 text-xs text-muted-foreground">
                        Add the colors you want to combine.
                      </p>
                    ) : (
                      wantedColorStatuses.map(({ hex, availability }) => {
                        const label = availabilityLabel(hex, availability, nearestFiltered);
                        return (
                        <button
                          key={hex}
                          type="button"
                          className={`relative min-h-11 flex-1 transition-all duration-150 pointer-coarse:min-w-11 ${
                            focusedTargetHex === hex
                              ? "z-10 scale-[1.06] ring-2 ring-brand-purple/75 ring-offset-1 ring-offset-background"
                              : "hover:opacity-90 hover:scale-[1.01]"
                          }`}
                          style={{ backgroundColor: hex }}
                          title={label}
                          aria-label={label}
                          onMouseEnter={() => handleSwatchHover(hex)}
                          onMouseLeave={handleSwatchLeave}
                            onClick={() => {
                              handleSwatchClick(hex);
                              handleExternalColorSelect(hex);
                          }}
                        >
                          {focusedTargetHex === hex && (
                            <span className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full border border-white bg-brand-purple" />
                          )}
                          <span className="absolute inset-0 flex items-center justify-center">
                            <AvailabilityIcon status={availability.status} hex={hex} />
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
                          className={`cursor-pointer rounded-lg border bg-card p-2 transition-colors ${
                            activePalette?.id === candidate.id
                              ? "border-primary ring-2 ring-primary/35"
                              : "hover:border-foreground/50"
                          }`}
                          onClick={() => handleApplyRecommendedPalette(candidate)}
                        >
                          {/* A button for the keyboard; its click is handled by the card around it. */}
                          <button
                            type="button"
                            aria-pressed={activePalette?.id === candidate.id}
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
                              {candidate.unsettled
                                ? candidate.unsettled === "checking"
                                  ? "Checking…"
                                  : "Couldn’t check"
                                : `Have ${(candidate.haveCoverage * 100).toFixed(0)}%, buy ${(candidate.buyCoverage * 100).toFixed(0)}%`}
                            </span>
                          </button>
                          <div className="flex h-10 overflow-hidden rounded-md border pointer-coarse:h-[46px]">
                            {candidate.slotHexes.map((hex, index) => {
                              const availability = candidate.slotStatuses[index];
                              const label = availabilityLabel(hex, availability, nearestFiltered);
                              return (
                                <button
                                  key={`${candidate.id}-${hex}-${index}`}
                                  type="button"
                                  className={`relative flex-1 transition-all duration-150 ${
                                    focusedTargetHex === hex
                                      ? "z-10 scale-[1.06] ring-2 ring-brand-purple/75 ring-offset-1 ring-offset-background"
                                      : "hover:opacity-90 hover:scale-[1.01]"
                                  }`}
                                  style={{ backgroundColor: hex }}
                                  title={label}
                                  aria-label={label}
                                  onMouseEnter={() => handleSwatchHover(hex)}
                                  onMouseLeave={handleSwatchLeave}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    handleApplyRecommendedPalette(candidate, hex);
                                  }}
                                >
                                  {focusedTargetHex === hex && (
                                    <span className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full border border-white bg-brand-purple" />
                                  )}
                                  <span className="absolute inset-0 flex items-center justify-center">
                                    <AvailabilityIcon status={availability.status} hex={hex} />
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
          <CardHeader>
            <CardTitle>{isSimilarMode ? "Closest polishes" : "Polishes for this harmony"}</CardTitle>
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
                  className="pointer-coarse:min-w-11"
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
                  onClick={clearFilters}
                >
                  Clear filters
                </Button>
              )}
              </div>
            </div>

            {/* Always here, so that what is written into it later is announced. */}
            <p
              aria-live="polite"
              className={`flex items-center gap-1.5 text-xs text-muted-foreground ${
                sortedPolishes.length > 0 && !listFailure ? "min-h-4" : "empty:absolute"
              }`}
            >
              {listPending && !ownedOnly && sortedPolishes.length > 0 ? (
                <>
                  <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                  Looking for the closest polishes…
                </>
              ) : (
                farMessage
              )}
            </p>
            {!listFailure && harmonySetFailure && (
              <RetryNotice
                message={`${
                  ownedFailure ? "Your collection didn’t load" : "The catalog’s nearest colors didn’t load"
                }, so this list goes by the harmony’s own colors. ${harmonySetFailure}`}
                onRetry={() => {
                  rememberCard();
                  retryHarmonySet();
                }}
                busy={harmonySetRetrying}
              />
            )}
            {targetColors.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Tap a color on the wheel. The polishes closest to it show up here.
              </p>
            ) : listFailure ? (
              <RetryNotice
                message={`${ownedOnly ? "Your collection didn’t load." : "The polishes for this color didn’t load."} ${listFailure}`}
                onRetry={() => {
                  rememberCard();
                  (ownedOnly ? retryOwned : retryList)();
                }}
                busy={listRetrying}
              />
            ) : listPending && (ownedOnly || sortedPolishes.length === 0) ? (
              <BrandSpinner label={ownedOnly && !ownedReady ? "Loading your collection…" : "Looking for the closest polishes…"} />
            ) : sortedPolishes.length === 0 ? (
              <div className="flex flex-col items-center gap-3 py-8 text-center">
                <p className="text-sm text-muted-foreground">
                  {filterCount > 0
                    ? "Nothing fits these filters."
                    : ownedOnly
                      ? "No polish in your collection has a color yet."
                      : "No polish in the catalog has a color yet."}
                </p>
                {filterCount > 0 ? (
                  <Button type="button" size="sm" variant="outline" onClick={clearFilters}>
                    Show without filters
                  </Button>
                ) : ownedOnly ? (
                  <Button type="button" size="sm" variant="outline" onClick={() => setResultsScope("all")}>
                    Show all polishes
                  </Button>
                ) : null}
              </div>
            ) : (
              <ColorSearchResults
                polishes={sortedPolishes}
                countLabel={ownedOnly ? undefined : "Closest first"}
                endLabel={
                  !ownedOnly && listLoaded.value.total > listLoaded.value.rows.length
                    ? `These are the ${listLoaded.value.rows.length} closest.`
                    : undefined
                }
                provisional={listPending}
                harmonyColors={targetColors}
                showMatchDots={!isSimilarMode}
                finishTypes={finishTypes}
                focusedTargetHex={focusedTargetHex}
                onQuantityChange={handleQuantityChange}
                isAddPending={isAddPending}
                isSaving={isSaving}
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
