"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ManicureWearStat, Polish, PolishDupesResponse } from "swatchwatch-shared";
import { isUntriedInventory, resolveDisplayHex, resolvePolishFinishes } from "swatchwatch-shared";
import { getPolish, getPolishDupes, deletePolish, listPolishes, updatePolish } from "@/lib/api";
import { hexToOklch, oklchToHex } from "@/lib/color-utils";
import { resolveFinishLabel } from "@/lib/finish-options";
import { POLISH_STATUS_LABELS, canRebuy, isOwnedPolish, formatPurchasePrice, rebuyUpdate } from "@/lib/inventory-status";
import { showArchivedToast } from "@/components/archived-toast";
import {
  DUPE_GRADE_META,
  FINISH_COMPATIBILITY_LABELS,
  dupeCalloutText,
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
import { BrandSpinner } from "@/components/brand-spinner";
import { ErrorState } from "@/components/error-state";
import { NailPhotoPanel } from "@/components/nail-photo-panel";
import { LogManiButton } from "@/components/log-mani-button";
import { WearHistoryPanel } from "@/components/wear-history-panel";
import { SHOW_NON_BETA_FEATURES } from "@/lib/app-nav";
import { AdminHexSipSection, AdminVendorHexSourceHint } from "@/components/admin-hex-sip-panel";
import { AdminCatalogSection } from "@/components/admin-catalog-panel";
import { canLogPolish, formatWornOn, toLocalIsoDate } from "@/lib/mani-log";
import { detailHref, returnToLabel, safeReturnTo } from "@/lib/detail-href";
import { toast } from "sonner";
import { currentCacheContext, readPolishDetail, removePolishDetail, writePolishDetail } from "@/lib/api-cache";
import { claimOfflineShown, isApiUnreachable, savedCopyAgeBucket, unreachableMessage } from "@/lib/offline";
import { trackCollectionOfflineShown } from "@/lib/metrics-events";
import { useOnlineRetry } from "@/hooks/use-online-retry";
import { SavedCopyBanner } from "@/components/saved-copy-banner";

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
  // Back link: the page the user came from (#348); same-origin relative paths only.
  const listHref = safeReturnTo(returnTo);
  const [polish, setPolish] = useState<Polish | null>(null);
  // Nearest shades to this one, ranked over the whole catalog by the API (`?nearHex=`), keyed
  // by the hex so a stale response never shows for another color.
  const [nearbyState, setNearbyState] = useState<{ hex: string; polishes: Polish[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Offline: the API is unreachable and an owned polish's saved copy is shown read-only.
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const offline = savedAt !== null;
  const { tick: retryTick, retry: retryNow } = useOnlineRetry();
  const [deleting, setDeleting] = useState(false);
  const [rebuying, setRebuying] = useState(false);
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
        const data = await getPolish(id);
        if (cancelled) return;
        setPolish(data);
        setError(null);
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
    // One extra row: the polish itself comes back first (distance 0).
    listPolishes({ nearHex: [validDisplayHex], pageSize: 6 })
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
    if (!polish || !confirm("Delete this polish from your collection?")) return;
    try {
      setDeleting(true);
      await deletePolish(polish.id);
      toast.success("Polish deleted", {
        description: `${polish.brand} ${polish.name} was removed from your collection.`,
      });
      router.push(listHref);
    } catch (err: unknown) {
      toast.error("Delete failed", {
        description: err instanceof Error ? err.message : "Failed to delete polish.",
      });
      setDeleting(false);
    }
  }

  if (!id) {
    return <ErrorState message="Missing polish ID." onRetry={() => router.push(listHref)} />;
  }

  if (loading) return <BrandSpinner label="Loading polish…" />;

  if (error || !polish) {
    return (
      <ErrorState
        message={error || "Polish not found"}
        onRetry={() => router.push(listHref)}
      />
    );
  }

  // Only panels that always render a card: WearHistoryPanel hides itself while loading or on error.
  const hasSidePanels = Boolean(polish.inventoryItemId || (dupes && dupeCallout));

  return (
    <div className="space-y-6">
      {savedAt !== null && (
        <SavedCopyBanner savedAt={savedAt} subject="polish" retrying={loading} onRetry={retryNow} />
      )}
      <nav className="flex items-center gap-2 text-sm text-muted-foreground">
        <Link href={listHref} className="hover:text-foreground">
          {returnToLabel(listHref)}
        </Link>
        <span>/</span>
        <span className="text-foreground">
          {polish.brand} — {polish.name}
        </span>
      </nav>

      <div
        className="relative overflow-hidden rounded-2xl p-6 sm:p-8"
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
              {displayHex && (
                <p className="mt-1 font-mono text-xs text-muted-foreground">{displayHex}</p>
              )}
              {/* Color sources */}
              {(polish.vendorHex || polish.detectedHex || polish.nameHex) && (
                <div className="mt-2 space-y-0.5">
                  {polish.vendorHex && (
                    <div className="flex items-center gap-1.5">
                      <ColorDot hex={polish.vendorHex} size="sm" />
                      <span className="text-[10px] text-muted-foreground">Vendor {polish.vendorHex}</span>
                      <AdminVendorHexSourceHint shadeId={polish.id} />
                    </div>
                  )}
                  {polish.detectedHex && (
                    <div className="flex items-center gap-1.5">
                      <ColorDot hex={polish.detectedHex} size="sm" />
                      <span className="text-[10px] text-muted-foreground">AI {polish.detectedHex}</span>
                    </div>
                  )}
                  {polish.nameHex && (
                    <div className="flex items-center gap-1.5">
                      <ColorDot hex={polish.nameHex} size="sm" />
                      <span className="text-[10px] text-muted-foreground">Name {polish.nameHex}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2 sm:justify-end">
            <BuyFromBrandLink
              url={polish.buyUrl}
              brand={polish.brand}
              name={polish.name}
              price={polish}
              variant="button"
            />
            {SHOW_NON_BETA_FEATURES && (
              <LogManiButton polish={polish} onWearStatsChange={applyWearStats} disabled={offline} />
            )}
            {canRebuy(polish) && (
              <Button variant="outline" size="sm" onClick={handleRebuy} disabled={rebuying || offline}>
                {rebuying ? "Adding…" : "Rebuy"}
              </Button>
            )}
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
            <Button
              variant="destructive"
              size="sm"
              onClick={handleDelete}
              disabled={deleting || offline}
            >
              {deleting ? "Deleting…" : "Delete"}
            </Button>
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
      <div className="min-w-0 space-y-6 lg:order-last">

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

      {SHOW_NON_BETA_FEATURES && canLogPolish(polish) && (
        <WearHistoryPanel
          key={`wear-history-${polish.id}`}
          shadeId={polish.id}
          wearCount={polish.wearCount ?? 0}
          logButton={<LogManiButton polish={polish} onWearStatsChange={applyWearStats} disabled={offline} />}
        />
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
              Owned shades within the match-image distance thresholds; a clearly different
              finish lowers the grade.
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
                  <span className="hidden font-mono text-xs text-muted-foreground sm:inline">
                    ΔE {dupe.distance.toFixed(3)}
                  </span>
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
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <p className="text-muted-foreground">Color</p>
              <p className="font-medium flex items-center gap-2">
                {isTopper ? (
                  <TopperSwatch size="md" />
                ) : (
                  <ColorDot
                    hex={displayHex}
                    size="md"
                    className="ring-2 ring-white/80 shadow-[0_0_0_1px_rgba(66,16,126,0.18),0_8px_20px_rgba(66,16,126,0.16)]"
                  />
                )}
                {isTopper ? "Topper (worn over another polish)" : polish.color}
                {displayHex && (
                  <span className="font-mono text-xs text-muted-foreground">
                    {displayHex}
                  </span>
                )}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground">
                {resolvePolishFinishes(polish).length > 1 ? "Finishes" : "Finish"}
              </p>
              <div className="font-medium">
                <FinishBadges polish={polish} finishTypes={finishTypes} empty="—" />
              </div>
            </div>
            <div>
              <p className="text-muted-foreground">Collection</p>
              <p className="font-medium">{polish.collection ?? "—"}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Size</p>
              <p className="font-medium">{polish.size ?? "—"}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Status</p>
              <p className="font-medium">
                {polish.status ? POLISH_STATUS_LABELS[polish.status] : "Not in collection"}
                {polish.isUntried ? " · Untried" : ""}
              </p>
            </div>
            {SHOW_NON_BETA_FEATURES && canLogPolish(polish) && (
              <div>
                <p className="text-muted-foreground">Worn</p>
                <p className="font-medium">
                  {polish.wearCount
                    ? `${polish.wearCount}× · last ${formatWornOn(
                        (polish.lastWornAt ?? "").slice(0, 10),
                        toLocalIsoDate(new Date())
                      )}`
                    : "Not logged yet"}
                </p>
                <Link
                  href={`/manis?log=${polish.id}`}
                  className="text-xs text-primary hover:underline"
                >
                  Log a mani with this polish
                </Link>
              </div>
            )}
            <div>
              <p className="text-muted-foreground">Quantity</p>
              <p className="font-medium">{polish.quantity ?? 1}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Purchase price</p>
              <p className="font-medium">
                {formatPurchasePrice(polish.purchasePrice, polish.purchaseCurrency) ?? "—"}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground">Rating</p>
              <p className="font-medium text-base">
                {polish.rating
                  ? "★".repeat(polish.rating) + "☆".repeat(5 - polish.rating)
                  : "Not rated"}
              </p>
            </div>
          </div>

          {detailImageUrls.length > 0 && (
            <>
              <Separator />
              <div>
                <p className="mb-2 text-sm text-muted-foreground">Images</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {detailImageUrls.map((imageUrl, index) => (
                    <a
                      key={`${imageUrl}-${index}`}
                      href={imageUrl}
                      target="_blank"
                      rel="noreferrer"
                      title="Open image"
                      className="relative inline-block h-36 w-full overflow-hidden rounded-lg border"
                    >
                      <SwatchThumbnail
                        src={imageUrl}
                        displaySize={256}
                        alt={`${polish.brand} ${polish.name} image ${index + 1}`}
                        className="absolute inset-0 size-full object-cover transition-opacity hover:opacity-90"
                      />
                    </a>
                  ))}
                </div>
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
                <p className="text-sm">{polish.notes}</p>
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
            <CardTitle>Color Profile</CardTitle>
            <CardDescription>
              Perceptual OKLCH breakdown for this shade.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border bg-muted/30 px-3 py-2">
                <p className="text-xs text-muted-foreground">Lightness (L)</p>
                <p className="font-semibold">{colorProfile.oklch.L.toFixed(3)}</p>
              </div>
              <div className="rounded-lg border bg-muted/30 px-3 py-2">
                <p className="text-xs text-muted-foreground">Chroma (C)</p>
                <p className="font-semibold">{colorProfile.oklch.C.toFixed(3)}</p>
              </div>
              <div className="rounded-lg border bg-muted/30 px-3 py-2">
                <p className="text-xs text-muted-foreground">Hue (h)</p>
                <p className="font-semibold">{Math.round(colorProfile.hue)}°</p>
              </div>
            </div>

            <ColorMetricBar
              label="Lightness"
              value={`${colorProfile.lightnessPct}%`}
              markerPct={colorProfile.lightnessPct}
              gradient="linear-gradient(to right, #0B0B10 0%, #F8F8FC 100%)"
            />
            <ColorMetricBar
              label="Chroma"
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
            <CardTitle>Related Shades</CardTitle>
            <CardDescription>
              Closest matches in your inventory by perceptual color distance.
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
                  <Badge variant="outline" className="shrink-0">
                    {toSimilarityPercent(distance)}% match
                  </Badge>
                </Link>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
      </div>
      </div>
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
