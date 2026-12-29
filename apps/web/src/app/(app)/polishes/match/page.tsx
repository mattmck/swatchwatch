"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  COLOR_FAMILY_LABELS,
  type ColorMatchGroup,
  type MatchScope,
  type Polish,
  type PolishImageMatchResponse,
  type PolishMatch,
} from "swatchwatch-shared";
import { ImageUp, Palette, SlidersHorizontal, X } from "lucide-react";
import { toast } from "sonner";
import { getPolishDupes, matchPolishesToImage } from "@/lib/api";
import { showAddedToast } from "@/lib/added-toast";
import { PRIMARY_ADD_POLISH_OPTION } from "@/lib/add-polish-options";
import type { DownscaledImage } from "@/lib/image-downscale";
import { cropDownscaledImage } from "@/lib/image-crop";
import { changeFreshPolish, notWrittenMessage, offWishlistMessage, PolishChangedError } from "@/lib/fresh-row";
import { DEFAULT_REGION, type ImageRegion } from "@/lib/image-region";
import { prepareMatchPhoto } from "@/lib/match-photo";
import { isApiUnreachable, loadErrorMessage } from "@/lib/offline";
import { onPolishChanged } from "@/lib/polish-changes";
import {
  activeColorGroups,
  activePaletteColors,
  confidenceCounts,
  DEFAULT_PALETTE_SELECTION,
  findPolishInResponse,
  hiddenByDefaultCount,
  MATCH_SCOPE_OPTIONS,
  matchEmptyReason,
  rankFlatMatches,
  replacePolishInResponse,
  shareResponsePolishes,
  togglePaletteColor,
  type PaletteSelection,
} from "@/lib/photo-match";
import {
  buildPhotoMatchQueryString,
  hasMatchFilters,
  matchPlaceId,
  matchRequestKey,
  parsePhotoMatchState,
  photoColorSearchHref,
  photoMatchHref,
  toMatchRequestOptions,
  type MatchView,
  type PhotoMatchUrlState,
} from "@/lib/photo-match-url";
import {
  clearPhotoMatchSession,
  forgetOtherPhotoMatchResponses,
  forgetPhotoMatchResponses,
  getPhotoMatchSession,
  rememberPhotoMatchResponse,
  startPhotoMatchSession,
} from "@/lib/photo-match-session";
import {
  applyInventoryPatch,
  collectionActionRequest,
  optimisticPolish,
  statusChangeEvent,
  type CollectionAction,
  type CollectionActionRequest,
} from "@/lib/collection-actions";
import { isOwnedPolish, quantityChangeUpdate } from "@/lib/inventory-status";
import { shadeGuardKey, type AddGuardIntent } from "@/lib/add-guard";
import { buildFinishOptions, type FinishTypeLike } from "@/lib/finish-options";
import {
  trackMatchImageProcessed,
  trackMatchResultAction,
  trackOnboardingStepClicked,
  type MatchImageTrigger,
  type MatchResultAction,
} from "@/lib/metrics-events";
import { trackEvent } from "@/lib/telemetry";
import { useAddGuard } from "@/hooks/use-add-guard";
import { useReferenceData } from "@/hooks/use-reference-data";
import { AddGuardDialog } from "@/components/add-guard-dialog";
import { showArchivedToast } from "@/components/archived-toast";
import { BrandSpinner } from "@/components/brand-spinner";
import { ColorDot } from "@/components/color-dot";
import { ColorFamilyChips } from "@/components/color-family-chips";
import { CollectionQuickActions, type QuickActionSource } from "@/components/collection-quick-actions";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { useOwnedCount } from "@/hooks/use-owned-count";
import { ViewSwitch } from "@/components/view-switch";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AreaControls,
  ConfidenceLegend,
  ExtractedPalette,
  ImageDropZone,
  MatchEmptyState,
  MatchProgress,
  MatchResultsList,
  PhotoPreview,
  type ImageSource,
} from "./match-components";
import { colorName, formatFraction, matchErrorMessage, matchStatus, matchSummary, nameColors } from "./match-utils";

/** Palette and result sizes asked of the API: 8 colors so hiding background/skin still leaves enough. */
const MATCH_REQUEST = { maxColors: 8, perColorLimit: 8, limit: 20 } as const;
/** Rows in the flat "All matches" view. */
const FLAT_LIMIT = 20;
/** Rows shown per color before "Show more". */
const GROUP_PREVIEW = 3;

const SCOPE_TITLES: Record<MatchScope, string> = {
  owned: "Matches in your collection",
  wishlist: "Matches on your wishlist",
  catalog: "Matches in the catalog",
};

/** A text button inside a sentence or list: small to look at, 44 px to touch. */
const INLINE_BUTTON_CLASS =
  "inline-flex items-center font-medium text-primary underline decoration-primary/40 underline-offset-4 hover:decoration-primary pointer-coarse:min-h-11";

/** The PUT response carries no `buyUrl` and may omit the swatch; keep what the row had. */
function keepRowExtras(updated: Polish, previous: Polish): Polish {
  return {
    ...updated,
    swatchImageUrl: updated.swatchImageUrl ?? previous.swatchImageUrl,
    buyUrl: updated.buyUrl ?? previous.buyUrl,
  };
}

function resultActionFor(action: CollectionAction): MatchResultAction {
  if (action.kind === "remove-from-wishlist") return "remove_wishlist";
  if (action.kind === "set-tried") return "tried";
  if (action.status === "wishlist") return "wishlist";
  if (action.status === "owned") return "own";
  return "status";
}

/**
 * Photo → polish matching (#105, #989). The user picks, drops, or shoots a photo (optionally
 * picking one area of it); it is downscaled in the browser and sent to `POST /api/polishes/match-image`.
 * The page shows the extracted palette (background and skin colors hidden by default, every chip
 * tappable), the top matches per color or as one ranked list, and lets the user wishlist or own a
 * match on the spot. Scope, finish and color family filters run on the server; palette and view
 * choices are client-side. Everything but the photo lives in the URL (`lib/photo-match-url.ts`),
 * and the photo stays in memory (`lib/photo-match-session.ts`) so Back restores the page.
 */
export default function PolishImageMatchPage() {
  return (
    <Suspense fallback={<BrandSpinner label="Loading…" />}>
      <PolishImageMatchContent />
    </Suspense>
  );
}

function PolishImageMatchContent() {
  const searchParams = useSearchParams();
  const searchParamsString = searchParams.toString();

  // ── URL state ──────────────────────────────────────────────────────────────
  const [urlState, setUrlState] = useState<PhotoMatchUrlState>(() => parsePhotoMatchState(searchParams));
  const urlQuery = buildPhotoMatchQueryString(urlState);
  // Latest state for callbacks and effects (synced first, before the effects below read it).
  const urlQueryRef = useRef(urlQuery);
  const urlStateRef = useRef(urlState);
  useEffect(() => {
    urlQueryRef.current = urlQuery;
    urlStateRef.current = urlState;
  }, [urlQuery, urlState]);

  useEffect(() => {
    const current = buildPhotoMatchQueryString(parsePhotoMatchState(new URLSearchParams(window.location.search)));
    if (current === urlQuery) return;
    // Next keeps `useSearchParams` and Back in step with the History API, and no page data is
    // fetched. Only the query changes: the static export needs the path's trailing slash for a reload.
    window.history.replaceState(null, "", urlQuery ? `?${urlQuery}` : window.location.pathname);
  }, [urlQuery]);

  // Back/forward within the page (or a link to it with other params): adopt the URL. The address
  // bar is read, not `searchParams`, which can still be one quick tap behind it.
  useEffect(() => {
    const parsed = parsePhotoMatchState(new URLSearchParams(window.location.search));
    if (buildPhotoMatchQueryString(parsed) !== urlQueryRef.current) setUrlState(parsed);
  }, [searchParamsString]);

  const setScope = (scope: MatchScope) => setUrlState((prev) => ({ ...prev, scope }));
  const setFinish = (finish: string) => setUrlState((prev) => ({ ...prev, finish }));
  const setFamilies = (families: PhotoMatchUrlState["families"]) => setUrlState((prev) => ({ ...prev, families }));
  const setView = (view: MatchView) => setUrlState((prev) => ({ ...prev, view }));
  const setPalette = useCallback(
    (update: (prev: PaletteSelection) => PaletteSelection) =>
      setUrlState((prev) => ({ ...prev, palette: update(prev.palette) })),
    []
  );

  // ── Photo + results (restored from the in-memory session on Back) ──────────
  const requestKey = matchRequestKey(urlState);
  const [restored] = useState(() => getPhotoMatchSession());
  const [image, setImage] = useState<DownscaledImage | null>(restored?.image ?? null);
  const [fullImage, setFullImage] = useState<DownscaledImage | null>(restored?.fullImage ?? null);
  /** The box while an area is being picked, and the last one that was matched. */
  const [region, setRegion] = useState<ImageRegion | null>(null);
  const [matchedRegion, setMatchedRegion] = useState<ImageRegion | null>(restored?.region ?? null);
  const [result, setResult] = useState<{ key: string; response: PolishImageMatchResponse } | null>(() => {
    const cached = restored?.responses.get(requestKey);
    return cached ? { key: requestKey, response: cached } : null;
  });
  /**
   * The result is from before the user left the page, where the inventory may have changed: it is
   * shown while the match is asked for again, and its actions wait for the answer (#989).
   */
  const [stale, setStale] = useState(result !== null);
  useEffect(forgetPhotoMatchResponses, []);
  /** A failed match belongs to its photo and filters, so it never covers another result (#989). */
  const [failure, setFailure] = useState<{ key: string; image: DownscaledImage; message: string } | null>(null);
  /** The chosen file could not be read; the photo and results on screen stay as they are. */
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  // "My collection" matching needs owned polishes: with none, say so before the user uploads a photo.
  const ownedCount = useOwnedCount();
  const requestIdRef = useRef(0);
  const photoIdRef = useRef(0);
  const resultsRef = useRef<HTMLDivElement>(null);
  /** The matches themselves, below the filters and the palette: where the line under the photo leads. */
  const listRef = useRef<HTMLDivElement>(null);
  /** The line under the photo; hidden where the results are beside the photo. */
  const progressRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<MatchImageTrigger>("filters");

  /** Polishes changed, here or from a toast, while a match is on its way, whose answer may be from before that. */
  const changedRef = useRef(new Map<string, Polish>());

  /** `trigger` is null when a result from before is only brought up to date (nothing to report). */
  const runMatch = useCallback(async (prepared: DownscaledImage, trigger: MatchImageTrigger | null) => {
    const state = urlStateRef.current;
    const key = matchRequestKey(state);
    const requestId = ++requestIdRef.current;

    const report = (response: PolishImageMatchResponse, cached: boolean, durationMs?: number) => {
      if (!trigger) return;
      const active = activePaletteColors(response.extractedColors, state.palette);
      const flat = rankFlatMatches(response.colorMatches, active, FLAT_LIMIT);
      const counts = confidenceCounts(flat);
      trackMatchImageProcessed({
        trigger,
        scope: state.scope,
        finishFiltered: state.finish !== "all",
        familyFilterCount: state.families.length,
        extractedColorCount: response.extractedColors.length,
        hiddenColorCount: hiddenByDefaultCount(response.extractedColors, state.palette),
        candidateCount: response.candidateCount,
        matchCount: flat.length,
        highCount: counts.high,
        mediumCount: counts.medium,
        durationMs,
        cached,
      });
    };

    const session = getPhotoMatchSession();
    const cached = session?.image === prepared ? session.responses.get(key) : undefined;
    if (cached) {
      setResult({ key, response: cached });
      setStale(false);
      setFailure(null);
      report(cached, true);
      return;
    }

    setFailure(null);
    const started = performance.now();
    changedRef.current.clear();
    try {
      const raw = await matchPolishesToImage(prepared.dataUrl, { ...MATCH_REQUEST, ...toMatchRequestOptions(state) });
      if (requestId !== requestIdRef.current) return;
      let response = shareResponsePolishes(raw);
      for (const changed of changedRef.current.values()) {
        const row = findPolishInResponse(response, changed.id);
        // Unless the answer is the newer of the two: changed again in another tab.
        if (row && changed.updatedAt >= row.updatedAt) response = replacePolishInResponse(response, changed.id, keepRowExtras(changed, row));
      }
      rememberPhotoMatchResponse(prepared, key, response);
      setResult({ key, response });
      setStale(false);
      report(response, false, performance.now() - started);
    } catch (err: unknown) {
      if (requestId !== requestIdRef.current) return;
      setFailure({ key, image: prepared, message: matchErrorMessage(err) });
    }
  }, []);

  // Match whenever the photo or a server-side filter changes and there is no result for it yet.
  const resultKey = result?.key ?? null;
  useEffect(() => {
    if (!image) return;
    const shown = resultKey === requestKey;
    if (shown && !stale) {
      // Back on filters that have a result: an answer still on its way for others is not wanted.
      requestIdRef.current += 1;
      return;
    }
    const trigger = triggerRef.current;
    triggerRef.current = "filters";
    void runMatch(image, shown ? null : trigger);
  }, [image, requestKey, resultKey, stale, runMatch]);

  const showPhoto = useCallback(
    (prepared: DownscaledImage, full: DownscaledImage | null, trigger: MatchImageTrigger, area: ImageRegion | null) => {
      startPhotoMatchSession(prepared, full, area);
      triggerRef.current = trigger;
      setRegion(null);
      setMatchedRegion(area);
      setPhotoError(null);
      setFailure(null);
      setResult(null);
      setStale(false);
      setFullImage(full);
      setImage(prepared);
      // Dropped / kept chips describe the previous palette.
      setPalette((prev) => ({ ...DEFAULT_PALETTE_SELECTION, showAll: prev.showAll }));
    },
    [setPalette]
  );

  // A new photo or area: keep what its match is doing in view, and the focus with it, for the button
  // that started it is gone (#1016).
  const seenImageRef = useRef(image);
  const areaMatchedRef = useRef(false);
  /** The photo on screen is new, and has no height until it is decoded: it is scrolled to again then. */
  const isNewPhotoRef = useRef(false);
  const matchTarget = () => {
    const line = progressRef.current;
    return line && line.offsetParent !== null ? line : resultsRef.current;
  };
  useEffect(() => {
    if (image === seenImageRef.current) return;
    seenImageRef.current = image;
    const target = matchTarget();
    if (!image || !target) return;
    isNewPhotoRef.current = true;
    const focused = document.activeElement;
    if (areaMatchedRef.current || !focused || focused === document.body) target.focus({ preventScroll: true });
    areaMatchedRef.current = false;
    target.scrollIntoView({ block: "nearest" });
  }, [image]);

  const handlePhotoShown = useCallback(() => {
    if (isNewPhotoRef.current) matchTarget()?.scrollIntoView({ block: "nearest" });
    isNewPhotoRef.current = false;
  }, []);

  const goToList = useCallback(() => {
    const target = listRef.current ?? resultsRef.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "start" });
  }, []);

  const handleFile = useCallback(
    async (file: File, source: ImageSource) => {
      const photoId = ++photoIdRef.current;
      setPreparing(true);
      setPhotoError(null);
      try {
        const prepared = await prepareMatchPhoto(file);
        if (photoId === photoIdRef.current) showPhoto(prepared, null, source, null);
      } catch (err: unknown) {
        if (photoId === photoIdRef.current) {
          setPhotoError(err instanceof Error ? err.message : "This photo couldn’t be read. Try another one.");
        }
      } finally {
        if (photoId === photoIdRef.current) setPreparing(false);
      }
    },
    [showPhoto]
  );

  const handleMatchRegion = useCallback(async () => {
    const whole = fullImage ?? image;
    if (!whole || !region) return;
    try {
      const crop = await cropDownscaledImage(whole, region);
      areaMatchedRef.current = true;
      showPhoto(crop, whole, "region", region);
    } catch {
      toast.error("That area couldn’t be matched. Try a larger one.");
    }
  }, [image, region, fullImage, showPhoto]);

  const handleUseWholePhoto = useCallback(() => {
    if (fullImage) showPhoto(fullImage, null, "region", null);
  }, [fullImage, showPhoto]);

  const reset = useCallback(() => {
    requestIdRef.current += 1;
    photoIdRef.current += 1;
    clearPhotoMatchSession();
    setImage(null);
    setFullImage(null);
    setRegion(null);
    setMatchedRegion(null);
    setResult(null);
    setStale(false);
    setFailure(null);
    setPhotoError(null);
    setPreparing(false);
    setPalette(() => DEFAULT_PALETTE_SELECTION);
  }, [setPalette]);

  // ── Derived view ───────────────────────────────────────────────────────────
  const response = result?.key === requestKey ? result.response : null;
  const failed = failure?.key === requestKey && failure.image === image ? failure.message : null;
  const palette = useMemo(() => response?.extractedColors ?? [], [response]);
  const active = useMemo(() => activePaletteColors(palette, urlState.palette), [palette, urlState.palette]);
  const groups = useMemo(
    () => (response ? activeColorGroups(response.colorMatches, active) : []),
    [response, active]
  );
  const flat = useMemo(
    () => (response ? rankFlatMatches(response.colorMatches, active, FLAT_LIMIT) : []),
    [response, active]
  );
  const names = useMemo(() => nameColors(palette.map((color) => color.hex)), [palette]);
  const hiddenCount = hiddenByDefaultCount(palette, urlState.palette);
  const anyDefaultHidden = useMemo(
    () => hiddenByDefaultCount(palette, { ...urlState.palette, showAll: false, keep: [] }) > 0,
    [palette, urlState.palette]
  );

  // ── Row actions (optimistic, with the add guard) ───────────────────────────
  const responseRef = useRef(response);
  useEffect(() => {
    responseRef.current = response;
  }, [response]);
  const [pendingById, setPendingById] = useState<Record<string, boolean>>({});
  const { guardAdd, active: activeGuard, choose: chooseGuard, isChecking } = useAddGuard();
  const { finishTypes } = useReferenceData();
  const finishOptions = useMemo(() => buildFinishOptions(finishTypes), [finishTypes]);

  const applyResponse = useCallback((update: (prev: PolishImageMatchResponse) => PolishImageMatchResponse) => {
    setResult((prev) => {
      if (!prev) return prev;
      const next = update(prev.response);
      if (next === prev.response) return prev;
      const session = getPhotoMatchSession();
      if (session) {
        rememberPhotoMatchResponse(session.image, prev.key, next);
        forgetOtherPhotoMatchResponses(prev.key);
      }
      return { key: prev.key, response: next };
    });
  }, []);

  const sendUpdate = useCallback(
    (
      original: Polish,
      optimistic: Polish,
      request: (current: Polish) => CollectionActionRequest | null,
      onSuccess?: (updated: Polish) => void
    ) => {
      const id = original.id;
      applyResponse((prev) => replacePolishInResponse(prev, id, optimistic, original));
      setPendingById((prev) => ({ ...prev, [id]: true }));
      changeFreshPolish(original, request)
        .then((updated) => {
          const server = keepRowExtras(updated, original);
          changedRef.current.set(id, server);
          // Whatever the row shows by now, a toast's update included: this is what was written last.
          applyResponse((prev) => replacePolishInResponse(prev, id, server));
          onSuccess?.(server);
        })
        .catch((err: unknown) => {
          if (err instanceof PolishChangedError) {
            const now = keepRowExtras(err.current, original);
            changedRef.current.set(id, now);
            applyResponse((prev) => replacePolishInResponse(prev, id, now));
            const { title, description } = notWrittenMessage(err);
            toast(title, { description });
            return;
          }
          applyResponse((prev) => replacePolishInResponse(prev, id, original, optimistic));
          toast.error(`${original.brand} ${original.name} wasn’t changed`, {
            description: isApiUnreachable(err) ? loadErrorMessage(err, "") : "Try again in a moment.",
          });
        })
        .finally(() =>
          setPendingById((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          })
        );
    },
    [applyResponse]
  );

  /** A toast's own button (Undo, an archive reason) changed the polish. */
  const onToastUpdate = useCallback(
    (updated: Polish) => {
      changedRef.current.set(updated.id, updated);
      // The list on screen may be another one by now; those kept from before show the polish as it was.
      forgetOtherPhotoMatchResponses(matchRequestKey(urlStateRef.current));
      applyResponse((prev) => {
        const current = findPolishInResponse(prev, updated.id);
        return current ? replacePolishInResponse(prev, updated.id, keepRowExtras(updated, current)) : prev;
      });
    },
    [applyResponse]
  );
  // Undo of an add, also one made on an earlier visit to this page.
  useEffect(() => onPolishChanged(onToastUpdate), [onToastUpdate]);

  const runAction = useCallback(
    (original: Polish, action: CollectionAction, source: QuickActionSource) => {
      if (!collectionActionRequest(original, action)) return;
      const optimistic = optimisticPolish(original, action);
      // What Undo puts back: the polish as it was just before the write, not as this row showed it.
      let before = original;
      sendUpdate(
        original,
        optimistic,
        (current) => {
          before = current;
          return collectionActionRequest(current, action);
        },
        (updated) => {
          if (action.kind === "set-tried") {
            trackEvent("collection.tried_changed", { tried: action.date !== null, via: source });
            return;
          }
          // Kept on the wishlist after all: the question before notes and photos go was answered "no".
          if (updated.status === original.status) return;
          trackEvent("collection.status_changed", statusChangeEvent(original.status, updated.status ?? null, source));
          if (action.kind === "set-status" && action.status === "wishlist") {
            toast.success("Added to wishlist", { description: `${original.brand} ${original.name} is on your wishlist.` });
          } else if (action.kind === "set-status" && action.status === "owned") {
            showAddedToast(before, updated);
          } else if (action.kind === "remove-from-wishlist") {
            // Back where it was before the ♡, or on no list.
            const { title, description } = offWishlistMessage(updated) ?? {
              title: "Removed from wishlist",
              description: `${original.brand} ${original.name}`,
            };
            toast.success(title, { description });
          } else if (isOwnedPolish(original) && updated.status === "archived") {
            showArchivedToast({ polish: updated, onUpdated: onToastUpdate });
          }
        }
      );
    },
    [sendUpdate, onToastUpdate]
  );

  const handleAction = useCallback(
    (match: PolishMatch, rank: number, action: CollectionAction, source: QuickActionSource) => {
      const current = responseRef.current;
      const original = current ? findPolishInResponse(current, match.polish.id) : null;
      if (!original || pendingById[original.id]) return;

      const state = urlStateRef.current;
      trackMatchResultAction({
        action: resultActionFor(action),
        scope: state.scope,
        view: state.view,
        confidence: match.confidence,
        rank,
        fromStatus: original.status,
      });

      // Add guard (#266): "Add" / "♡ wishlist" on a shade the user does not own yet shows its
      // owned near-dupes first, exactly as on /polishes.
      const intent: AddGuardIntent | null =
        action.kind === "set-status" && !isOwnedPolish(original) && action.status !== original.status
          ? action.status === "owned"
            ? "own"
            : action.status === "wishlist"
              ? "wishlist"
              : null
          : null;
      if (!intent) {
        runAction(original, action, source);
        return;
      }
      void guardAdd({
        guardKey: shadeGuardKey(original.id),
        shadeLabel: `${original.brand} ${original.name}`,
        status: original.status,
        intent,
        surface: "photo-match",
        loadDupes: () => getPolishDupes(original.id),
        proceed: (finalIntent) =>
          runAction(original, finalIntent === "wishlist" ? { kind: "set-status", status: "wishlist" } : action, source),
      });
    },
    [pendingById, guardAdd, runAction]
  );

  const handleQuantity = useCallback(
    (match: PolishMatch, rank: number, delta: number) => {
      const current = responseRef.current;
      const original = current ? findPolishInResponse(current, match.polish.id) : null;
      if (!original || pendingById[original.id]) return;
      const state = urlStateRef.current;
      trackMatchResultAction({
        action: "quantity",
        scope: state.scope,
        view: state.view,
        confidence: match.confidence,
        rank,
        fromStatus: original.status,
      });
      sendUpdate(
        original,
        applyInventoryPatch(original, quantityChangeUpdate(original, delta)),
        (current) => ({ method: "update", body: quantityChangeUpdate(current, delta) }),
        (updated) => {
          if (updated.status === "archived") showArchivedToast({ polish: updated, onUpdated: onToastUpdate });
        }
      );
    },
    [pendingById, sendUpdate, onToastUpdate]
  );

  const handleOpen = useCallback((match: PolishMatch, rank: number) => {
    const state = urlStateRef.current;
    trackMatchResultAction({
      action: "open",
      scope: state.scope,
      view: state.view,
      confidence: match.confidence,
      rank,
      fromStatus: match.polish.status,
    });
  }, []);

  const renderActions = useCallback(
    (match: PolishMatch, rank: number) => (
      <CollectionQuickActions
        polish={match.polish}
        pending={stale || Boolean(pendingById[match.polish.id]) || isChecking(shadeGuardKey(match.polish.id))}
        onAction={(action, source) => handleAction(match, rank, action, source)}
        onQuantityChange={(delta) => handleQuantity(match, rank, delta)}
      />
    ),
    [stale, pendingById, isChecking, handleAction, handleQuantity]
  );

  // ── Render ─────────────────────────────────────────────────────────────────
  const filtersActive = hasMatchFilters(urlState);
  const clearFilters = () => setUrlState((prev) => ({ ...prev, finish: "all", families: [] }));
  const pageHref = photoMatchHref(urlState);
  /** The page at a place in its results, for links that come back to it. */
  const placeHref = (list: string, polishId?: string) => `${pageHref}#${matchPlaceId(list, polishId)}`;
  const colorSearch = photoColorSearchHref(active.map((color) => color.hex), urlState.scope, placeHref("palette"));
  const shownImage = region ? (fullImage ?? image) : image;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="heading-page">Match from Photo</h1>
          <p className="text-muted-foreground">
            Find polishes that match a photo’s colors: in your collection, on your wishlist, or in the whole catalog.
          </p>
        </div>
        {active.length === 0 && (
          <Button asChild variant="outline">
            <Link href={colorSearch}>Open Color Search</Link>
          </Button>
        )}
      </div>

      {ownedCount === 0 && urlState.scope === "owned" && !image && !preparing && (
        <EmptyState
          icon={ImageUp}
          title="Your collection is empty"
          description="Add a few polishes and a photo will find the ones that match it. Until then, match your photo against the whole catalog."
          actionLabel={PRIMARY_ADD_POLISH_OPTION.title}
          actionHref={PRIMARY_ADD_POLISH_OPTION.href}
          onAction={() => trackOnboardingStepClicked({ step: "scan", surface: "match_empty", ownedCount: 0 })}
          secondaryAction={{ label: "Use the whole catalog", onClick: () => setScope("catalog") }}
          className="min-h-0 py-2"
        />
      )}

      {!image && !preparing && (
        <>
          <ImageDropZone onFile={handleFile} />
          {photoError && <ErrorState title="That photo didn’t work" message={photoError} className="min-h-0 py-2" />}
        </>
      )}

      {!image && preparing && <BrandSpinner label="Preparing your photo…" />}

      {image && shownImage && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
          <Card className="relative h-fit overflow-hidden">
            <CardHeader className="flex flex-row items-start justify-between gap-2 px-4 sm:px-6">
              <div>
                <CardTitle>Your photo</CardTitle>
                <CardDescription>Analyzed in memory, never saved.</CardDescription>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Clear photo"
                title="Clear photo"
                onClick={reset}
              >
                <X />
              </Button>
            </CardHeader>
            <CardContent className="space-y-4 px-4 sm:px-6">
              <PhotoPreview
                src={shownImage.dataUrl}
                cropped={fullImage !== null && !region}
                width={shownImage.width}
                height={shownImage.height}
                region={region}
                onShown={handlePhotoShown}
                onRegionChange={setRegion}
                onConfirm={handleMatchRegion}
                onCancel={() => setRegion(null)}
              />
              {!region && (
                <MatchProgress
                  ref={progressRef}
                  summary={response ? matchSummary(flat) : null}
                  failed={!response && failed !== null}
                  onShow={goToList}
                  onRetry={() => void runMatch(image, "filters")}
                />
              )}
              <AreaControls
                region={region}
                focused={fullImage !== null}
                disabled={preparing}
                onPick={() => setRegion(matchedRegion ?? DEFAULT_REGION)}
                onRegionChange={setRegion}
                onConfirm={handleMatchRegion}
                onCancel={() => setRegion(null)}
                onUseWholePhoto={handleUseWholePhoto}
              />
              {!region && <ImageDropZone onFile={handleFile} disabled={preparing} compact />}
              {preparing && (
                <p role="status" className="text-center text-sm text-muted-foreground">
                  Preparing your photo…
                </p>
              )}
              {photoError && (
                <p role="alert" className="text-center text-sm text-destructive">
                  {photoError}
                </p>
              )}
            </CardContent>
          </Card>

          <Card className="relative overflow-hidden">
            <CardHeader className="space-y-3 px-4 sm:px-6">
              <div
                ref={resultsRef}
                tabIndex={-1}
                role="group"
                aria-label={SCOPE_TITLES[urlState.scope]}
                className="scroll-mt-24 scroll-mb-80 outline-none"
              >
                <CardTitle>{SCOPE_TITLES[urlState.scope]}</CardTitle>
                <CardDescription>
                  {palette.length > 0
                    ? "Tap a color to leave it out, and tap it again to bring it back."
                    : "Choose where to look for matches."}
                </CardDescription>
              </div>
              <MatchFilters
                state={urlState}
                finishOptions={finishOptions}
                onScope={setScope}
                onFinish={setFinish}
                onFamilies={setFamilies}
                onView={setView}
                onClear={filtersActive ? clearFilters : undefined}
              />
            </CardHeader>
            <CardContent className="space-y-4 px-4 sm:px-6">
              <p className="sr-only" role="status">
                {response ? matchStatus(flat) : ""}
              </p>

              {!response && !failed && <BrandSpinner label="Finding matching polishes…" className="min-h-[240px]" />}

              {!response && failed && (
                <ErrorState
                  title="No answer for this photo"
                  message={failed}
                  onRetry={() => void runMatch(image, "filters")}
                  className="min-h-[240px]"
                />
              )}

              {response && (
                <>
                  {failed && (
                    <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2 text-sm">
                      <p className="min-w-0 flex-1 basis-48">These matches may be out of date. {failed}</p>
                      <Button type="button" size="sm" variant="outline" onClick={() => void runMatch(image, null)}>
                        Try again
                      </Button>
                    </div>
                  )}
                  {palette.length > 0 && (
                    <div id={matchPlaceId("palette")} className="scroll-mt-24 space-y-2">
                      <ExtractedPalette
                        colors={palette}
                        selection={urlState.palette}
                        names={names}
                        onToggle={(hex) => setPalette((prev) => togglePaletteColor(hex, palette, prev))}
                      />
                      <PaletteHint
                        hiddenCount={hiddenCount}
                        showAll={urlState.palette.showAll}
                        anyDefaultHidden={anyDefaultHidden}
                        onShowAll={(showAll) => setPalette((prev) => ({ ...prev, showAll }))}
                      />
                    </div>
                  )}

                  <MatchResultsBody
                    listRef={listRef}
                    response={response}
                    view={urlState.view}
                    scope={urlState.scope}
                    filtersActive={filtersActive}
                    activeCount={active.length}
                    groups={groups}
                    flat={flat}
                    finishTypes={finishTypes}
                    names={names}
                    colorHref={(hex) => photoColorSearchHref([hex], urlState.scope, placeHref(hex))}
                    placeHref={placeHref}
                    renderActions={renderActions}
                    onOpen={handleOpen}
                    onClearFilters={clearFilters}
                    onScope={setScope}
                    onResetPalette={() => setPalette(() => DEFAULT_PALETTE_SELECTION)}
                  />
                  {palette.length > 0 && active.length > 0 && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t pt-4">
                      <Button asChild variant="outline" size="sm">
                        <Link href={colorSearch}>
                          <Palette aria-hidden="true" />
                          {active.length === 1 ? "Open this color in Color Search" : "Open these colors in Color Search"}
                        </Link>
                      </Button>
                      {active.length > 1 && (
                        <p className="text-xs text-muted-foreground">
                          Starts with {(names.get(active[0].hex.toUpperCase()) ?? colorName(active[0].hex)).toLowerCase()}. The
                          others are in your palette there, under Harmonies.
                        </p>
                      )}
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      <AddGuardDialog guard={activeGuard} onChoice={chooseGuard} returnTo={pageHref} />
    </div>
  );
}

// ── Filters ──────────────────────────────────────────────────────────────────

const VIEW_OPTIONS: { value: MatchView; label: string }[] = [
  { value: "colors", label: "Per color" },
  { value: "list", label: "All matches" },
];

/** Where to look, and behind one button what narrows the matches down and how they are listed. */
function MatchFilters({
  state,
  finishOptions,
  onScope,
  onFinish,
  onFamilies,
  onView,
  onClear,
}: {
  state: PhotoMatchUrlState;
  finishOptions: Array<{ value: string; label: string }>;
  onScope: (scope: MatchScope) => void;
  onFinish: (finish: string) => void;
  onFamilies: (families: PhotoMatchUrlState["families"]) => void;
  onView: (view: MatchView) => void;
  onClear?: () => void;
}) {
  // What narrows the matches down or lists them another way, each with how to take it off.
  const active = [
    ...(state.finish === "all"
      ? []
      : [
          {
            key: "finish",
            label: finishOptions.find((option) => option.value === state.finish)?.label ?? state.finish,
            remove: () => onFinish("all"),
          },
        ]),
    ...state.families.map((family) => ({
      key: family,
      label: COLOR_FAMILY_LABELS[family],
      remove: () => onFamilies(state.families.filter((other) => other !== family)),
    })),
    ...(state.view === "list" ? [{ key: "view", label: "All matches", remove: () => onView("colors") }] : []),
  ];
  const filterCount = active.length;
  // A link that brings filters shows them where they are set.
  const [open, setOpen] = useState(filterCount > 0);
  const filtersRow = useRef<HTMLDivElement>(null);
  return (
    <div className="space-y-3">
      <div ref={filtersRow} className="flex flex-wrap items-center gap-2">
        <ViewSwitch
          label="Match against"
          options={MATCH_SCOPE_OPTIONS}
          value={state.scope}
          onChange={onScope}
          className="max-sm:w-full max-sm:[&>button]:flex-auto"
        />
        <Button
          type="button"
          size="sm"
          variant={filterCount > 0 ? "secondary" : "outline"}
          aria-expanded={open}
          aria-controls="match-filters"
          onClick={() => setOpen((current) => !current)}
        >
          <SlidersHorizontal aria-hidden="true" />
          Filters
          {filterCount > 0 && <span>({filterCount})</span>}
        </Button>
        {onClear && (
          <Button type="button" size="sm" variant="ghost" onClick={onClear}>
            Clear filters
          </Button>
        )}
      </div>
      {!open && active.length > 0 && (
        <ul role="list" aria-label="Filters that are on" className="flex flex-wrap gap-1.5">
          {active.map(({ key, label, remove }) => (
            <li key={key}>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="rounded-full font-medium"
                aria-label={`Remove ${label}`}
                onClick={() => {
                  remove();
                  // The chip goes away with its filter.
                  filtersRow.current?.querySelector<HTMLElement>("[aria-controls='match-filters']")?.focus();
                }}
              >
                {label}
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div id="match-filters" hidden={!open} className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Select value={state.finish} onValueChange={onFinish}>
            <SelectTrigger size="sm" className="w-[150px]" aria-label="Finish">
              <SelectValue placeholder="Finish" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All finishes</SelectItem>
              {finishOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <ViewSwitch label="Results view" options={VIEW_OPTIONS} value={state.view} onChange={onView} />
        </div>
        <ColorFamilyChips value={state.families} onChange={onFamilies} />
      </div>
    </div>
  );
}

function PaletteHint({
  hiddenCount,
  showAll,
  anyDefaultHidden,
  onShowAll,
}: {
  hiddenCount: number;
  showAll: boolean;
  anyDefaultHidden: boolean;
  onShowAll: (showAll: boolean) => void;
}) {
  if (!anyDefaultHidden) return null;
  return (
    <p className="text-xs text-muted-foreground">
      {showAll ? (
        <>
          Background and skin colors are included.{" "}
          <button type="button" className={INLINE_BUTTON_CLASS} onClick={() => onShowAll(false)}>
            Hide them
          </button>
        </>
      ) : hiddenCount > 0 ? (
        <>
          {hiddenCount} background or skin {hiddenCount === 1 ? "color is" : "colors are"} left out.{" "}
          <button type="button" className={INLINE_BUTTON_CLASS} onClick={() => onShowAll(true)}>
            Show all colors
          </button>
        </>
      ) : null}
    </p>
  );
}

// ── Results ──────────────────────────────────────────────────────────────────

const TIPS = "Try picking just the area you care about, daylight instead of a lamp or flash, and a plain background.";

function MatchResultsBody({
  listRef,
  response,
  view,
  scope,
  filtersActive,
  activeCount,
  groups,
  flat,
  names,
  finishTypes,
  colorHref,
  placeHref,
  renderActions,
  onOpen,
  onClearFilters,
  onScope,
  onResetPalette,
}: {
  listRef: React.Ref<HTMLDivElement>;
  response: PolishImageMatchResponse;
  view: MatchView;
  scope: MatchScope;
  filtersActive: boolean;
  activeCount: number;
  groups: ColorMatchGroup[];
  flat: PolishMatch[];
  /** Each photo color in words, by uppercase hex. */
  names: Map<string, string>;
  finishTypes: readonly FinishTypeLike[];
  /** Color Search on one of the photo's colors. */
  colorHref: (hex: string) => string;
  /** This page at a row of a color's list ("all" for the one list), for the way back from the polish. */
  placeHref: (list: string, polishId?: string) => string;
  renderActions: (match: PolishMatch, rank: number) => React.ReactNode;
  onOpen: (match: PolishMatch, rank: number) => void;
  onClearFilters: () => void;
  onScope: (scope: MatchScope) => void;
  onResetPalette: () => void;
}) {
  const reason = matchEmptyReason({
    paletteSize: response.extractedColors.length,
    candidateCount: response.candidateCount,
    activeColorCount: activeCount,
    matches: flat,
  });

  if (reason === "no-colors") {
    return (
      <MatchEmptyState title="We couldn’t find any colors in that photo" description={TIPS} />
    );
  }

  if (reason === "no-candidates") {
    if (filtersActive) {
      return (
        <MatchEmptyState
          title="Nothing matches these filters"
          description="No polishes with a known color have this finish or color family here."
          actionLabel="Clear filters"
          onAction={onClearFilters}
        />
      );
    }
    if (scope === "owned") {
      return (
        <MatchEmptyState
          title="No colors in your collection yet"
          description="Add the polishes you own to match them with photos, or look for these colors in the whole catalog."
          actionLabel="Search the whole catalog"
          onAction={() => onScope("catalog")}
          linkLabel={PRIMARY_ADD_POLISH_OPTION.title}
          linkHref={PRIMARY_ADD_POLISH_OPTION.href}
        />
      );
    }
    if (scope === "wishlist") {
      return (
        <MatchEmptyState
          title="Nothing on your wishlist to match yet"
          description="Look for these colors in the whole catalog, and tap the heart on the ones you like."
          actionLabel="Search the whole catalog"
          onAction={() => onScope("catalog")}
        />
      );
    }
    return (
      <MatchEmptyState
        title="No catalog shades have a known color yet"
        description="There is nothing to compare this photo with. Try again later."
      />
    );
  }

  if (reason === "no-active-colors") {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        You took every color out of matching.{" "}
        <button type="button" className={INLINE_BUTTON_CLASS} onClick={onResetPalette}>
          Use the photo’s colors again
        </button>
      </p>
    );
  }

  const counts = confidenceCounts(flat);
  const nounByScope: Record<MatchScope, string> = { owned: "owned", wishlist: "wishlisted", catalog: "catalog" };

  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm text-muted-foreground">
          In each pair of colors, the left half is your photo and the right half is the polish.
        </p>
        <ConfidenceLegend counts={counts} />
      </div>

      {reason === "only-loose" && (
        <div className="space-y-2 rounded-lg border bg-muted px-3 py-3 text-sm">
          <p className="font-medium">
            {scope === "owned"
              ? "Nothing you own is close to these colors."
              : scope === "wishlist"
                ? "Nothing on your wishlist is close to these colors."
                : "Nothing in the catalog is close to these colors."}
          </p>
          <p>{TIPS}</p>
          {scope !== "catalog" && (
            <Button type="button" size="sm" variant="outline" onClick={() => onScope("catalog")}>
              Search the whole catalog
            </Button>
          )}
        </div>
      )}

      {view === "list" ? (
        <div ref={listRef} tabIndex={-1} role="group" aria-label="Matches" className="scroll-mt-20 space-y-2 outline-none">
          <p className="text-xs text-muted-foreground">
            Top {flat.length} of {response.candidateCount.toLocaleString()} {nounByScope[scope]}{" "}
            {response.candidateCount === 1 ? "polish" : "polishes"}: close matches first, and among those the ones for the
            colors that fill most of the photo.
          </p>
          <MatchResultsList
            matches={flat}
            list="all"
            placeHref={placeHref}
            showOwned={scope !== "owned"}
            finishTypes={finishTypes}
            renderActions={renderActions}
            onOpen={onOpen}
          />
        </div>
      ) : (
        <div ref={listRef} tabIndex={-1} role="group" aria-label="Matches" className="scroll-mt-20 space-y-5 outline-none">
          {groups.map((group) => (
            <ColorGroupSection
              key={group.hex}
              group={group}
              name={names.get(group.hex.toUpperCase()) ?? colorName(group.hex)}
              searchHref={colorHref(group.hex)}
              fraction={response.extractedColors.find((c) => c.hex === group.hex)?.fraction ?? 0}
              placeHref={placeHref}
              showOwned={scope !== "owned"}
              finishTypes={finishTypes}
              renderActions={renderActions}
              onOpen={onOpen}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ColorGroupSection({
  group,
  name,
  searchHref,
  fraction,
  placeHref,
  showOwned,
  finishTypes,
  renderActions,
  onOpen,
}: {
  group: ColorMatchGroup;
  name: string;
  searchHref: string;
  fraction: number;
  placeHref: (list: string, polishId?: string) => string;
  showOwned: boolean;
  finishTypes: readonly FinishTypeLike[];
  renderActions: (match: PolishMatch, rank: number) => React.ReactNode;
  onOpen: (match: PolishMatch, rank: number) => void;
}) {
  const hex = group.hex.toUpperCase();
  const [expanded, setExpanded] = useState(() => getPhotoMatchSession()?.expanded.has(hex) ?? false);
  const toggle = () => {
    const opened = getPhotoMatchSession()?.expanded;
    if (expanded) opened?.delete(hex);
    else opened?.add(hex);
    setExpanded(!expanded);
  };
  const shown = expanded ? group.matches : group.matches.slice(0, GROUP_PREVIEW);
  const more = group.matches.length - shown.length;
  return (
    <section id={matchPlaceId(group.hex)} aria-label={`Matches for ${name}`} className="scroll-mt-24 space-y-1">
      <header className="flex items-center gap-2">
        <ColorDot hex={group.hex} size="md" />
        <h3 className="font-semibold">{name}</h3>
        <span className="text-sm text-muted-foreground">{formatFraction(fraction)} of the photo</span>
      </header>
      {group.matches.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">No polishes to compare with this color.</p>
      ) : (
        <MatchResultsList
          matches={shown}
          list={group.hex}
          placeHref={placeHref}
          showOwned={showOwned}
          finishTypes={finishTypes}
          renderActions={renderActions}
          onOpen={onOpen}
        />
      )}
      <div className="flex flex-wrap gap-x-5 pl-2 text-sm">
        {(more > 0 || expanded) && group.matches.length > GROUP_PREVIEW && (
          <button
            type="button"
            className={INLINE_BUTTON_CLASS}
            aria-label={expanded ? `Show fewer matches for ${name}` : `Show ${more} more matches for ${name}`}
            onClick={toggle}
          >
            {expanded ? "Show fewer" : `Show ${more} more`}
          </button>
        )}
        <Link href={searchHref} className={INLINE_BUTTON_CLASS} aria-label={`Open in Color Search: ${name}`}>
          Open in Color Search
        </Link>
      </div>
    </section>
  );
}
