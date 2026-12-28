"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { CollectionStatsResponse, OwnedSummaryStats, Polish } from "swatchwatch-shared";
import { isEstimatedDisplayHex, resolveDisplayHex, summarizeOwned } from "swatchwatch-shared";
import { forgetCollectionStatsInFlight, getCollectionStats, getCurrentUserId, listPolishes } from "@/lib/api";
import { COLLECTION_HREF } from "@/lib/app-nav";
import { untriedSummary } from "@/lib/collection-stats";
import { onManisChanged } from "@/lib/mani-changes";
import { wishlistValueViewFromTotals, type WishlistValueView } from "@/lib/wishlist-value";
import { resolveFinishLabel } from "@/lib/finish-options";
import { loadErrorMessage } from "@/lib/offline";
import { cn } from "@/lib/utils";
import { trackEvent } from "@/lib/telemetry";
import { Button } from "@/components/ui/button";
import { useReferenceData } from "@/hooks/use-reference-data";
import { useRefreshable, type Refreshable } from "@/hooks/use-refreshable";
import { ThermalMark } from "@/components/thermal-mark";
import { PolishSwatch, SwatchWords } from "@/components/polish-tip";
import { CollectionRack, CollectionRackSkeleton } from "@/components/collection-rack";
import { ErrorState } from "@/components/error-state";
import { AddPolishMenu } from "@/components/add-polish-menu";
import { PickForMeCard } from "@/components/pick-for-me";
import { InstallPrompt } from "@/components/install-prompt";
import { GettingStarted } from "@/components/getting-started";
import { CollectionStatsSection } from "@/components/stats/collection-stats-section";
import { detailHref } from "@/lib/detail-href";
import { useUserFeatures } from "@/lib/use-user-features";
import { ONBOARDING_SHOW_BELOW } from "@/lib/onboarding";

type StatCard = {
  key: string;
  label: string;
  value: string;
  subText: string;
  /** The filtered list behind the number. */
  href?: string;
  /** Where the link leads, said after what the tile shows: "View your collection". */
  leadsTo?: string;
};

/** Stands in for a number that is not known, or for nothing to count. */
const NO_VALUE = "—";

interface Wishlist {
  count: number;
  /** Brand list-price totals of every wishlist row (per currency, unpriced counted). */
  value: WishlistValueView | null;
}

/** Up to this many are shown one by one with their names; more make a color chart. */
const SHOWN_BY_NAME = 10;
const BY_NAME_ON_PHONE = 6;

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
      estimated: isEstimatedDisplayHex(polish),
    }))
  );
}

/** The newest `NEWEST_LOADED` owned polishes, newest first, and how many there are in all. */
function loadNewest() {
  return listPolishes({ status: ["owned"], sortBy: "createdAt", sortOrder: "desc", page: 1, pageSize: NEWEST_LOADED });
}

/**
 * The number of the "Worn vs waiting" panel and of the list it links to (#1003): color polishes and
 * toppers only, from the stats, so all three agree.
 */
function untriedCard({ data, error }: Refreshable<CollectionStatsResponse>): StatCard {
  const card = {
    key: "untried",
    label: "Untried",
    href: "/polishes?status=owned&untried=1",
    leadsTo: "View untried polishes",
  };
  if (!data) return { ...card, value: NO_VALUE, subText: error ? "Could not be loaded" : "Loading…" };
  const untried = untriedSummary(data);
  if (!untried) return { ...card, value: NO_VALUE, subText: "No color polishes yet" };
  return { ...card, value: untried.percent, subText: untried.detail };
}

function wishlistCard(wishlist: Wishlist | "loading" | "failed"): StatCard {
  const card = { key: "wishlist", label: "Wishlist", href: "/polishes?status=wishlist", leadsTo: "View wishlist" };
  if (typeof wishlist === "string") {
    return { ...card, value: NO_VALUE, subText: wishlist === "loading" ? "Loading…" : "Could not be loaded" };
  }
  const { count, value } = wishlist;
  return {
    ...card,
    value: count.toLocaleString(),
    subText: (count > 0 ? value?.amounts : null) ?? (count === 1 ? "Polish you want next" : "Polishes you want next"),
  };
}

export default function DashboardPage() {
  const { finishTypes } = useReferenceData();
  const features = useUserFeatures();
  /** The newest `NEWEST_LOADED` owned polishes, newest first, and how many there are in all. */
  const [newest, setNewest] = useState<Polish[]>([]);
  const [totalPolishes, setTotalPolishes] = useState(0);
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

  /** A polish shown here turned out to be archived or removed: read the collection again, quietly. */
  const reloadCollection = useCallback(() => {
    forgetCollectionStatsInFlight();
    refreshStats();
    // Without an answer the page stays as it is; what could not be done has been said already.
    loadNewest().then(
      ({ polishes, total }) => {
        setNewest(polishes);
        setTotalPolishes(total);
      },
      () => {}
    );
  }, [refreshStats]);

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
        // The same request as `stats` above: it is shared while it is on its way.
        const statsLoad = getCollectionStats().catch(() => null);
        const wishlistLoad = statsLoad.then(wishlistFrom);
        wishlistLoad.then(setWishlist, () => setWishlist("failed"));

        const { polishes, total } = await loadNewest();
        // The getting-started card leads a new user's page and depends on both, so wait for them
        // instead of moving the page when they arrive.
        if (total < ONBOARDING_SHOW_BELOW) await Promise.all([wishlistLoad.catch(() => null), userIdLoad]);
        setNewest(polishes);
        setTotalPolishes(total);
        // Sprint 1 success metric: how much of the collection carries status/tried data.
        Promise.all([statsLoad, wishlistLoad]).then(
          ([stats, { count }]) => {
            if (!stats) return;
            trackEvent("collection.summary", {
              owned: total,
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
          <ErrorState title="Your dashboard didn't load" message={error} onRetry={() => window.location.reload()} />
        ) : (
          <CollectionRackSkeleton label="Loading your collection…" />
        )}
      </div>
    );
  }

  // A brand-new user gets the getting-started checklist instead of a wall of zeros and empty cards.
  const hasNothing = totalPolishes === 0 && typeof wishlist !== "string" && wishlist.count === 0;
  // A collection that is all here is summed here; a larger one comes summed from the stats.
  const summary = totalPolishes <= newest.length ? summaryOf(newest) : (stats.data?.owned ?? null);
  const loadingSummary = !summary && !stats.data && !stats.error;
  const pending = loadingSummary ? "Loading…" : "Could not be loaded";
  // Multi-finish shades count once toward each of their finishes.
  const topFinishes = summary?.finishes.slice(0, 4) ?? [];
  const leadingFinish = topFinishes[0];

  const statCards: StatCard[] = [
    {
      key: "total",
      label: "Polishes",
      value: totalPolishes.toLocaleString(),
      subText: summary?.rating.average
        ? `${summary.rating.average.toFixed(1)} star average, ${summary.rating.count.toLocaleString()} rated`
        : "In your collection",
      href: COLLECTION_HREF,
      leadsTo: "View your collection",
    },
    {
      key: "brands",
      label: "Brands",
      value: summary ? summary.brands.toLocaleString() : NO_VALUE,
      subText: summary ? "In your collection" : pending,
    },
    {
      key: "finish",
      label: "Top finish",
      value: leadingFinish ? resolveFinishLabel(leadingFinish.finish, finishTypes) : NO_VALUE,
      subText: leadingFinish
        ? `${leadingFinish.count.toLocaleString()} ${leadingFinish.count === 1 ? "polish" : "polishes"}`
        : summary
          ? "No finishes recorded yet"
          : pending,
    },
    wishlistCard(wishlist),
    // Polishes are marked as tried through the mani log.
    ...(features.stats && features.maniLog ? [untriedCard(stats)] : []),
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

      {totalPolishes > SHOWN_BY_NAME &&
        (summary ? (
          <CollectionRack owned={summary} />
        ) : (
          loadingSummary && <CollectionRackSkeleton label="Loading your colors…" />
        ))}

      {totalPolishes > 0 && totalPolishes <= SHOWN_BY_NAME && (
        <PolishShelf title="Your polishes" polishes={newest} phoneLimit={BY_NAME_ON_PHONE} />
      )}

      {totalPolishes > 1 && <PickForMeCard onOutdated={reloadCollection} />}

      {!hasNothing && (
        // Four or five tiles; a fifth takes the whole row on a phone, so the grid has no hole.
        <div className="grid grid-cols-2 gap-x-6 border-y border-border *:last:odd:col-span-2 sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none sm:*:last:odd:col-span-1">
          {statCards.map((card) => (
            <StatTile key={card.key} card={card} />
          ))}
        </div>
      )}

      {totalPolishes > SHOWN_BY_NAME && <PolishShelf title="Recently added" polishes={newest.slice(0, 5)} phoneLimit={3} />}

      {totalPolishes > SHOWN_BY_NAME && topFinishes.length > 0 && (
        <section aria-labelledby="top-finishes" className="space-y-3 lg:max-w-xl">
          <h2 id="top-finishes" className="heading-section">
            Your top finishes
          </h2>
          <ul role="list" className="space-y-3">
            {topFinishes.map(({ finish, count }) => (
              <li key={finish} className="flex items-center gap-3 text-sm">
                <span className="w-24 truncate">{resolveFinishLabel(finish, finishTypes)}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <div className="h-full rounded-full bg-foreground/70" style={{ width: `${(count / totalPolishes) * 100}%` }} />
                </div>
                <span className="w-10 text-right text-muted-foreground">
                  {count.toLocaleString()}
                  <span className="sr-only"> {count === 1 ? "polish" : "polishes"}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Spend, wear and cost-per-wear panels (#271). */}
      {features.stats && <CollectionStatsSection stats={stats} owned={newest} />}
    </div>
  );
}

/** Polishes side by side, each with its name: a small collection, or the newest of a large one. */
function PolishShelf({ title, polishes, phoneLimit }: { title: string; polishes: Polish[]; phoneLimit: number }) {
  return (
    <section aria-label={title} className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="heading-section">{title}</h2>
        <Button variant="link" size="sm" className="-mr-3" asChild>
          <Link href={COLLECTION_HREF}>View my collection</Link>
        </Button>
      </div>
      <ul className="-mx-2 grid grid-cols-3 gap-y-1 sm:grid-cols-5 sm:gap-2">
        {polishes.map((polish, index) => (
          <li key={polish.id} className={cn("min-w-0", index >= phoneLimit && "max-sm:hidden")}>
            <Link
              href={detailHref(polish.id)}
              className="flex h-full flex-col gap-2 rounded-xl p-2 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              <PolishSwatch polish={polish} size="xl" decorative className="sm:w-20" />
              <span className="min-w-0">
                <span className="line-clamp-3 break-words font-semibold leading-snug">
                  {polish.name}
                  <ThermalMark polish={polish} />
                </span>
                <span className="block truncate text-sm text-muted-foreground">{polish.brand}</span>
                <SwatchWords polish={polish} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function StatTile({ card }: { card: StatCard }) {
  const fact = (
    <>
      <p className="text-sm text-muted-foreground">{card.label}</p>
      <p
        className="truncate text-2xl font-bold leading-tight tabular-nums font-stretch-expanded group-hover:underline group-hover:decoration-2 group-hover:underline-offset-4"
        aria-hidden={card.value === NO_VALUE}
      >
        {card.value}
      </p>
      <p className="text-sm text-muted-foreground">{card.subText}</p>
      {/* Not a label of its own: what is read out has to begin with what is seen (voice control). */}
      {card.leadsTo && <span className="sr-only">{card.leadsTo}</span>}
    </>
  );
  if (!card.href) return <div className="py-4">{fact}</div>;
  return (
    <Link
      href={card.href}
      className="group block rounded-lg py-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {fact}
    </Link>
  );
}
