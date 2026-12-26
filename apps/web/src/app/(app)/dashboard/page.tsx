"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import type { CollectionStatsResponse, OwnedSummaryStats, Polish } from "swatchwatch-shared";
import { resolveDisplayHex, resolvePolishFinishes, summarizeOwned } from "swatchwatch-shared";
import { getCollectionStats, getCurrentUserId, listPolishes } from "@/lib/api";
import { wishlistValueViewFromTotals, type WishlistValueView } from "@/lib/wishlist-value";
import { resolveFinishLabel } from "@/lib/finish-options";
import { loadErrorMessage } from "@/lib/offline";
import { trackEvent } from "@/lib/telemetry";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useReferenceData } from "@/hooks/use-reference-data";
import { PolishTip } from "@/components/polish-tip";
import { CollectionRack, CollectionRackSkeleton } from "@/components/collection-rack";
import { ErrorState } from "@/components/error-state";
import { AddPolishMenu } from "@/components/add-polish-menu";
import { PickForMeCard } from "@/components/pick-for-me";
import { InstallPrompt } from "@/components/install-prompt";
import { GettingStarted } from "@/components/getting-started";
import { CollectionStatsSection } from "@/components/stats/collection-stats-section";
import { showsTopperSwatch } from "@/components/product-category";
import { detailHref } from "@/lib/detail-href";
import { SHOW_NON_BETA_FEATURES } from "@/lib/app-nav";
import { ONBOARDING_SHOW_BELOW } from "@/lib/onboarding";

type StatCard = {
  key: string;
  label: string;
  value: string;
  subText: string;
  /** The filtered list behind the number. */
  href?: string;
  /** Accessible name for the link (defaults to the label). */
  linkLabel?: string;
};

const COLLECTION_HREF = "/polishes?status=owned";

interface Wishlist {
  count: number;
  /** Brand list-price totals of every wishlist row (per currency, unpriced counted). */
  value: WishlistValueView | null;
}

/** The newest polishes the page loads itself; a collection no larger than this needs no stats to show. */
const NEWEST_LOADED = 20;

/** The wishlist from the stats. If they failed, a one-row page still gives the count. */
async function wishlistFrom(stats: CollectionStatsResponse | null): Promise<Wishlist> {
  // `wishlist` may be missing from a stats response cached before the API added it.
  if (stats?.wishlist) {
    const { count, listPrices } = stats.wishlist;
    return { count, value: wishlistValueViewFromTotals(count, listPrices) };
  }
  return { count: (await listPolishes({ status: ["wishlist"], page: 1, pageSize: 1 })).total, value: null };
}

function summaryOf(polishes: readonly Polish[]): OwnedSummaryStats {
  return summarizeOwned(
    polishes.map((polish) => ({
      brand: polish.brand,
      rating: polish.rating ?? null,
      finish: polish.finish ?? null,
      finishes: polish.finishes ?? null,
      family: polish.colorFamily ?? null,
      category: polish.productCategory ?? null,
      hex: resolveDisplayHex(polish) ?? null,
    }))
  );
}

function wishlistCard(wishlist: Wishlist | "loading" | "failed"): StatCard {
  const card = { key: "wishlist", label: "Wishlist", href: "/polishes?status=wishlist" };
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
  /** The newest `NEWEST_LOADED` owned polishes, newest first, and how many there are in all. */
  const [newest, setNewest] = useState<Polish[]>([]);
  const [totalPolishes, setTotalPolishes] = useState(0);
  const [owned, setOwned] = useState<OwnedSummaryStats | "loading" | "failed">("loading");
  const [untried, setUntried] = useState<CollectionStatsResponse["untried"] | null>(null);
  const [wishlist, setWishlist] = useState<Wishlist | "loading" | "failed">("loading");
  // Keys the getting-started dismissal per user; null (lookup failed) falls back to one shared key,
  // undefined is not known yet.
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
        const statsLoad = getCollectionStats().catch(() => null);
        statsLoad.then((stats) => setUntried(stats?.untried ?? null));
        const wishlistLoad = statsLoad.then(wishlistFrom);
        wishlistLoad.then(setWishlist, () => setWishlist("failed"));

        const response = await listPolishes({
          status: ["owned"],
          sortBy: "createdAt",
          sortOrder: "desc",
          page: 1,
          pageSize: NEWEST_LOADED,
        });
        const total = response.total;
        const whole = total <= response.polishes.length ? summaryOf(response.polishes) : null;
        if (whole) setOwned(whole);
        else statsLoad.then((stats) => setOwned(stats?.owned ?? "failed"));
        // The getting-started card leads a new user's page and depends on both, so wait for them
        // instead of moving the page when they arrive.
        if (total < ONBOARDING_SHOW_BELOW) await Promise.all([wishlistLoad, userIdLoad]);
        setNewest(response.polishes);
        setTotalPolishes(total);
        // Sprint 1 success metric: how much of the collection carries status/tried data.
        Promise.all([statsLoad, wishlistLoad]).then(
          ([stats, { count }]) => {
            if (!stats) return;
            trackEvent("collection.summary", {
              owned: stats.untried.owned,
              untried: stats.untried.untried,
              untriedPercent: stats.untried.percent,
              wishlist: count,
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
          <CollectionRackSkeleton label="Loading your collection…" />
        )}
      </div>
    );
  }

  // A brand-new user gets the getting-started checklist instead of a wall of zeros and empty cards.
  const hasNothing = totalPolishes === 0 && typeof wishlist !== "string" && wishlist.count === 0;
  const summary = typeof owned === "string" ? null : owned;
  const pending = owned === "loading" ? "Loading…" : "Could not be loaded";
  // Multi-finish shades count once toward each of their finishes.
  const topFinishes = summary?.finishes.slice(0, 4) ?? [];
  const leadingFinish = topFinishes[0];
  const recentPolishes = newest.slice(0, 5);

  const statCards: StatCard[] = [
    {
      key: "total",
      label: "Polishes",
      value: totalPolishes.toLocaleString(),
      subText: summary?.rating.average
        ? `${summary.rating.average.toFixed(1)}★ average, ${summary.rating.count.toLocaleString()} rated`
        : "In your collection",
      href: COLLECTION_HREF,
      linkLabel: `Polishes: ${totalPolishes.toLocaleString()}. View your collection`,
    },
    {
      key: "brands",
      label: "Brands",
      value: summary ? summary.brands.toLocaleString() : "—",
      subText: summary ? "In your collection" : pending,
    },
    {
      key: "finish",
      label: "Top finish",
      value: leadingFinish ? resolveFinishLabel(leadingFinish.finish, finishTypes) : "—",
      subText: leadingFinish
        ? `${leadingFinish.count.toLocaleString()} ${leadingFinish.count === 1 ? "polish" : "polishes"}`
        : summary
          ? "No finishes recorded yet"
          : pending,
    },
    wishlistCard(wishlist),
    // Wear is outside the beta.
    ...(SHOW_NON_BETA_FEATURES
      ? [
          {
            key: "untried",
            label: "Untried",
            value: untried?.percent == null ? "—" : `${Math.round(untried.percent)}%`,
            subText:
              untried?.percent == null
                ? "Own a polish to track what you've tried"
                : `${untried.untried.toLocaleString()} of ${untried.owned.toLocaleString()} owned never tried`,
            href: "/polishes?status=owned&untried=1",
            linkLabel: untried ? `Untried: ${untried.untried} polishes. View untried polishes` : "Untried polishes",
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-6 sm:space-y-8">
      <div className="flex items-center justify-between gap-3">
        <h1 className="heading-page">Dashboard</h1>
        {/* A new user's one primary action is the checklist's first step, so this one steps back. */}
        <AddPolishMenu triggerVariant={hasNothing ? "outline" : "default"} />
      </div>

      <InstallPrompt />

      {userId !== undefined && <GettingStarted ownedPolishes={newest} ownedCount={totalPolishes} userId={userId} />}

      {summary ? <CollectionRack owned={summary} /> : owned === "loading" && <CollectionRackSkeleton label="Loading your colors…" />}

      {!hasNothing && (
        <div className="grid grid-cols-2 gap-x-6 border-y border-border sm:grid-cols-4">
          {statCards.map((card) => (
            <StatTile key={card.key} card={card} />
          ))}
        </div>
      )}

      {totalPolishes > 0 && (
        <>
          <section aria-labelledby="recently-added" className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2 id="recently-added" className="heading-section">
                Recently added
              </h2>
              <Button variant="link" size="sm" className="-mr-3" asChild>
                <Link href={COLLECTION_HREF}>View my collection</Link>
              </Button>
            </div>
            <ul className="-mx-2 sm:grid sm:grid-cols-5 sm:gap-2">
              {recentPolishes.map((polish) => (
                <li key={polish.id} className="min-w-0">
                  <Link
                    href={detailHref(polish.id)}
                    className="flex min-h-14 items-center gap-3 rounded-xl p-2 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring sm:h-full sm:flex-col sm:items-start"
                  >
                    <PolishTip
                      hex={resolveDisplayHex(polish)}
                      finishes={resolvePolishFinishes(polish)}
                      topper={showsTopperSwatch(polish.productCategory)}
                      size="lg"
                      className="sm:w-20"
                    />
                    <span className="min-w-0 max-w-full">
                      <span className="block truncate font-semibold sm:line-clamp-2 sm:whitespace-normal">{polish.name}</span>
                      <span className="block truncate text-sm text-muted-foreground">{polish.brand}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>

        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
            <PickForMeCard />

            {topFinishes.length > 0 && (
              <Card className="gap-4">
                <CardHeader className="px-5">
                  <CardTitle>Your top finishes</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 px-5">
                  {topFinishes.map(({ finish, count }) => (
                    <div key={finish} className="flex items-center gap-3 text-sm">
                      <span className="w-24 truncate">{resolveFinishLabel(finish, finishTypes)}</span>
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                        <div
                          className="h-full rounded-full bg-foreground/70"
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
        </>
      )}

      {/* Spend, wear and cost-per-wear panels (#271); loads its own data. Hidden for the beta. */}
      {SHOW_NON_BETA_FEATURES && <CollectionStatsSection />}
    </div>
  );
}

function StatTile({ card }: { card: StatCard }) {
  const fact = (
    <>
      <p className="text-sm text-muted-foreground">{card.label}</p>
      <p className="truncate text-2xl font-bold leading-tight tabular-nums font-stretch-expanded group-hover:underline group-hover:decoration-2 group-hover:underline-offset-4">
        {card.value}
      </p>
      <p className="text-sm text-muted-foreground">{card.subText}</p>
    </>
  );
  if (!card.href) return <div className="py-4">{fact}</div>;
  return (
    <Link
      href={card.href}
      aria-label={card.linkLabel ?? card.label}
      className="group block rounded-lg py-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {fact}
    </Link>
  );
}
