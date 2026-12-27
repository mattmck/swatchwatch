"use client";

import { useEffect, useRef } from "react";
import { trendStopHex, type Hemisphere, type TrendSet } from "swatchwatch-shared";
import { BrandSpinner } from "@/components/brand-spinner";
import { ColorDot } from "@/components/color-dot";
import { ToggleChip } from "@/components/toggle-chip";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Notice, TryAgainButton } from "./notice";

interface TrendingSetsProps {
  sets: readonly TrendSet[];
  /** The set whose looks are shown; null while there is none (yet). */
  open: TrendSet | null;
  onOpen: (id: string) => void;
  /** Where the sets computed from new arrivals stand. */
  arrivals: "loading" | "ready" | "error";
  onRetryArrivals: () => void;
  /** The seasonal sets are left out because nobody has reviewed them lately. */
  seasonsStale: boolean;
  /** The link that led here names a set this person does not have today. */
  linkedSetMissing: boolean;
  hemisphere: Hemisphere;
  onHemisphere: (hemisphere: Hemisphere) => void;
  onLeave: () => void;
  /** The looks of the open set. */
  children: React.ReactNode;
}

/** The "Trending now" tab: every current set with its why and its colors, the open one with its looks. */
export function TrendingSets({
  sets,
  open,
  onOpen,
  arrivals,
  onRetryArrivals,
  seasonsStale,
  linkedSetMissing,
  hemisphere,
  onHemisphere,
  onLeave,
  children,
}: TrendingSetsProps) {
  // "Show looks" goes away when tapped, and the set above it closes: focus and view follow the set.
  const heading = useRef<HTMLHeadingElement>(null);
  const wanted = useRef<string | null>(null);
  useEffect(() => {
    if (!open || wanted.current !== open.id) return;
    wanted.current = null;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }, [open]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p id="trends-hemisphere" className="text-sm text-muted-foreground">
          Hemisphere
        </p>
        <div role="group" aria-labelledby="trends-hemisphere" className="flex gap-1.5">
          {(["north", "south"] as const).map((side) => (
            <ToggleChip
              key={side}
              pressed={hemisphere === side}
              onPressedChange={() => onHemisphere(side)}
              className="rounded-full border border-border"
            >
              {side === "north" ? "Northern" : "Southern"}
            </ToggleChip>
          ))}
        </div>
      </div>

      {arrivals === "error" && (
        <Notice alert actions={<TryAgainButton onClick={onRetryArrivals} />}>
          Couldn&apos;t check the catalog for new arrivals, so a set or two may be missing.
        </Notice>
      )}

      {linkedSetMissing && (
        <p className="text-sm">
          The set in your link isn&apos;t here today: sets change with the season, the hemisphere and what is new.
          {open && ` This is ${open.title} instead.`}
        </p>
      )}

      {sets.length === 0 &&
        (arrivals === "loading" ? (
          <BrandSpinner label="Looking for what's current…" />
        ) : (
          <Notice
            actions={
              <Button type="button" size="sm" variant="outline" onClick={onLeave}>
                See looks for your vibe
              </Button>
            }
          >
            {seasonsStale
              ? "The seasonal sets are being refreshed, so there is none to show today."
              : "There is no set for today. New ones come with the season, the holidays and new polishes."}
          </Notice>
        ))}

      {sets.map((set) => {
        const isOpen = set.id === open?.id;
        return (
          // On a phone the open set gives its frame up, so its cards are as wide as on the other tab.
          <section
            key={set.id}
            aria-labelledby={`trend-${set.id}`}
            className={cn("space-y-3 rounded-xl border border-border p-4", isOpen && "max-sm:border-0 max-sm:px-0 max-sm:py-2")}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1 basis-60">
                <h2
                  id={`trend-${set.id}`}
                  ref={isOpen ? heading : undefined}
                  tabIndex={-1}
                  className="heading-card scroll-mt-20 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                >
                  {set.title}
                </h2>
                <p className="text-sm text-muted-foreground">{set.whyNow}</p>
              </div>
              {!isOpen && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={`Show looks for ${set.title}`}
                  onClick={() => {
                    wanted.current = set.id;
                    onOpen(set.id);
                  }}
                >
                  Show looks
                </Button>
              )}
            </div>
            <ul aria-label={`Colors of ${set.title}`} className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
              {set.stops.map((stop) => (
                <li key={stop.name} className="flex items-center gap-1.5">
                  <ColorDot hex={trendStopHex(stop)} />
                  {stop.name}
                </li>
              ))}
            </ul>
            {isOpen && children}
          </section>
        );
      })}
    </div>
  );
}
