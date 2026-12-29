"use client";

import { useState, useEffect, useMemo, useRef, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ManicureWearStat, Polish, PolishDupesResponse } from "swatchwatch-shared";
import {
  COLOR_FAMILY_LABELS,
  COLOR_SOURCE_WORDS,
  canBeInLook,
  displayColorSource,
  describeTwoColors,
  isEstimatedDisplayHex,
  isThermal,
  withWearStat,
  knownColors,
  resolveDisplayHex,
  THERMAL_WORDS,
  resolvePolishFinishes,
  resolveShownFinishes,
  resolveShownOwnFinishes,
  shownCollection,
} from "swatchwatch-shared";
import { ChevronLeft, Heart, WandSparkles } from "lucide-react";
import { ApiError, getPolish, getPolishDupes, listPolishes } from "@/lib/api";
import { backSteps } from "@/lib/back-step";
import { hexToOklch, oklchToHex } from "@/lib/color-utils";
import { resolveFinishLabel } from "@/lib/finish-options";
import { canRebuy, isOwnedPolish, formatPurchasePrice, quantityChangeUpdate, rebuyUpdate } from "@/lib/inventory-status";
import { useConfirm } from "@/components/confirm-dialog";
import { showArchivedToast } from "@/components/archived-toast";
import { showStatusToast } from "@/components/status-toast";
import { changeWithUndo, notWrittenMessage, PolishChangedError, type UndoableChange } from "@/lib/fresh-row";
import { takeArchivedFrom } from "@/lib/just-archived";
import { notifyPolishChanged, onPolishChanged } from "@/lib/polish-changes";
import {
  DUPE_GRADE_META,
  FINISH_COMPATIBILITY_LABELS,
  dupeCalloutText,
  dupesUncheckedText,
  dupeHref,
} from "@/lib/dupes";
import { useReferenceData } from "@/hooks/use-reference-data";
import { FinishBadges } from "@/components/finish-badges";
import { ProductCategoryPill, TopperSwatch, showsTopperSwatch } from "@/components/product-category";
import { BuyFromBrandLink } from "@/components/buy-from-brand-link";
import { SwatchThumbnail } from "@/components/swatch-thumbnail";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ColorDot } from "@/components/color-dot";
import { NoColorNote } from "@/components/no-color-note";
import { useTwoColors } from "@/lib/use-two-colors";
import { MatchesWhen, ThermalMark } from "@/components/thermal-mark";
import { PolishSwatch, PolishTip, SwatchWords } from "@/components/polish-tip";
import { inkOn, paintFor, paintStyle } from "@/lib/polish-paint";
import { StatusChip } from "@/components/status-chip";
import { AddGuardDialog } from "@/components/add-guard-dialog";
import { useAddGuard } from "@/hooks/use-add-guard";
import { shadeGuardKey, wishlistInsteadUpdate, type AddGuardIntent } from "@/lib/add-guard";
import { statusChangeEvent, type CollectionActionRequest } from "@/lib/collection-actions";
import { trackEvent } from "@/lib/telemetry";
import { cn } from "@/lib/utils";
import { BrandSpinner } from "@/components/brand-spinner";
import { CatalogMatchBanner } from "@/components/catalog-match-banner";
import { ErrorState } from "@/components/error-state";
import { NailPhotoPanel } from "@/components/nail-photo-panel";
import { LogManiButton } from "@/components/log-mani-button";
import { WearHistoryPanel } from "@/components/wear-history-panel";
import { PlaceLine } from "@/components/storage/place-line";
import { onPlacesChanged } from "@/lib/storage-places-store";
import { useUserFeatures } from "@/lib/use-user-features";
import { looksWithPolishHref } from "@/lib/looks-url";
import { AdminHexSipSection, AdminVendorHexSourceHint } from "@/components/admin-hex-sip-panel";
import { AdminCatalogSection } from "@/components/admin-catalog-panel";
import { canLogPolish, formatWornOn, toLocalIsoDate } from "@/lib/mani-log";
import { detailHref, returnToLabel, safeReturnTo } from "@/lib/detail-href";
import { toast } from "sonner";
import { currentCacheContext, readPolishDetail, removePolishDetail, writePolishDetail } from "@/lib/api-cache";
import { claimOfflineShown, isApiUnreachable, loadErrorMessage, savedCopyAgeBucket, unreachableMessage } from "@/lib/offline";
import { trackCollectionOfflineShown } from "@/lib/metrics-events";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useOnlineRetry } from "@/hooks/use-online-retry";
import { usePageTitle } from "@/hooks/use-page-title";
import { SavedCopyBanner } from "@/components/saved-copy-banner";

/** Pictures shown before "Show all"; some catalog shades have thirty. */
const IMAGES_SHOWN = 6;

/** The color in words. Many catalog shades store the shade's own name as its color, which says nothing. */
function colorName(polish: Polish): string {
  if (polish.color && polish.color !== polish.name) return polish.color;
  return polish.colorFamily ? COLOR_FAMILY_LABELS[polish.colorFamily] : "Not known yet";
}

/**
 * Render a detailed polish view including color swatch, metadata, images, color profile, and related shades.
 *
 * @param id - The polish ID to display.
 * @returns The React element that renders the polish detail UI.
 */
export default function PolishDetailClient({
  id,
  returnTo,
  archivedFlag = null,
}: {
  id: string;
  returnTo?: string | null;
  /** `archived` in the address. "1": the edit form just archived this polish, so offer reason / Undo. */
  archivedFlag?: string | null;
}) {
  const { confirm, dialog: confirmDialog } = useConfirm();
  const router = useRouter();
  const { finishTypes } = useReferenceData();
  const features = useUserFeatures();
  const colorsOf = useTwoColors();
  // Back link: the page the user came from (#348); same-origin relative paths only.
  const listHref = safeReturnTo(returnTo);
  const [polish, setPolish] = useState<Polish | null>(null);
  /** The polish the API has answered with; until then `polish` is a saved copy, which can be from before an edit. */
  const [answeredId, setAnsweredId] = useState<string | null>(null);
  /** This polish, changed from a toast (Undo) while it is being read, whose answer may be from before that. */
  const changedRef = useRef<Polish | null>(null);
  useEffect(
    () =>
      onPolishChanged((changed) => {
        if (changed.id !== id) return;
        changedRef.current = changed;
        setPolish((current) => (current?.id === id ? { ...current, ...changed } : current));
      }),
    [id]
  );
  // Moved to another place, here or by a toast's Undo (#1117). Read again as a whole: `updatedAt` changed too,
  // and Remove asks about the polish as it is on the page.
  const placeReadRef = useRef(0);
  useEffect(
    () =>
      onPlacesChanged(() => {
        const mine = ++placeReadRef.current;
        getPolish(id).then(
          (now) => {
            // Two moves in a row: the answers can come in the other order.
            if (mine !== placeReadRef.current) return;
            changedRef.current = now;
            setPolish((current) => (current?.id === id ? { ...current, ...now } : current));
            const ctx = currentCacheContext();
            if (ctx && isOwnedPolish(now)) writePolishDetail(ctx, now);
          },
          () => undefined
        );
      }),
    [id]
  );
  // Nearest shades to this one, ranked over the whole catalog by the API (`?nearHex=`), keyed
  // by the hex so a stale response never shows for another color.
  const [nearbyState, setNearbyState] = useState<{ hex: string; polishes: Polish[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // The API has no such polish (or not for this user): trying again cannot help.
  const [notFound, setNotFound] = useState(false);
  // From a similar color to the next page `polish` is the old one until the new one is here.
  usePageTitle(polish && polish.id === id && !error ? `${polish.brand} ${polish.name}` : null);
  // Offline: the API is unreachable and an owned polish's saved copy is shown read-only.
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const offline = savedAt !== null;
  const { tick: retryTick, retry: retryNow } = useOnlineRetry();
  const [deleting, setDeleting] = useState(false);
  const [rebuying, setRebuying] = useState(false);
  const [adding, setAdding] = useState(false);
  const { guardAdd, active: activeGuard, choose: chooseGuard } = useAddGuard();
  const [showAllImages, setShowAllImages] = useState(false);
  const archivedToastShown = useRef(false);
  // Keyed by id so a stale response never shows on another polish's page.
  const [dupesState, setDupesState] = useState<{ id: string; response: PolishDupesResponse } | null>(null);
  const dupes = dupesState?.id === id ? dupesState.response : null;

  useEffect(() => {
    let cancelled = false;

    async function fetchPolish() {
      const ctx = currentCacheContext();
      const readSaved = () => (ctx ? readPolishDetail(ctx, id) : null);
      try {
        setLoading(true);
        // Stale-while-revalidate: an owned polish visited before opens from its saved copy at once.
        const warm = readSaved();
        if (warm) {
          setPolish(warm.data);
          setLoading(false);
        }
        changedRef.current = null;
        const read = await getPolish(id);
        if (cancelled) return;
        // Set by a listener during the read, which the compiler cannot know.
        const changed = changedRef.current as Polish | null;
        const data = changed ? { ...read, ...changed } : read;
        setPolish(data);
        setAnsweredId(id);
        setError(null);
        setNotFound(false);
        setSavedAt(null);
        const writeCtx = currentCacheContext();
        if (writeCtx) {
          // No longer owned (wishlisted, archived, removed): drop the earlier owned copy.
          if (isOwnedPolish(data)) writePolishDetail(writeCtx, data);
          else removePolishDetail(writeCtx, id);
        }
      } catch (err: unknown) {
        if (cancelled) return;
        const saved = isApiUnreachable(err) ? readSaved() : null;
        if (saved) {
          setPolish(saved.data);
          setError(null);
          setSavedAt(saved.savedAt);
        } else {
          setSavedAt(null);
          setNotFound(err instanceof ApiError && (err.status === 404 || err.status === 400));
          setError(
            isApiUnreachable(err)
              ? unreachableMessage("polish")
              : loadErrorMessage(err, "The polish could not be loaded. Try again.")
          );
        }
      } finally {
        if (cancelled) return;
        setLoading(false);
      }
    }

    if (id) {
      fetchPolish();
      getPolishDupes(id)
        .then((response) => {
          if (cancelled) return;
          setDupesState({ id, response });
        })
        .catch(() => {
          // Dupes are an enhancement; the detail view works without them.
        });
    }

    return () => {
      cancelled = true;
    };
  }, [id, retryTick]);

  // Once per saved copy shown (a retry that fails again keeps the same copy).
  useEffect(() => {
    if (savedAt !== null && claimOfflineShown(`detail:${id}:${savedAt}`)) {
      trackCollectionOfflineShown({ surface: "detail", age: savedCopyAgeBucket(savedAt, Date.now()) });
    }
  }, [id, savedAt]);

  // Once per visit: the archive toast for a polish the edit form just archived. The query flag
  // is dropped so a reload doesn't offer it again. Not before the API has answered: the saved copy
  // still says "owned" (#1142).
  useEffect(() => {
    if (archivedFlag === null || !polish || answeredId !== id || archivedToastShown.current) return;
    archivedToastShown.current = true;
    const from = takeArchivedFrom(id);
    if (archivedFlag === "1" && polish.status === "archived") {
      // The page hears of its Undo through `onPolishChanged`.
      showArchivedToast({ polish, from });
    }
    const params = new URLSearchParams(window.location.search);
    params.delete("archived");
    router.replace(`${window.location.pathname}?${params.toString()}`);
  }, [archivedFlag, polish, answeredId, id, router]);

  // A topper has no single color (#349, D-D): no hex-driven hero, color profile or related shades.
  const isTopper = showsTopperSwatch(polish?.productCategory);
  const displayHex = polish && !isTopper ? resolveDisplayHex(polish) : undefined;
  const colors = polish && displayHex ? colorsOf(polish) : null;
  const dupeCallout = dupeCalloutText(dupes);
  const dupesUnchecked = polish ? dupesUncheckedText(dupes, polish.productCategory) : null;

  const colorProfile = useMemo(() => {
    if (!displayHex) return null;

    const oklch = hexToOklch(displayHex);
    const hue = Number.isNaN(oklch.h) ? 0 : oklch.h;
    const lightnessPct = Math.round(oklch.L * 100);
    const chromaPct = Math.round(Math.min(oklch.C / 0.37, 1) * 100);
    const huePct = Math.round((hue / 360) * 100);
    const neutralHex = oklchToHex({ ...oklch, C: 0 });
    const vividHex = oklchToHex({ ...oklch, C: Math.max(oklch.C, 0.24) });

    return {
      oklch,
      hue,
      lightnessPct,
      chromaPct,
      huePct,
      neutralHex,
      vividHex,
    };
  }, [displayHex]);

  const validDisplayHex = displayHex && /^#[0-9A-Fa-f]{6}$/.test(displayHex) ? displayHex : null;
  useEffect(() => {
    if (!validDisplayHex) return;
    let cancelled = false;
    // Color polishes only: a base coat's hex is the bottle, not a shade to compare.
    // One extra row: the polish itself comes back first (distance 0).
    listPolishes({ nearHex: [validDisplayHex], categories: ["color"], pageSize: 6 })
      .then((response) => {
        if (!cancelled) setNearbyState({ hex: validDisplayHex, polishes: response.polishes });
      })
      .catch(() => {
        // Keep detail view usable even if related-color enrichment fails.
      });
    return () => {
      cancelled = true;
    };
  }, [validDisplayHex]);

  const relatedShades = useMemo(() => {
    const currentId = polish?.id;
    if (!validDisplayHex || !currentId || nearbyState?.hex !== validDisplayHex) return [];

    return nearbyState.polishes
      .filter((candidate) => candidate.id !== currentId && typeof candidate.colorDistance === "number")
      .map((candidate) => ({ polish: candidate, distance: candidate.colorDistance as number }))
      .slice(0, 5);
  }, [nearbyState, polish, validDisplayHex]);

  const detailImageUrls = useMemo(() => {
    if (!polish) return [];
    const urls = [
      ...(Array.isArray(polish.sourceImageUrls) ? polish.sourceImageUrls : []),
      ...(polish.swatchImageUrl ? [polish.swatchImageUrl] : []),
    ].filter((url): url is string => typeof url === "string" && url.trim().length > 0);
    return Array.from(new Set(urls));
  }, [polish]);

  /** Apply the wear stats a mani log / undo returned (the API recomputes them server-side). */
  function applyWearStats(stats: ManicureWearStat[]) {
    setPolish((current) => current && withWearStat(current, stats));
  }

  /**
   * Change this polish as it is now, which may not be what the page shows (#1039). Null when it had been
   * changed somewhere else: nothing was written, the page shows it as it is and says so. `asked`: the polish
   * as it was when the user was asked to remove it (#1071).
   */
  async function change(
    shown: Polish,
    request: (now: Polish) => CollectionActionRequest,
    asked?: Polish
  ): Promise<UndoableChange | null> {
    try {
      const done = await changeWithUndo(shown, request, { untouchedSince: asked });
      // The page itself, or another one that is open by now.
      notifyPolishChanged(done.polish);
      return done;
    } catch (err: unknown) {
      if (!(err instanceof PolishChangedError)) throw err;
      notifyPolishChanged(err.current);
      const { title, description } =
        asked && err.current.status === shown.status
          ? {
              title: `${shown.brand} ${shown.name} was not removed`,
              description: "It was changed somewhere else while you were asked, so nothing was deleted.",
            }
          : notWrittenMessage(err);
      toast(title, { description });
      return null;
    }
  }

  /** Rebuy: move an archived polish to the wishlist on purpose (never automatic). */
  async function handleRebuy() {
    if (!polish) return;
    try {
      setRebuying(true);
      const done = await change(polish, () => ({ method: "update", body: rebuyUpdate() }));
      if (done) showStatusToast({ ...done, source: "quick-action" });
    } catch (err: unknown) {
      toast.error("Rebuy failed", {
        description: loadErrorMessage(err, "Try again."),
      });
    } finally {
      setRebuying(false);
    }
  }

  async function handleDelete() {
    if (!polish) return;
    // Read while the question is open: a yes is about the polish, and its nail photo, as they are then.
    const asked = getPolish(polish.id);
    asked.catch(() => {}); // A failure is told after the answer.
    const confirmed = await confirm({
      title: `Remove ${polish.brand} ${polish.name}?`,
      description: "Everything you wrote on it is deleted for good, and your nail photo of it.",
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!confirmed) return;
    try {
      setDeleting(true);
      if (!(await change(polish, () => ({ method: "delete", confirmed: true }), await asked))) {
        setDeleting(false);
        return;
      }
      toast.success("Polish removed", {
        description: `${polish.brand} ${polish.name} is no longer on your list.`,
      });
      backSteps.whenClosed(() => router.push(listHref));
    } catch (err: unknown) {
      toast.error("Couldn’t remove the polish", {
        description: loadErrorMessage(err, "Try again."),
      });
      setDeleting(false);
    }
  }

  /** Add a polish the user does not own; their near-dupes are shown first (#266). */
  async function handleAdd(intent: AddGuardIntent) {
    if (!polish) return;
    const label = `${polish.brand} ${polish.name}`;
    setAdding(true);
    await guardAdd({
      guardKey: shadeGuardKey(polish.id),
      shadeLabel: label,
      status: polish.status ?? null,
      intent,
      surface: "polish-detail",
      loadDupes: () => getPolishDupes(polish.id),
      onCancel: () => setAdding(false),
      proceed: async (finalIntent) => {
        try {
          const done = await change(polish, (now) => ({
            method: "update",
            body: finalIntent === "wishlist" ? wishlistInsteadUpdate() : quantityChangeUpdate(now, 1),
          }));
          if (!done) return;
          trackEvent(
            "collection.status_changed",
            statusChangeEvent(polish.status, finalIntent === "wishlist" ? "wishlist" : "owned", "quick-action")
          );
          showStatusToast({ ...done, source: "quick-action" });
        } catch (err: unknown) {
          toast.error("Couldn’t add the polish", { description: loadErrorMessage(err, "Try again.") });
        } finally {
          setAdding(false);
        }
      },
    });
  }

  const isWide = useMediaQuery("(min-width: 1024px)");
  const colorSource = polish && displayColorSource(polish);
  // Beside a thermal's second color only the gloss: a rainbow there would look like a third.
  const paint = isTopper ? "glitter" : colors ? "creme" : paintFor(polish ? resolvePolishFinishes(polish) : []);

  const backToList = (
    <Button variant="outline" asChild>
      <Link href={listHref}>Back to {returnToLabel(listHref)}</Link>
    </Button>
  );

  if (!id) {
    return <ErrorState title="No polish here" message="That link has no polish in it." action={backToList} />;
  }

  if (loading) return <BrandSpinner label="Loading polish…" />;

  if (notFound) {
    return (
      <ErrorState
        title="This polish isn't here"
        message="It may have been removed, or the link is wrong."
        action={backToList}
      />
    );
  }

  if (error || !polish) {
    return <ErrorState message={error || "The polish could not be loaded."} onRetry={retryNow} />;
  }

  const purchasePrice = formatPurchasePrice(polish.purchasePrice, polish.purchaseCurrency);
  // Only panels that always render a card.
  const hasSidePanels = Boolean(polish.inventoryItemId || (dupes && dupeCallout) || dupesUnchecked);

  // Your own panels: the photo, the wears, the dupes.
  const sidePanels = hasSidePanels && (
    <div key="panels" className="min-w-0 space-y-6">
      {polish.inventoryItemId && offline && (
        <Card data-testid="nail-photo-offline">
          <CardHeader>
            <CardTitle>Nail photo</CardTitle>
            <CardDescription>
              Your private nail photo isn&apos;t saved offline. It shows again when you&apos;re back online.
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      {polish.inventoryItemId && !offline && (
        <NailPhotoPanel
          key={`nail-photo-${polish.inventoryItemId}`}
          inventoryItemId={polish.inventoryItemId}
          polishLabel={`${polish.brand} ${polish.name}`}
          colors={knownColors(polish)}
        />
      )}

      {features.maniLog && polish.status && (
        <WearHistoryPanel
          key={`wear-history-${polish.id}`}
          shadeId={polish.id}
          wearCount={polish.wearCount ?? 0}
          canLog={canLogPolish(polish) && !offline}
        />
      )}

      {/* No answer is not "no dupes": say when there was no color to compare. */}
      {dupesUnchecked && (
        <Card data-testid="dupes-unchecked">
          <CardHeader>
            <CardTitle>Can&apos;t check for dupes</CardTitle>
            <CardDescription>{dupesUnchecked}</CardDescription>
          </CardHeader>
        </Card>
      )}

      {dupes && dupeCallout && (
        <Card className="relative overflow-hidden" data-testid="dupe-callout">
          <CardHeader>
            <CardTitle>{dupeCallout}</CardTitle>
            <CardDescription>
              Polishes you own that look close to this one. A different finish makes it a weaker match.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {dupes.dupes.map((dupe) => (
                <Link
                  key={dupe.shadeId}
                  href={dupeHref(dupe)}
                  className="-mx-2 flex min-h-14 items-center gap-3 rounded-lg px-2 py-1.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="flex shrink-0 items-center" aria-hidden>
                    <PolishSwatch polish={polish} decorative />
                    <PolishTip
                      hex={dupe.displayHex}
                      finishes={dupe.finishes}
                      topper={isTopper}
                      colors={colorsOf({ vendorHex: dupe.displayHex, extraColors: dupe.extraColors })}
                      className="ml-1"
                    />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{dupe.name}</p>
                    <p className="truncate text-sm text-muted-foreground">
                      {dupe.brand}
                      {resolveShownOwnFinishes(dupe).length > 0
                        ? ` · ${resolveShownOwnFinishes(dupe).map((finish) => resolveFinishLabel(finish, finishTypes)).join(", ")}`
                        : ""}
                      {" · "}
                      {FINISH_COMPATIBILITY_LABELS[dupe.finishCompatibility]}
                    </p>
                  </div>
                  <Badge
                    className={`shrink-0 ${DUPE_GRADE_META[dupe.grade].badgeClassName}`}
                    title={DUPE_GRADE_META[dupe.grade].description}
                  >
                    {DUPE_GRADE_META[dupe.grade].label}
                  </Badge>
                </Link>
              ))}
            </div>
            {dupes.dupeCount > dupes.dupes.length && (
              <p className="mt-2 text-xs text-muted-foreground">
                Showing the closest {dupes.dupes.length} of {dupes.dupeCount}.
              </p>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );

  const details = (
    <div key="details" className="min-w-0 space-y-6">
      <Card className="relative overflow-hidden">
        <CardHeader>
          <CardTitle>Details</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <dl className="grid grid-cols-2 gap-4 text-sm">
            <DetailField label="Color">
              <span className="flex items-center gap-2">
                {isTopper ? <TopperSwatch size="md" /> : displayHex && <ColorDot hex={displayHex} size="md" className="shrink-0" />}
                {isTopper ? "Topper (worn over another polish)" : colorName(polish)}
              </span>
              <NoColorNote polish={polish} returnTo={listHref} className="font-normal" />
            </DetailField>
            <DetailField label={resolveShownFinishes(polish).finishes.length > 1 ? "Finishes" : "Finish"}>
              <FinishBadges polish={polish} finishTypes={finishTypes} empty="Not known yet" />
              {resolveShownFinishes(polish).guessed && (
                <span aria-hidden="true" className="mt-1 block text-xs font-normal text-muted-foreground">
                  Guessed from the photo
                </span>
              )}
            </DetailField>
            {shownCollection(polish) && <DetailField label="Collection">{shownCollection(polish)}</DetailField>}
            {polish.size && <DetailField label="Size">{polish.size}</DetailField>}
            {polish.status && <DetailField label="Bottles">{polish.quantity ?? 1}</DetailField>}
            {purchasePrice && <DetailField label="Purchase price">{purchasePrice}</DetailField>}
            {polish.status && (
              <DetailField label="Rating">
                {polish.rating ? (
                  <span role="img" aria-label={`${polish.rating} of 5 stars`}>
                    {"★".repeat(polish.rating) + "☆".repeat(5 - polish.rating)}
                  </span>
                ) : (
                  "Not rated"
                )}
              </DetailField>
            )}
            {features.maniLog && polish.status && (
              <DetailField label="Worn">
                {polish.wearCount
                  ? `${polish.wearCount}× · last ${formatWornOn(
                      (polish.lastWornAt ?? "").slice(0, 10),
                      toLocalIsoDate(new Date())
                    )}`
                  : "Not logged yet"}
              </DetailField>
            )}
          </dl>

          {detailImageUrls.length > 0 && (
            <>
              <Separator />
              <div>
                <p className="mb-2 text-sm text-muted-foreground">Pictures</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {(showAllImages ? detailImageUrls : detailImageUrls.slice(0, IMAGES_SHOWN)).map((imageUrl, index) => (
                    <a
                      key={`${imageUrl}-${index}`}
                      href={imageUrl}
                      target="_blank"
                      rel="noreferrer"
                      title="Open picture"
                      className="relative inline-block h-36 w-full overflow-hidden rounded-lg border"
                    >
                      <SwatchThumbnail
                        src={imageUrl}
                        displaySize={256}
                        alt={`${polish.brand} ${polish.name}, picture ${index + 1}`}
                        className="absolute inset-0 size-full object-cover transition-opacity hover:opacity-90"
                      />
                    </a>
                  ))}
                </div>
                {detailImageUrls.length > IMAGES_SHOWN && !showAllImages && (
                  <Button variant="outline" size="sm" className="mt-3" onClick={() => setShowAllImages(true)}>
                    Show all {detailImageUrls.length} pictures
                  </Button>
                )}
              </div>
            </>
          )}

          {polish.tags && polish.tags.length > 0 && (
            <>
              <Separator />
              <div>
                <p className="text-sm text-muted-foreground mb-2">Tags</p>
                <div className="flex flex-wrap gap-1.5">
                  {polish.tags.map((tag) => (
                    <Badge key={tag} variant="outline">
                      {tag}
                    </Badge>
                  ))}
                </div>
              </div>
            </>
          )}

          {polish.notes && (
            <>
              <Separator />
              <div>
                <p className="text-sm text-muted-foreground mb-1">Notes</p>
                <p className="whitespace-pre-line break-words text-sm">{polish.notes}</p>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {colorProfile && (
        <Card className="relative overflow-hidden">
          <CardHeader>
            <CardTitle>About this color</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <ColorMetricBar
              label="Lightness"
              value={`${colorProfile.lightnessPct}%`}
              markerPct={colorProfile.lightnessPct}
              gradient="linear-gradient(to right, #0B0B10 0%, #F8F8FC 100%)"
            />
            <ColorMetricBar
              label="Vividness"
              value={`${colorProfile.chromaPct}%`}
              markerPct={colorProfile.chromaPct}
              gradient={`linear-gradient(to right, ${colorProfile.neutralHex} 0%, ${colorProfile.vividHex} 100%)`}
            />
            <ColorMetricBar
              label="Hue"
              value={`${Math.round(colorProfile.hue)}°`}
              markerPct={colorProfile.huePct}
              gradient="linear-gradient(to right, #ff3b30 0%, #ff9500 16%, #ffd60a 32%, #34c759 48%, #0a84ff 64%, #5e5ce6 80%, #ff2d55 100%)"
            />
          </CardContent>
        </Card>
      )}

      {relatedShades.length > 0 && (
        <Card className="relative overflow-hidden">
          <CardHeader>
            <CardTitle>Similar colors</CardTitle>
            <CardDescription>
              {isEstimatedDisplayHex(polish)
                ? "Close to a color guessed from this polish's name, so take these as ideas."
                : "The closest colors in the whole catalog, not only your own."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {relatedShades.map(({ polish: related, distance }) => (
                <Link
                  key={related.id}
                  href={detailHref(related.id)}
                  className="-mx-2 flex min-h-14 items-center gap-3 rounded-lg px-2 py-1.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <PolishSwatch polish={related} decorative />
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center font-medium">
                      <span className="truncate">{related.name}</span>
                      <SwatchWords polish={related} />
                      <ThermalMark polish={related} />
                    </p>
                    <p className="truncate text-sm text-muted-foreground">
                      {related.brand}
                      {resolveShownOwnFinishes(related).length > 0
                        ? ` · ${resolveShownOwnFinishes(related).map((finish) => resolveFinishLabel(finish, finishTypes)).join(", ")}`
                        : ""}
                    </p>
                    <MatchesWhen polish={related} />
                  </div>
                  {/* No match % against a guess, on either side. */}
                  {isEstimatedDisplayHex(related) ? (
                    <Badge variant="outline" className="shrink-0">Estimated color</Badge>
                  ) : !isEstimatedDisplayHex(polish) ? (
                    <Badge variant="outline" className="shrink-0">{toSimilarityPercent(distance)}% match</Badge>
                  ) : null}
                </Link>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
  // In the order they are read, which is the order they are drawn in (#1039): below one another on a phone,
  // the dupes first for a polish the user may add; side by side with the panels on the right from 1024 px.
  const panelsFirst = !isWide && !isOwnedPolish(polish);

  return (
    <div className="space-y-4 sm:space-y-6">
      {confirmDialog}
      {savedAt !== null && (
        <SavedCopyBanner savedAt={savedAt} subject="polish" retrying={loading} onRetry={retryNow} />
      )}
      <Link
        href={listHref}
        className="-ml-1 inline-flex min-h-9 items-center gap-1 rounded-md px-1 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
        {returnToLabel(listHref)}
      </Link>

      {/* A private polish the catalog has by now (#1008). */}
      {features.manualAdd && polish.ownSubmitted && polish.inventoryItemId && !offline && (
        <CatalogMatchBanner key={`catalog-match-${polish.id}`} polish={polish} listHref={listHref} />
      )}

      {/* The page opens in the polish's own color. The finish shines in its own strip, never under the words. */}
      <div
        className={cn(
          "relative flex min-h-52 flex-col justify-end overflow-hidden rounded-2xl border border-foreground/10 p-5 sm:min-h-72 sm:p-8",
          (displayHex || isTopper) && "pt-24 sm:pt-8",
          !displayHex && "bg-muted"
        )}
        style={displayHex ? { backgroundColor: displayHex, color: inkOn(displayHex) } : undefined}
      >
        {(displayHex || isTopper) && (
          <span
            aria-hidden="true"
            data-testid="polish-shine"
            data-paint={paint}
            className="polish-paint polish-flood animate-paint absolute! inset-x-0 top-0 h-20 sm:left-auto sm:h-full sm:w-2/5"
            style={displayHex ? paintStyle(displayHex, paint) : undefined}
          />
        )}
        {/* A thermal's other color, flat, in a corner of its own: the words stay on the first one. */}
        {colors && (
          <span
            aria-hidden="true"
            data-testid="polish-other-color"
            className="absolute inset-x-0 top-0 h-20 [clip-path:polygon(45%_0,100%_0,100%_100%)] sm:left-auto sm:h-full sm:w-2/5 sm:[clip-path:polygon(100%_0,100%_100%,0_100%)]"
            style={{ backgroundColor: colors.extra.hex }}
          />
        )}
        <div className="relative sm:max-w-[60%]" data-testid="polish-words">
          <h1 className="text-balance break-words text-3xl font-bold leading-[1.05] font-stretch-expanded sm:text-5xl">
            {polish.name}
          </h1>
          <p className="mt-1.5 text-lg sm:text-xl">{polish.brand}</p>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <StatusChip status={polish.status} className="border-current bg-transparent text-current dark:border-current dark:bg-transparent dark:text-current" />
            <ProductCategoryPill category={polish.productCategory} />
            {isTopper && (
              <FinishBadges polish={polish} finishTypes={finishTypes} empty={<span>Topper</span>} />
            )}
            {isOwnedPolish(polish) && (polish.quantity ?? 1) > 1 && <span>{polish.quantity} bottles</span>}
            {displayHex && (
              <span>
                <span className="tabular-nums">{displayHex}</span>
                {colorSource && `, ${COLOR_SOURCE_WORDS[colorSource].text}`}
              </span>
            )}
            {polish.vendorHex && <AdminVendorHexSourceHint shadeId={polish.id} />}
          </div>
          {features.multiColor && isThermal(polish) && (
            <p className="mt-2 text-sm">
              {colors ? `${THERMAL_WORDS}. ${describeTwoColors(colors)}.` : THERMAL_WORDS}
            </p>
          )}
        </div>
      </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Not owned yet: adding it is the main action, with the same near-dupe check as the list. */}
            {!isOwnedPolish(polish) && polish.status !== "archived" && (
              <Button size="sm" disabled={adding || offline} onClick={() => void handleAdd("own")}>
                {adding ? "Adding…" : "Add to collection"}
              </Button>
            )}
            {!polish.status && (
              <Button variant="outline" size="sm" disabled={adding || offline} onClick={() => void handleAdd("wishlist")}>
                <Heart aria-hidden="true" />
                Wishlist
              </Button>
            )}
            {/* A catalog polish that is not on the user's list has nothing of theirs to edit. */}
            {(polish.status || polish.ownSubmitted) && (
              <Button
                variant="outline"
                size="sm"
                disabled={offline}
                onClick={() =>
                  router.push(
                    `/polishes/new?id=${polish.id}&returnTo=${encodeURIComponent(listHref)}`
                  )
                }
              >
                Edit
              </Button>
            )}
            {features.maniLog && (
              <LogManiButton polish={polish} onWearStatsChange={applyWearStats} disabled={offline} />
            )}
            {features.looks && canBeInLook(polish) && (
              <Button asChild variant="outline" size="sm">
                <Link href={looksWithPolishHref(polish.id)}>
                  <WandSparkles aria-hidden="true" />
                  Looks with this polish
                </Link>
              </Button>
            )}
            {canRebuy(polish) && (
              <Button variant="outline" size="sm" onClick={handleRebuy} disabled={rebuying || offline}>
                {rebuying ? "Adding…" : "Rebuy"}
              </Button>
            )}
            {polish.status && (
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive hover:text-destructive"
                onClick={handleDelete}
                disabled={deleting || offline}
              >
                {deleting ? "Removing…" : "Remove"}
              </Button>
            )}
            <BuyFromBrandLink
              url={polish.buyUrl}
              brand={polish.brand}
              name={polish.name}
              price={polish}
              variant="button"
            />
          </div>

      <PlaceLine polish={polish} disabled={offline} />

      {/* Admins only: sip a ground-truth hex from the catalog images (#351). Not mounted for others. */}
      <AdminHexSipSection key={`hex-sip-${polish.id}`} shadeId={polish.id} />

      {/* Admins only: product category override and the vendor listings' source JSON. */}
      <AdminCatalogSection
        key={`catalog-${polish.id}`}
        shadeId={polish.id}
        productCategory={polish.productCategory}
        onCategoryChange={(productCategory) => setPolish((current) => (current ? { ...current, productCategory } : current))}
      />

      {/* Wide screens: personal panels (photo, wear, dupes) beside the shade details. */}
      <div className={`grid items-start gap-6 ${hasSidePanels ? "lg:grid-cols-2" : ""}`}>
        {panelsFirst ? [sidePanels, details] : [details, sidePanels]}
      </div>
      <AddGuardDialog guard={activeGuard} onChoice={chooseGuard} returnTo={listHref} />
    </div>
  );
}

function DetailField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words font-medium">{children}</dd>
    </div>
  );
}

function toSimilarityPercent(distance: number): number {
  const maxDistance = 0.5;
  const normalized = 1 - distance / maxDistance;
  return Math.max(0, Math.min(100, Math.round(normalized * 100)));
}

function ColorMetricBar({
  label,
  value,
  markerPct,
  gradient,
}: {
  label: string;
  value: string;
  markerPct: number;
  gradient: string;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>{label}</span>
        <span>{value}</span>
      </div>
      <div className="relative h-3 rounded-full border border-border/70" style={{ background: gradient }}>
        <span
          aria-hidden
          className="absolute top-1/2 h-4 w-4 -translate-y-1/2 rounded-full border-2 border-white bg-black shadow-sm"
          style={{ left: `calc(${Math.max(0, Math.min(100, markerPct))}% - 8px)` }}
        />
      </div>
    </div>
  );
}
