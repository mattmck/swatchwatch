"use client";

import { useState, useEffect, useMemo, useRef, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ManicureWearStat, Polish, PolishDupesResponse } from "swatchwatch-shared";
import { COLOR_FAMILY_LABELS, canBeInLook, isEstimatedDisplayHex, isUntriedInventory, resolveDisplayHex, resolvePolishFinishes } from "swatchwatch-shared";
import { ChevronLeft, Heart, WandSparkles } from "lucide-react";
import { ApiError, getPolish, getPolishDupes, deletePolish, listPolishes, updatePolish } from "@/lib/api";
import { hexToOklch, oklchToHex } from "@/lib/color-utils";
import { resolveFinishLabel } from "@/lib/finish-options";
import { canRebuy, isOwnedPolish, formatPurchasePrice, quantityChangeUpdate, rebuyUpdate } from "@/lib/inventory-status";
import { showArchivedToast } from "@/components/archived-toast";
import { onPolishChanged } from "@/lib/polish-changes";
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
import { StatusChip } from "@/components/status-chip";
import { AddGuardDialog } from "@/components/add-guard-dialog";
import { useAddGuard } from "@/hooks/use-add-guard";
import { shadeGuardKey, wishlistInsteadUpdate, type AddGuardIntent } from "@/lib/add-guard";
import { statusChangeEvent } from "@/lib/collection-actions";
import { trackEvent } from "@/lib/telemetry";
import { cn } from "@/lib/utils";
import { BrandSpinner } from "@/components/brand-spinner";
import { CatalogMatchBanner } from "@/components/catalog-match-banner";
import { ErrorState } from "@/components/error-state";
import { NailPhotoPanel } from "@/components/nail-photo-panel";
import { LogManiButton } from "@/components/log-mani-button";
import { WearHistoryPanel } from "@/components/wear-history-panel";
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
import { useOnlineRetry } from "@/hooks/use-online-retry";
import { usePageTitle } from "@/hooks/use-page-title";
import { SavedCopyBanner } from "@/components/saved-copy-banner";

/** Pictures shown before "Show all"; some catalog shades have thirty. */
const IMAGES_SHOWN = 6;

/** Where the shown color comes from, in the order `resolveDisplayHex` prefers it. */
function colorSourceLabel(polish: Pick<Polish, "vendorHex" | "detectedHex">): string {
  if (polish.vendorHex) return "from the brand";
  if (polish.detectedHex) return "read from a picture";
  return "guessed from the name";
}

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
  justArchived = false,
}: {
  id: string;
  returnTo?: string | null;
  /** The edit form just archived this polish (saved with 0 bottles): offer reason / Undo. */
  justArchived?: boolean;
}) {
  const router = useRouter();
  const { finishTypes } = useReferenceData();
  const features = useUserFeatures();
  // Back link: the page the user came from (#348); same-origin relative paths only.
  const listHref = safeReturnTo(returnTo);
  const [polish, setPolish] = useState<Polish | null>(null);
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
              : err instanceof Error ? err.message : "Failed to load polish"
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
  // is dropped so a reload doesn't offer it again.
  useEffect(() => {
    if (!justArchived || !polish || archivedToastShown.current) return;
    archivedToastShown.current = true;
    if (polish.status === "archived") {
      showArchivedToast({ polish, onUpdated: (updated) => setPolish((current) => ({ ...current, ...updated })) });
    }
    const params = new URLSearchParams(window.location.search);
    params.delete("archived");
    router.replace(`${window.location.pathname}?${params.toString()}`);
  }, [justArchived, polish, router]);

  // A topper has no single color (#349, D-D): no hex-driven hero, color profile or related shades.
  const isTopper = showsTopperSwatch(polish?.productCategory);
  const displayHex = polish && !isTopper ? resolveDisplayHex(polish) : undefined;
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
    setPolish((current) => {
      if (!current) return current;
      const stat = stats.find((s) => s.shadeId === current.id);
      if (!stat) return current;
      const next = { ...current, wearCount: stat.wearCount, lastWornAt: stat.lastWornAt, triedAt: stat.triedAt };
      return { ...next, isUntried: isUntriedInventory(next) };
    });
  }

  /** Rebuy: move an archived polish to the wishlist on purpose (never automatic). */
  async function handleRebuy() {
    if (!polish) return;
    try {
      setRebuying(true);
      const updated = await updatePolish(polish.id, rebuyUpdate());
      setPolish((current) => ({ ...current, ...updated }));
      toast.success("Added to your wishlist", { description: `${polish.brand} ${polish.name}` });
    } catch (err: unknown) {
      toast.error("Rebuy failed", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setRebuying(false);
    }
  }

  async function handleDelete() {
    if (!polish || !confirm(`Remove ${polish.brand} ${polish.name}? Your notes and rating for it go too.`)) return;
    try {
      setDeleting(true);
      await deletePolish(polish.id);
      toast.success("Polish removed", {
        description: `${polish.brand} ${polish.name} is no longer on your list.`,
      });
      router.push(listHref);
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
          const change = finalIntent === "wishlist" ? wishlistInsteadUpdate() : quantityChangeUpdate(polish, 1);
          const updated = await updatePolish(polish.id, change);
          setPolish((current) => ({ ...current, ...updated }));
          trackEvent(
            "collection.status_changed",
            statusChangeEvent(polish.status, finalIntent === "wishlist" ? "wishlist" : "owned", "quick-action")
          );
          toast.success(finalIntent === "wishlist" ? "Added to your wishlist" : "Added to your collection", {
            description: label,
          });
        } catch (err: unknown) {
          toast.error("Couldn’t add the polish", { description: loadErrorMessage(err, "Try again.") });
        } finally {
          setAdding(false);
        }
      },
    });
  }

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

  return (
    <div className="space-y-4 sm:space-y-6">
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

      <div
        className="relative overflow-hidden rounded-2xl border border-border/60 p-5 sm:p-8"
        style={{
          background: displayHex
            ? `linear-gradient(135deg, ${displayHex}33 0%, ${displayHex}11 100%)`
            : undefined,
        }}
      >
        <div
          aria-hidden
          className="pointer-events-none absolute -right-10 -top-10 size-40 rounded-full opacity-30 blur-3xl"
          style={{ background: displayHex || "transparent" }}
        />
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-center gap-4">
            {isTopper ? (
              <TopperSwatch size="lg" className="size-16 rounded-xl shadow-lg ring-2 ring-white/50" />
            ) : (
              <div
                className="size-16 shrink-0 rounded-xl shadow-lg ring-2 ring-white/50"
                style={{ backgroundColor: displayHex || "#ccc" }}
              />
            )}
            <div className="min-w-0">
              <h1 className="heading-page break-words">
                {polish.name}
                <ProductCategoryPill category={polish.productCategory} className="ml-2 align-middle" />
              </h1>
              <p className="text-muted-foreground">{polish.brand}</p>
              {isTopper && (
                <div className="mt-1">
                  <FinishBadges polish={polish} finishTypes={finishTypes} empty={<span className="text-xs text-muted-foreground">Topper</span>} />
                </div>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <StatusChip status={polish.status} />
                {isOwnedPolish(polish) && (polish.quantity ?? 1) > 1 && <span>{polish.quantity} bottles</span>}
                {displayHex && (
                  <span>
                    <span className="font-mono">{displayHex}</span>, {colorSourceLabel(polish)}
                  </span>
                )}
                {polish.vendorHex && <AdminVendorHexSourceHint shadeId={polish.id} />}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 sm:justify-end">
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
            <BuyFromBrandLink
              url={polish.buyUrl}
              brand={polish.brand}
              name={polish.name}
              price={polish}
              variant="button"
            />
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
          </div>
        </div>
      </div>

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
      {hasSidePanels && (
      <div className={cn("min-w-0 space-y-6 lg:order-last", isOwnedPolish(polish) && "order-last")}>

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
          vendorHex={polish.vendorHex}
          detectedHex={polish.detectedHex}
          nameHex={polish.nameHex}
        />
      )}

      {features.maniLog && polish.status && (
        <WearHistoryPanel
          key={`wear-history-${polish.id}`}
          shadeId={polish.id}
          wearCount={polish.wearCount ?? 0}
          logButton={<LogManiButton polish={polish} onWearStatsChange={applyWearStats} disabled={offline} />}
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
          <span
            aria-hidden
            className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-emerald-300 via-brand-lilac to-amber-300"
          />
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
                  className="flex items-center gap-3 rounded-lg border px-3 py-2 transition-colors hover:bg-brand-pink-light/15"
                >
                  <span className="flex shrink-0 items-center" aria-hidden>
                    {isTopper ? (
                      <TopperSwatch size="md" className="ring-2 ring-white/80" />
                    ) : (
                      <ColorDot hex={displayHex} size="md" className="ring-2 ring-white/80" />
                    )}
                    {isTopper ? (
                      <TopperSwatch size="md" className="-ml-2 ring-2 ring-white/80" />
                    ) : (
                      <ColorDot hex={dupe.displayHex} size="md" className="-ml-2 ring-2 ring-white/80" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{dupe.name}</p>
                    <p className="truncate text-sm text-muted-foreground">
                      {dupe.brand}
                      {dupe.finishes.length > 0
                        ? ` · ${dupe.finishes.map((finish) => resolveFinishLabel(finish, finishTypes)).join(", ")}`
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
      )}

      <div className="min-w-0 space-y-6">
      <Card className="relative overflow-hidden">
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-brand-pink-soft via-brand-lilac to-brand-purple"
        />
        <CardHeader>
          <CardTitle>Details</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <dl className="grid grid-cols-2 gap-4 text-sm">
            <DetailField label="Color">
              <span className="flex items-center gap-2">
                {isTopper ? <TopperSwatch size="md" /> : <ColorDot hex={displayHex} size="md" className="shrink-0" />}
                {isTopper ? "Topper (worn over another polish)" : colorName(polish)}
              </span>
            </DetailField>
            <DetailField label={resolvePolishFinishes(polish).length > 1 ? "Finishes" : "Finish"}>
              <FinishBadges polish={polish} finishTypes={finishTypes} empty="Not known yet" />
            </DetailField>
            {polish.collection && <DetailField label="Collection">{polish.collection}</DetailField>}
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
                {canLogPolish(polish) && (
                  <Link
                    href={`/manis?log=${polish.id}`}
                    className="flex items-center text-xs font-normal text-primary hover:underline pointer-coarse:min-h-11"
                  >
                    Log a mani with this polish
                  </Link>
                )}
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
          <span
            aria-hidden
            className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-brand-lilac via-brand-pink-soft to-brand-purple"
          />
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
          <span
            aria-hidden
            className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-brand-purple via-brand-lilac to-brand-pink-soft"
          />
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
                  className="flex items-center gap-3 rounded-lg border px-3 py-2 transition-colors hover:bg-brand-pink-light/15"
                >
                  <ColorDot
                    hex={resolveDisplayHex(related)}
                    size="md"
                    className="ring-2 ring-white/80 shadow-[0_0_0_1px_rgba(66,16,126,0.18),0_8px_18px_rgba(66,16,126,0.14)]"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{related.name}</p>
                    <p className="truncate text-sm text-muted-foreground">
                      {related.brand}
                      {resolvePolishFinishes(related).length > 0
                        ? ` · ${resolvePolishFinishes(related).map((finish) => resolveFinishLabel(finish, finishTypes)).join(", ")}`
                        : ""}
                    </p>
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
        <span className="font-mono">{value}</span>
      </div>
      <div className="relative h-3 overflow-hidden rounded-full border border-border/70 bg-muted/40">
        <div className="absolute inset-0" style={{ background: gradient }} />
        <span
          aria-hidden
          className="absolute top-1/2 h-4 w-4 -translate-y-1/2 rounded-full border-2 border-white bg-brand-purple shadow-sm"
          style={{ left: `calc(${Math.max(0, Math.min(100, markerPct))}% - 8px)` }}
        />
      </div>
    </div>
  );
}
