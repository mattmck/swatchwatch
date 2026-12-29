"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { Heart, Undo2 } from "lucide-react";
import { ColorDot } from "@/components/color-dot";
import { PolishTip } from "@/components/polish-tip";
import { CreateShadeCard } from "@/components/rapid-add/create-shade-card";
import { RunNoticeLine } from "@/components/rapid-add/inventory-mode";
import { TapShield } from "@/components/rapid-add/verdict-card";
import { ShelfError } from "@/components/rapid-add/scan-messages";
import { Button } from "@/components/ui/button";
import { OwnedPlace } from "@/components/storage/owned-place";
import { useUserFeatures } from "@/lib/use-user-features";
import type { InventoryRun } from "@/hooks/rapid-add/use-inventory-run";
import type { ShelfReview } from "@/hooks/rapid-add/use-shelf-review";
import { similarText } from "@/lib/dupes";
import { focusNext } from "@/lib/focus-next";
import { manualAddHref } from "@/lib/capture-verdict";
import type { HoldReason } from "@/lib/inventory-mode";
import { entryName, runSummaryText } from "@/lib/inventory-run";
import type { ShelfEntry } from "@/lib/rapid-add-shelf";

type YesNoReason = Exclude<HoldReason, "pick" | "create" | "unknown" | "check_failed">;

interface YesNoCopy {
  title: string;
  ask: (entry: ShelfEntry) => string;
  yes: string;
  no: string;
  /** Yes counts another bottle. */
  another?: boolean;
  wishlist?: boolean;
  /** The likely answer is no: the bottle came out of a bin of polishes they own. */
  noFirst?: boolean;
}

const bottles = (count: number | undefined) =>
  count && count > 0 ? `You have ${count} ${count === 1 ? "bottle" : "bottles"}. ` : "";

/** Exhaustive: a new reason to hold a bottle needs its question here. */
const YES_NO: Record<YesNoReason, YesNoCopy> = {
  owned: {
    title: "Already in your collection",
    ask: (entry) => `${bottles(entry.quantity)}Bought another?`,
    yes: "Yes, add another bottle",
    no: "No, same bottle",
    another: true,
    noFirst: true,
  },
  wishlist: { title: "On your wishlist", ask: () => "Did you buy it?", yes: "Yes, I bought it", no: "No, keep it there" },
  had_before: {
    title: "You had this one before",
    ask: () => "Your list says it was used up or given away. Do you have it again?",
    yes: "Yes, add it",
    no: "No",
  },
  undone: {
    title: "You took this one back",
    ask: () => "The photos say it is this one again. Is it?",
    yes: "Yes, add it",
    no: "No, don't add",
    noFirst: true,
  },
  near_dupe: {
    title: "New to you, but close",
    ask: (entry) =>
      entry.dupe
        ? `${entry.dupe.grade === "high" ? "A close dupe of" : "It looks like"} your ${entry.dupe.name}. Add it anyway?`
        : "You own something close to it. Add it anyway?",
    yes: "Add it",
    no: "Don't add",
    wishlist: true,
  },
  dupe_unchecked: {
    title: "You don't own this yet",
    ask: () => "We couldn't compare it with what you own. Add it?",
    yes: "Add it",
    no: "Don't add",
    wishlist: true,
  },
  brand_conflict: {
    title: "Is this the bottle?",
    ask: () => "Its brand is not the one you typed. Add it?",
    yes: "Add it",
    no: "Don't add",
    wishlist: true,
  },
  no_shade: { title: "Is this the bottle?", ask: () => "We found it by its barcode. Add it?", yes: "Add it", no: "Don't add" },
  save_failed: {
    title: "Adding it didn't go through",
    ask: () => "Add it now? It is counted once, even if the first try got there.",
    yes: "Add it",
    no: "Don't add",
  },
  confirm: { title: "You don't own this yet", ask: (entry) => `${entry.similarCount ? `${similarText(entry.similarCount)}. ` : ""}Add it to your collection?`, yes: "Add it", no: "Don't add", wishlist: true },
};

/** What the photos gave, in words: the photos themselves are gone after about a day. */
function WhatWasRead({ entry }: { entry: ShelfEntry }) {
  const parts = [entry.brand, entry.shadeName, entry.gtin && `barcode ${entry.gtin}`].filter(Boolean);
  if (parts.length === 0 && !entry.hex) return <p>Nothing could be read off this bottle.</p>;
  return (
    <p className="flex flex-wrap items-center gap-2">
      {parts.length > 0 && <span>Read off the bottle: {parts.join(", ")}</span>}
      {entry.hex && (
        <span className="flex items-center gap-1.5">
          <ColorDot hex={entry.hex} size="sm" /> its color
        </span>
      )}
    </p>
  );
}

function Question({ entry, review, onScanAgain }: { entry: ShelfEntry; review: ShelfReview; onScanAgain: () => void }) {
  const { busy } = review;
  const { storagePlaces } = useUserFeatures();
  const reason = entry.hold?.reason ?? "unknown";
  switch (reason) {
    case "pick":
      return (
        <>
          <WhatWasRead entry={entry} />
          {entry.conflict && (
            <p className="text-amber-800 dark:text-amber-300">
              You typed {entry.conflict.hinted.name}, but this bottle reads {entry.conflict.read.name}.
            </p>
          )}
          <ul className="space-y-2" aria-label="Possible shades">
            {(entry.candidates ?? []).map((candidate) => (
              <li key={candidate.shadeId}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void review.pick(entry, candidate)}
                  className="flex min-h-11 w-full items-center gap-3 rounded-lg border bg-background/60 px-3 py-2 text-left transition-colors hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-60"
                >
                  <PolishTip hex={candidate.hex} />
                  <span className="line-clamp-2 min-w-0 flex-1 text-sm font-medium">{candidate.display}</span>
                  {candidate.relationship === "owned" && <span className="shrink-0 text-xs text-muted-foreground">Owned</span>}
                  {candidate.relationship === "wishlisted" && (
                    <span className="shrink-0 text-xs text-muted-foreground">On wishlist</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          <Button type="button" variant="outline" disabled={busy} onClick={() => review.noneOfThese(entry)}>
            None of these
          </Button>
        </>
      );
    case "create":
      if (!entry.card) return null;
      return (
        <CreateShadeCard
          key={entry.key}
          card={entry.card}
          brandConflict={entry.conflict ?? null}
          creating={busy}
          onCreate={(edits, status) => void review.create(entry, edits, status)}
          onNext={() => review.skip(entry)}
          nextLabel="Skip for now"
          onSwitchBrand={() => undefined}
        />
      );
    case "unknown":
    case "check_failed":
      return (
        <>
          <WhatWasRead entry={entry} />
          <div className="flex flex-wrap gap-2 max-md:[&>*]:grow">
            {reason === "check_failed" && (
              <Button type="button" variant="brand" disabled={busy} onClick={() => void review.lookUpAgain(entry)}>
                {busy ? "Looking…" : "Look it up again"}
              </Button>
            )}
            <Button type="button" variant={reason === "unknown" ? "brand" : "outline"} disabled={busy} onClick={onScanAgain}>
              Scan it again
            </Button>
            <Button asChild variant="outline">
              <Link href={manualAddHref({
                  gtin: entry.gtin,
                  brand: entry.brand,
                  shadeName: entry.shadeName,
                  captureId: entry.captureId,
                  ...(storagePlaces ? { placeId: entry.place?.id ?? null } : {}),
                })}>
                Type it in
              </Link>
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => void review.decline(entry)}>
              Don&apos;t add
            </Button>
          </div>
        </>
      );
    default: {
      const copy = YES_NO[reason];
      const yes = (
        <Button
          key="yes"
          type="button"
          variant={copy.noFirst ? "outline" : "brand"}
          disabled={busy}
          onClick={() => void review.save(entry, copy.another ? "bought_another" : "add")}
        >
          {copy.yes}
        </Button>
      );
      const no = (
        <Button
          key="no"
          type="button"
          variant={copy.noFirst ? "brand" : "outline"}
          disabled={busy}
          onClick={() => void review.decline(entry)}
        >
          {copy.no}
        </Button>
      );
      return (
        <>
          <p>
            {copy.ask(entry)}
            {entry.scanCount > 1 && ` You scanned it ${entry.scanCount} times.`}
          </p>
          {reason === "owned" && entry.shadeId && <OwnedPlace shadeId={entry.shadeId} to={entry.place ?? null} />}
          <div className="flex flex-wrap gap-2 max-md:[&>*]:grow">
            {copy.noFirst ? [no, yes] : [yes, no]}
            {copy.wishlist && entry.shadeId && (
              <Button type="button" variant="outline" disabled={busy} onClick={() => void review.save(entry, "wishlist")}>
                <Heart aria-hidden /> Wishlist
              </Button>
            )}
            {entry.candidates && (
              <Button type="button" variant="ghost" disabled={busy} onClick={() => void review.backToList(entry)}>
                Back to the list
              </Button>
            )}
          </div>
        </>
      );
    }
  }
}

function questionTitle(reason: HoldReason): string {
  switch (reason) {
    case "pick":
      return "Which one is it?";
    case "create":
      return "Not in the catalog yet";
    case "unknown":
      return "We couldn't tell what this is";
    case "check_failed":
      return "Looking it up didn't go through";
    default:
      return YES_NO[reason].title;
  }
}

export interface ReviewPassProps {
  review: ShelfReview;
  inventory: InventoryRun;
  entries: readonly ShelfEntry[];
}

/**
 * The review pass (#533): one bottle at a time, each answered or skipped, then what the run came to,
 * with Undo for every bottle it added by itself. It takes the camera's place while it is open.
 */
export function ReviewPass({ review, inventory, entries }: ReviewPassProps) {
  const { step, current } = review;
  const features = useUserFeatures();
  const reason = current?.hold?.reason ?? "unknown";
  /** Not cleared, and not answered in another tab or by its add having gone through after all. */
  const asks = current?.hold !== undefined && current.hold.state !== "done";
  /** One card's identity: another bottle, or another question about the same one. */
  const cardId = step.at === "summary" ? "summary" : `${current?.key}:${asks ? reason : "settled"}`;
  const cardRef = useRef<HTMLElement | null>(null);
  // Focus on the new card is what announces it, and brings its top into view.
  useEffect(() => {
    cardRef.current?.focus({ preventScroll: true });
    cardRef.current?.scrollIntoView({ block: "nearest" });
  }, [cardId]);

  if (step.at === "summary") {
    const added = entries.filter((entry) => entry.run === inventory.run && entry.auto === "added");
    return (
      <section
        ref={cardRef}
        tabIndex={-1}
        aria-labelledby="review-title"
        className="space-y-4 rounded-xl border-2 border-emerald-400/70 p-4 outline-none md:p-5"
      >
        <div className="space-y-1">
          <h2 id="review-title" className="text-xl font-bold leading-tight">
            That&apos;s this run
          </h2>
          <p className="text-sm">{runSummaryText(inventory.summary)}</p>
        </div>
        <RunNoticeLine
          notice={inventory.notice && { ...inventory.notice, undoKey: undefined }}
          undoing={false}
          onUndo={() => undefined}
        />
        <div className="flex flex-wrap gap-2 max-md:[&>*]:grow">
          <Button type="button" variant="brand" data-run-done onClick={review.done}>
            Done
          </Button>
          <Button type="button" variant="outline" onClick={review.close}>
            Keep scanning
          </Button>
        </div>
        {added.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-medium">Added as you scanned</h3>
            <ul className="divide-y divide-border/60">
              {added.map((entry) => {
                const name = entryName(entry);
                return (
                  <li key={entry.key} className="flex items-center gap-3 py-2">
                    <PolishTip hex={entry.hex} size="sm" />
                    <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={inventory.undoingKey !== null}
                      aria-label={`Undo: ${name}`}
                      data-run-undo
                      onClick={() => {
                        void inventory.undo(entry, "summary").then(() => focusNext("[data-run-undo]", "[data-run-done]"));
                      }}
                    >
                      <Undo2 aria-hidden /> {inventory.undoingKey === entry.key ? "Undoing…" : "Undo"}
                    </Button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </section>
    );
  }

  if (step.at !== "question") return null;
  return (
    <section
      ref={cardRef}
      tabIndex={-1}
      aria-labelledby="review-title"
      className="relative space-y-4 rounded-xl border-2 border-brand-purple/40 p-4 outline-none md:p-5"
    >
      <TapShield verdict={cardId} />
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {step.single ? "Review" : `Bottle ${step.index + 1} of ${step.queue.length}`}
        </p>
        <Button type="button" variant="ghost" size="sm" disabled={review.busy} onClick={review.close}>
          Back to scanning
        </Button>
      </div>
      {current && asks ? (
        <>
          <div className="space-y-1">
            <h2 id="review-title" className="text-xl font-bold leading-tight">
              {questionTitle(reason)}
            </h2>
            {current.display && (
              <p className="flex items-center gap-2 text-sm font-medium">
                {current.hex && <PolishTip hex={current.hex} size="sm" />}
                <span className="line-clamp-2 min-w-0">{current.display}</span>
              </p>
            )}
          </div>
          {reason !== "owned" && features.storagePlaces && current.place && (
            <p className="text-sm text-muted-foreground">Goes in: {current.place.name}</p>
          )}
          <div className="space-y-3 text-sm">
            <Question
              entry={current}
              review={review}
              onScanAgain={() => {
                review.skip(current);
                review.close();
              }}
            />
          </div>
          {review.error && <ShelfError message={review.error} />}
          {reason !== "create" && (
            <Button type="button" variant="ghost" disabled={review.busy} onClick={() => review.skip(current)}>
              Skip for now
            </Button>
          )}
        </>
      ) : (
        <>
          <h2 id="review-title" className="text-xl font-bold leading-tight">
            This bottle is dealt with already
          </h2>
          {review.error && <ShelfError message={review.error} />}
          <Button type="button" variant="brand" onClick={review.next}>
            Next
          </Button>
        </>
      )}
      <p className="text-xs text-muted-foreground">
        Bottles that wait are kept on this device for 7 days, or until you sign out.
      </p>
    </section>
  );
}
