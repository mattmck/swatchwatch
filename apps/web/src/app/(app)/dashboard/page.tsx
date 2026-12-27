"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import type { CollectionStatsResponse, Polish } from "swatchwatch-shared";
import { resolveDisplayHex, resolvePolishFinishes } from "swatchwatch-shared";
import {
  forgetCollectionStatsInFlight,
  getCollectionStats,
  getCurrentUserId,
  listAllPolishes,
  listPolishes,
} from "@/lib/api";
import { COLLECTION_HREF } from "@/lib/app-nav";
import { untriedSummary } from "@/lib/collection-stats";
import { onManisChanged } from "@/lib/mani-changes";
import { wishlistValueViewFromTotals, type WishlistValueView } from "@/lib/wishlist-value";
import { averageRating, isOwnedPolish, summarizeCollection } from "@/lib/inventory-status";
import { resolveFinishLabel } from "@/lib/finish-options";
import { loadErrorMessage } from "@/lib/offline";
import { cn } from "@/lib/utils";
import { trackEvent } from "@/lib/telemetry";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { FinishBadges } from "@/components/finish-badges";
import { useReferenceData } from "@/hooks/use-reference-data";
import { useRefreshable, type Refreshable } from "@/hooks/use-refreshable";
import { ColorDot } from "@/components/color-dot";
import { BrandSpinner } from "@/components/brand-spinner";
import { ErrorState } from "@/components/error-state";
import { AddPolishMenu } from "@/components/add-polish-menu";
import { PickForMeCard } from "@/components/pick-for-me";
import { InstallPrompt } from "@/components/install-prompt";
import { GettingStarted } from "@/components/getting-started";
import { CollectionStatsSection } from "@/components/stats/collection-stats-section";
import type { LucideIcon } from "lucide-react";
import { Building2, ChevronRight, Droplets, FlaskConical, Heart, Sparkles } from "lucide-react";
import { detailHref } from "@/lib/detail-href";
import { useUserFeatures } from "@/lib/use-user-features";
import { ONBOARDING_SHOW_BELOW } from "@/lib/onboarding";

type StatCard = {
  key: string;
  label: string;
  value: string;
  subText: string;
  icon: LucideIcon;
  /** The filtered list behind the number. */
  href?: string;
  /** Accessible name for the link (defaults to the label). */
  linkLabel?: string;
};

interface Wishlist {
  count: number;
  /** Brand list-price totals of every wishlist row (per currency, unpriced counted). */
  value: WishlistValueView | null;
}

/**
 * The wishlist count and its brand list-price totals come summed from the collection stats (the
 * same request the stats section makes, shared while in flight), never from paging through every
 * wishlist row. If stats fail, a one-row page still gives the count.
 */
async function loadWishlist(): Promise<Wishlist> {
  const stats = await getCollectionStats().catch(() => null);
  // `wishlist` may be missing from a stats response cached before the API added it.
  if (stats?.wishlist) {
    const { count, listPrices } = stats.wishlist;
    return { count, value: wishlistValueViewFromTotals(count, listPrices) };
  }
  return { count: (await listPolishes({ status: ["wishlist"], page: 1, pageSize: 1 })).total, value: null };
}

/**
 * The number of the "Worn vs waiting" panel and of the list it links to (#1003): color polishes and
 * toppers only, from the stats, so all three agree.
 */
function untriedCard({ data, error }: Refreshable<CollectionStatsResponse>): StatCard {
  const card = { key: "untried", label: "Untried", icon: FlaskConical, href: "/polishes?status=owned&untried=1" };
  if (!data) {
    const state = error ? "Could not be loaded" : "Loading…";
    const spoken = error ? "could not be loaded" : "loading";
    return { ...card, value: "—", subText: state, linkLabel: `Untried: ${spoken}. View untried polishes` };
  }
  const untried = untriedSummary(data);
  if (!untried) return { ...card, value: "—", subText: "No color polishes yet", linkLabel: "Untried polishes" };
  return {
    ...card,
    value: untried.percent,
    subText: untried.detail,
    linkLabel: `Untried: ${untried.percent}, ${untried.detail}. View untried polishes`,
  };
}

function wishlistCard(wishlist: Wishlist | "loading" | "failed"): StatCard {
  const card = { key: "wishlist", label: "Wishlist", icon: Heart, href: "/polishes?status=wishlist" };
  if (typeof wishlist === "string") {
    const subText = wishlist === "loading" ? "Loading…" : "Could not be loaded";
    const spoken = wishlist === "loading" ? "loading" : "could not be loaded";
    return { ...card, value: "—", subText, linkLabel: `Wishlist: ${spoken}. View wishlist` };
  }
  const { count, value } = wishlist;
  return {
    ...card,
    value: count.toLocaleString(),
    subText: (count > 0 ? value?.amounts : null) ?? (count === 1 ? "Polish you want next" : "Polishes you want next"),
    linkLabel: `Wishlist: ${count.toLocaleString()} ${count === 1 ? "polish" : "polishes"}. View wishlist`,
  };
}

export default function DashboardPage() {
  const { finishTypes } = useReferenceData();
  const features = useUserFeatures();
  const [polishes, setPolishes] = useState<Polish[]>([]);
  const [wishlist, setWishlist] = useState<Wishlist | "loading" | "failed">("loading");
  // Keys the getting-started dismissal per user; null (lookup failed) falls back to one shared key,
  // undefined is not known yet.
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const stats = useRefreshable(getCollectionStats, "Please try again.");
  const { refresh: refreshStats } = stats;

  // A mani logged or undone here (or undone from a toast of another page) changes the wear numbers.
  useEffect(
    () =>
      onManisChanged(() => {
        forgetCollectionStatsInFlight();
        refreshStats();
      }),
    [refreshStats]
  );

  useEffect(() => {
    async function fetchData() {
      try {
        setLoading(true);
        setError(null);
        // Started together, but the page waits for the collection only: one slow call (a server
        // instance still starting) must not hold back the rest (#878).
        const userIdLoad = getCurrentUserId()
          .catch(() => null)
          .then((id) => setUserId(id === null ? null : String(id)));
        const wishlistLoad = loadWishlist();
        wishlistLoad.then(setWishlist, () => setWishlist("failed"));

        // Owned rows only: the dashboard never needs the shared catalog, and the
        // catalog is orders of magnitude larger than any user's collection.
        const response = await listAllPolishes({
          status: ["owned"],
          sortBy: "createdAt",
          sortOrder: "desc",
        });
        const owned = response.filter(isOwnedPolish);
        // The getting-started card leads a new user's page and depends on both, so wait for them
        // instead of moving the page when they arrive.
        if (owned.length < ONBOARDING_SHOW_BELOW) await Promise.all([wishlistLoad, userIdLoad]);
        setPolishes(owned);
        // Sprint 1 success metric: how much of the collection carries status/tried data.
        wishlistLoad.then(
          ({ count }) => {
            const summary = summarizeCollection(owned, count);
            trackEvent("collection.summary", {
              owned: summary.owned,
              untried: summary.untried,
              untriedPercent: summary.untriedPercent,
              wishlist: summary.wishlist,
            });
          },
          () => {}
        );
      } catch (err: unknown) {
        setError(loadErrorMessage(err, "Your collection could not be loaded. Try again."));
      } finally {
        setLoading(false);
      }
    }
    fetchData();
  }, []);

  if (loading || error) {
    return (
      <div className="space-y-6">
        <h1 className="heading-page">Dashboard</h1>
        {error ? (
          <ErrorState message={error} onRetry={() => window.location.reload()} />
        ) : (
          <BrandSpinner label="Loading your collection…" />
        )}
      </div>
    );
  }

  const totalPolishes = polishes.length;
  // A brand-new user gets the getting-started checklist instead of a wall of zeros and empty cards.
  const hasNothing = totalPolishes === 0 && typeof wishlist !== "string" && wishlist.count === 0;
  const uniqueBrands = new Set(polishes.map((p) => p.brand)).size;
  const rating = averageRating(polishes);
  // Multi-finish shades count once toward each of their finishes.
  const finishCounts = polishes.reduce((acc, polish) => {
    for (const finish of resolvePolishFinishes(polish)) {
      acc[finish] = (acc[finish] || 0) + 1;
    }
    return acc;
  }, {} as Record<string, number>);
  const topFinishes = Object.entries(finishCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);
  const leadingFinish = topFinishes[0];

  const recentPolishes = [...polishes]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 5);

  const statCards: StatCard[] = [
    {
      key: "total",
      label: "Polishes",
      value: totalPolishes.toLocaleString(),
      subText: rating ? `${rating.average.toFixed(1)}★ average, ${rating.count.toLocaleString()} rated` : "In your collection",
      icon: Droplets,
      href: COLLECTION_HREF,
      linkLabel: `Polishes: ${totalPolishes.toLocaleString()}. View your collection`,
    },
    {
      key: "brands",
      label: "Brands",
      value: uniqueBrands.toLocaleString(),
      subText: "In your collection",
      icon: Building2,
    },
    {
      key: "finish",
      label: "Top finish",
      value: leadingFinish ? resolveFinishLabel(leadingFinish[0], finishTypes) : "—",
      subText: leadingFinish
        ? `${leadingFinish[1].toLocaleString()} ${leadingFinish[1] === 1 ? "polish" : "polishes"}`
        : "No finishes recorded yet",
      icon: Sparkles,
    },
    wishlistCard(wishlist),
    // Polishes are marked as tried through the mani log.
    ...(features.stats && features.maniLog ? [untriedCard(stats)] : []),
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="heading-page">Dashboard</h1>
        {/* A new user's one primary action is the checklist's first step, so this one steps back. */}
        <AddPolishMenu triggerVariant={hasNothing ? "outline" : "default"} />
      </div>

      <InstallPrompt />

      {userId !== undefined && <GettingStarted ownedPolishes={polishes} userId={userId} />}

      {!hasNothing && (
        // Four or five tiles; a fifth takes the whole row on a phone, so the grid has no hole.
        <div className="grid grid-cols-2 gap-3 *:last:odd:col-span-2 sm:gap-4 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none lg:*:last:odd:col-span-1">
          {statCards.map((card) => (
            <StatTile key={card.key} card={card} />
          ))}
        </div>
      )}

      {totalPolishes > 0 && (
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
          <Card className="gap-3">
            <CardHeader className="px-5">
              <CardTitle>Recently added</CardTitle>
            </CardHeader>
            <CardContent className="px-3">
              <ul>
                {recentPolishes.map((polish) => (
                  <li key={polish.id}>
                    <Link
                      href={detailHref(polish.id)}
                      className="flex min-h-14 items-center gap-3 rounded-lg px-2 py-2 outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <ColorDot hex={resolveDisplayHex(polish)} size="md" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{polish.name}</p>
                        <p className="truncate text-sm text-muted-foreground">{polish.brand}</p>
                      </div>
                      <FinishBadges polish={polish} finishTypes={finishTypes} max={1} className="shrink-0 justify-end" />
                    </Link>
                  </li>
                ))}
              </ul>
              <Button variant="outline" className="mx-2 mt-3" asChild>
                <Link href={COLLECTION_HREF}>View my collection</Link>
              </Button>
            </CardContent>
          </Card>

          <div className="space-y-6">
            <PickForMeCard polishes={polishes} />

            {topFinishes.length > 0 && (
              <Card className="gap-4">
                <CardHeader className="px-5">
                  <CardTitle>Your top finishes</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 px-5">
                  {topFinishes.map(([finish, count]) => (
                    <div key={finish} className="flex items-center gap-3 text-sm">
                      <span className="w-24 truncate">{resolveFinishLabel(finish, finishTypes)}</span>
                      <div className="h-3 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                        <div
                          className="h-full rounded-full bg-primary"
                          style={{ width: `${(count / totalPolishes) * 100}%` }}
                        />
                      </div>
                      <span className="w-10 text-right tabular-nums text-muted-foreground">{count.toLocaleString()}</span>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      )}

      {/* Spend, wear and cost-per-wear panels (#271). */}
      {features.stats && <CollectionStatsSection stats={stats} owned={polishes} />}
    </div>
  );
}

function StatTile({ card }: { card: StatCard }) {
  const tile = (
    <Card
      className={cn(
        "h-full gap-0 border-brand-purple/20 px-4 py-3 sm:px-5 sm:py-4",
        card.href && "transition-colors group-hover:border-brand-purple/50 group-hover:bg-accent/40"
      )}
    >
      <p className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
        <card.icon className="size-4 shrink-0 text-brand-purple dark:text-brand-lilac" aria-hidden="true" />
        {card.label}
        {card.href && <ChevronRight className="ml-auto size-4 shrink-0" aria-hidden="true" />}
      </p>
      <p className="mt-1 truncate text-2xl font-bold leading-tight tabular-nums text-brand-purple-deep sm:text-3xl dark:text-brand-lilac">
        {card.value}
      </p>
      <p className="mt-0.5 text-xs text-muted-foreground">{card.subText}</p>
    </Card>
  );
  if (!card.href) return tile;
  return (
    <Link
      href={card.href}
      aria-label={card.linkLabel ?? card.label}
      className="group block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      {tile}
    </Link>
  );
}
