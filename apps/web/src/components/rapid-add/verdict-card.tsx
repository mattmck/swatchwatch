"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { Camera, CircleCheck, CirclePlus, Copy, Heart, ListChecks, Loader2, PackageCheck, Plus, ScanBarcode, X } from "lucide-react";
import { resolveShownOwnFinishes, type CaptureBrandRef, type CaptureCheckCandidate, type CreateCardEdits, type ExtraColor } from "swatchwatch-shared";
import { Button } from "@/components/ui/button";
import { PolishTip } from "@/components/polish-tip";
import { useTwoColors } from "@/lib/use-two-colors";
import { Badge } from "@/components/ui/badge";
import { useReferenceData } from "@/hooks/use-reference-data";
import { resolveFinishLabel } from "@/lib/finish-options";
import { DUPE_GRADE_META, FINISH_COMPATIBILITY_LABELS, dupeCalloutText, dupeHref, similarText } from "@/lib/dupes";
import {
  NEAR_DUPE_CARD_MAX,
  manualAddHref,
  type CaptureVerdict,
  type CreateCardVerdict,
  type NearDupeVerdict,
  type PickVerdict,
} from "@/lib/capture-verdict";
import { pickRowView } from "@/lib/bottle-rapid-add";
import { CreateShadeCard } from "@/components/rapid-add/create-shade-card";
import { OwnedPlace } from "@/components/storage/owned-place";
import type { RapidAddBusy } from "@/lib/rapid-add-flow";
import { isSavingVerdict } from "@/lib/rapid-add-verdict-events";
import { cn } from "@/lib/utils";
import { detailHref } from "@/lib/detail-href";

export interface VerdictCardProps {
  verdict: CaptureVerdict;
  /** The scan's capture session, carried to the manual add form. */
  captureId?: string | null;
  /** The owned-verdict quantity bump has been undone. */
  quantityRestored: boolean;
  undoing: boolean;
  /** Current page activity, to disable the buttons it affects. */
  busy?: RapidAddBusy | null;
  onUndoQuantity: () => void;
  /** Checked match: add it to the collection (finalize). */
  onAddToCollection?: () => void;
  /** Checked match not owned: put it on the wishlist. */
  onAddToWishlist?: (verdict: CaptureVerdict) => void;
  /** Near-dupe verdict: the user followed the link to one of their dupes (counts as cancel). */
  onNearDupeLink?: (verdict: NearDupeVerdict) => void;
  /** Unknown barcode: continue the same scan with a label photo. */
  onPhotographLabel?: () => void;
  /** Pick verdict: the user chose one of the candidates. */
  onPick?: (verdict: PickVerdict, candidate: CaptureCheckCandidate) => void;
  /** Pick verdict: none of the candidates is the bottle. */
  onNoneOfThese?: (verdict: PickVerdict) => void;
  /** Create card: add the new shade (or wishlist it). */
  onCreate?: (verdict: CreateCardVerdict, edits: CreateCardEdits, status: "owned" | "wishlist") => void;
  /** The brand read from the bottle replaces the batch brand. */
  onSwitchBrand?: (read: CaptureBrandRef) => void;
  /** Thumbnails of the scan's photos, shown with the "not found" card (guided bottle sequence). */
  frameStrip?: ReactNode;
  onScanNext: () => void;
}

function assertNever(value: never): never {
  throw new Error(`Unhandled verdict: ${JSON.stringify(value)}`);
}

function verdictDetailHref(shadeId: string | undefined): string {
  return shadeId ? detailHref(shadeId) : "/polishes";
}

interface VerdictLayout {
  /** Label of the "scan next" button; a near-dupe verdict calls it Cancel. */
  scanNextLabel?: string;
  icon: ReactNode;
  eyebrow: string;
  title: string;
  body: ReactNode;
  /**
   * The highlighted button when the likely next step is not "Scan next": it comes first, and
   * "Scan next" is then drawn as a secondary button. Without it "Scan next" is the highlighted one.
   */
  primaryAction?: ReactNode;
  /** The add button of a card whose likely next step is still "Scan next": in its usual place, not highlighted. */
  firstAction?: ReactNode;
  /** "Scan next" is secondary although there is no primary button: the card itself asks for a tap. */
  quietScanNext?: boolean;
  actions: ReactNode;
  /** The body carries its own buttons (the create card), so the shared footer is left out. */
  hideFooter?: boolean;
}

/**
 * On a phone a long card is taller than its space: its buttons stay at the bottom of the result
 * sheet (or of the screen, sideways from 768 px) while the rest scrolls under them (#856). Below
 * the `TapShield`, which covers them too.
 */
const STICKY_FOOTER_CLASS =
  "phone:sticky phone:bottom-0 phone:z-[1] phone:-mx-4 phone:-mb-4 phone:border-t phone:bg-card md:phone:rounded-b-2xl phone:px-4 phone:pt-2 phone:pb-[calc(0.5rem+env(safe-area-inset-bottom))] md:phone:-mx-5 md:phone:-mb-5 md:phone:px-5";

/** A list row reached with the keyboard stops above the buttons (two lines of them upright), not behind them. */
const ABOVE_STICKY_FOOTER_CLASS = "phone:scroll-mb-36";

/** The last row of a list, held just above the sticky buttons (one line of them: 44 px and their padding). */
const ABOVE_FOOTER_ROW_CLASS = "phone:sticky phone:bottom-[calc(3.75rem+env(safe-area-inset-bottom))] phone:z-[1]";

/**
 * A click with a modifier key opens the link in a new tab or window (or saves it): this tab
 * keeps the card, so the user has not left it.
 */
export function opensLinkElsewhere(event: {
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): boolean {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
}

/** Owned near-dupes of the scanned shade as swatch pairs with grade and finish compatibility. */
function NearDupeList({ verdict, onLink }: { verdict: NearDupeVerdict; onLink?: (verdict: NearDupeVerdict) => void }) {
  const { finishTypes } = useReferenceData();
  const shown = verdict.dupes.dupes.slice(0, NEAR_DUPE_CARD_MAX);
  const targetHex = verdict.dupes.target.displayHex ?? verdict.hex;
  return (
    <div className="space-y-2">
      <p>
        {dupeCalloutText(verdict.dupes) ?? "You own something similar"}. Add it anyway, or save it to your
        wishlist instead.
      </p>
      <ul className="space-y-2" aria-label="Owned dupes">
        {shown.map((dupe) => {
          const finishes = resolveShownOwnFinishes(dupe).map((finish) => resolveFinishLabel(finish, finishTypes)).join(", ");
          return (
            <li key={dupe.shadeId}>
              <Link
                href={dupeHref(dupe, "/rapid-add")}
                onClick={(event) => {
                  // Only a link followed in this tab leaves the card (and cancels the add).
                  if (!opensLinkElsewhere(event)) onLink?.(verdict);
                }}
                className={cn(
                  "flex items-center gap-3 rounded-lg border px-3 py-2 text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                  ABOVE_STICKY_FOOTER_CLASS,
                )}
              >
                <span className="flex shrink-0 items-center" aria-hidden>
                  <ShadeTip shade={{ hex: targetHex, finishes: verdict.dupes.target.finishes, extraColors: verdict.dupes.target.extraColors }} />
                  <ShadeTip shade={{ hex: dupe.displayHex, finishes: dupe.finishes, extraColors: dupe.extraColors }} className="ml-1" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{dupe.name}</span>
                  <span className="block truncate text-sm text-muted-foreground">
                    {dupe.brand}
                    {finishes ? ` · ${finishes}` : ""}
                    {" · "}
                    {FINISH_COMPATIBILITY_LABELS[dupe.finishCompatibility]}
                  </span>
                </span>
                <Badge
                  className={`shrink-0 ${DUPE_GRADE_META[dupe.grade].badgeClassName}`}
                  title={DUPE_GRADE_META[dupe.grade].description}
                >
                  {DUPE_GRADE_META[dupe.grade].label}
                </Badge>
              </Link>
            </li>
          );
        })}
      </ul>
      {verdict.dupes.dupeCount > shown.length && (
        <p className="text-sm">
          Showing the closest {shown.length} of {verdict.dupes.dupeCount}.
        </p>
      )}
    </div>
  );
}

/**
 * The in-aisle answer for one scan. The switch is exhaustive: a new `CaptureVerdict`
 * kind (near-dupe #265, wishlist #261) fails type-checking until it gets a layout here.
 */
function layoutFor(props: VerdictCardProps): VerdictLayout {
  const { verdict, quantityRestored, undoing, onUndoQuantity, busy } = props;
  const adding = busy === "finalizing" || busy === "resolving";
  // One save at a time: Add and Wishlist tapped together would race, and the later one would win.
  const saving = isSavingVerdict(busy ?? null) || undoing;
  switch (verdict.kind) {
    case "owned":
      return {
        icon: <PackageCheck className="size-4" aria-hidden />,
        eyebrow: "Already in your collection",
        title: "You already own this",
        body: quantityRestored ? (
          <p>Got it — you still have {verdict.previousQuantity}.</p>
        ) : (
          <p>
            Rapid Add counted another bottle, so you now have {verdict.quantity}. Only checking? Undo it.
          </p>
        ),
        actions: (
          <>
            {verdict.shadeId && !quantityRestored && (
              <Button type="button" variant="outline" onClick={onUndoQuantity} disabled={undoing}>
                {undoing ? "Undoing…" : "I didn't buy another"}
              </Button>
            )}
            <Button asChild variant="outline">
              <Link href={verdictDetailHref(verdict.shadeId)}>View polish</Link>
            </Button>
          </>
        ),
      };
    case "added":
      return {
        icon: <CircleCheck className="size-4" aria-hidden />,
        eyebrow: verdict.priorOwnership === "none" ? "New to your collection" : "Matched",
        title: verdict.priorOwnership === "none" ? "Added to your collection" : "It's in your collection",
        body:
          verdict.priorOwnership === "none" ? (
            <p>You didn&apos;t own this yet, so we added it.</p>
          ) : (
            <p>We matched it and saved it to your collection.</p>
          ),
        actions: (
          <Button asChild variant="outline">
            <Link href={verdictDetailHref(verdict.shadeId)}>View polish</Link>
          </Button>
        ),
      };
    case "add":
      return {
        icon: <CirclePlus className="size-4" aria-hidden />,
        eyebrow: "No match yet",
        title: "Not found — add it",
        body: (
          <div className="space-y-3">
            <p>
              We couldn&apos;t match this to the catalog
              {verdict.evidence.gtin ? ` (barcode ${verdict.evidence.gtin})` : ""}. Add it by hand, or
              scan again with a clear photo of the label.
            </p>
            {props.frameStrip}
          </div>
        ),
        primaryAction: (
          <Button asChild >
            <Link href={manualAddHref({ ...verdict.evidence, captureId: props.captureId })}>Add manually</Link>
          </Button>
        ),
        actions: null,
      };
    case "checked": {
      const viewLink = verdict.shadeId ? (
        <Button asChild variant="outline">
          <Link href={detailHref(verdict.shadeId)}>View polish</Link>
        </Button>
      ) : null;
      const addButton = (label: string, variant: "default" | "outline" = "outline") => (
        <Button type="button" variant={variant} onClick={props.onAddToCollection} disabled={saving}>
          {adding ? "Adding…" : label}
        </Button>
      );
      if (verdict.relationship === "owned") {
        const count = verdict.quantity;
        return {
          icon: <PackageCheck className="size-4" aria-hidden />,
          eyebrow: "Already in your collection",
          title: "You own this",
          body: (
            <div className="space-y-3">
              <p>
                {typeof count === "number" && count > 0
                  ? `You have ${count} ${count === 1 ? "bottle" : "bottles"}.`
                  : "It's in your collection."}{" "}
                Bought another? Add it to count the extra bottle.
              </p>
              {verdict.shadeId && <OwnedPlace shadeId={verdict.shadeId} />}
            </div>
          ),
          firstAction: addButton("Add another bottle"),
          actions: viewLink,
        };
      }
      if (verdict.relationship === "wishlisted") {
        return {
          icon: <Heart className="size-4" aria-hidden />,
          eyebrow: verdict.wishlistedNow ? "Saved" : "On your wishlist",
          title: verdict.wishlistedNow ? "Added to your wishlist" : "It's on your wishlist",
          body: <p>Buying it? Add it to your collection and it leaves the wishlist.</p>,
          primaryAction: addButton("I bought it", "default"),
          actions: viewLink,
        };
      }
      return {
        icon: <CircleCheck className="size-4" aria-hidden />,
        eyebrow: "Found it",
        title: "You don't own this yet",
        body: (
          <p>
            {verdict.similarCount ? `${similarText(verdict.similarCount)}. ` : ""}Add it to your collection, or save it to
            your wishlist for later.
          </p>
        ),
        // A matched bottle the user does not own: adding is the likely next step (#570), so Add
        // is the highlighted button and "Scan next" moves on without adding.
        primaryAction: addButton("Add to collection", "default"),
        actions: (
          <>
            {verdict.shadeId && (
              <Button
                type="button"
                variant="outline"
                onClick={() => props.onAddToWishlist?.(verdict)}
                disabled={saving}
              >
                <Heart aria-hidden /> {busy === "wishlisting" ? "Saving…" : "Add to wishlist"}
              </Button>
            )}
            {viewLink}
          </>
        ),
      };
    }
    case "near_dupe":
      return {
        scanNextLabel: "Cancel",
        icon: <Copy className="size-4" aria-hidden />,
        eyebrow: verdict.dupeKind === "dupe-owned" ? "You own a close dupe" : "You own something similar",
        title: "New to you — but close",
        body: <NearDupeList verdict={verdict} onLink={props.onNearDupeLink} />,
        // Where "Add to collection" is on the card for any other new shade: a thumb that has just
        // added five bottles must not drop the sixth.
        primaryAction: (
          <Button type="button"  onClick={props.onAddToCollection} disabled={saving}>
            {adding ? "Adding…" : "Add anyway"}
          </Button>
        ),
        actions: (
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => props.onAddToWishlist?.(verdict)}
              disabled={saving}
            >
              <Heart aria-hidden /> {busy === "wishlisting" ? "Saving…" : "Wishlist instead"}
            </Button>
            <Button asChild variant="outline">
              <Link href={detailHref(verdict.shadeId)}>View polish</Link>
            </Button>
          </>
        ),
      };
    case "unknown_barcode":
      return {
        icon: <ScanBarcode className="size-4" aria-hidden />,
        eyebrow: "Barcode not recognized",
        title: "We don't know this barcode yet",
        body: (
          <p>
            Barcode <span className="font-mono">{verdict.gtin}</span> isn&apos;t in the catalog. Photograph the
            label and we&apos;ll match it by name — then remember this barcode for your next scan.
          </p>
        ),
        actions: (
          <>
            <Button type="button" variant="outline" onClick={props.onPhotographLabel}>
              <Camera aria-hidden /> Photograph the label
            </Button>
            <Button asChild variant="outline">
              <Link href={manualAddHref({ gtin: verdict.gtin, format: verdict.format, captureId: props.captureId })}>Add manually</Link>
            </Button>
          </>
        ),
      };
    case "pick": {
      const conflict = verdict.brandConflict;
      // The answer is being checked (the near-dupe lookup of the picked shade): one answer only.
      const answering = busy === "checking";
      return {
        quietScanNext: true,
        icon: <ListChecks className="size-4" aria-hidden />,
        eyebrow: "Could be a few shades",
        title: "Which one is it?",
        body: (
          <div className="space-y-3">
            {conflict && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span>
                  You said {conflict.hinted.name}, but this bottle reads {conflict.read.name}.
                </span>
                <Button type="button" variant="outline" size="xs" onClick={() => props.onSwitchBrand?.(conflict.read)}>
                  Switch to {conflict.read.name}
                </Button>
              </div>
            )}
            <ul className="space-y-2" aria-label="Possible shades">
              {verdict.candidates.map((candidate) => {
                const row = pickRowView(candidate, conflict);
                const details = [row.brandName, row.colorLabel].filter(Boolean).join(" · ");
                return (
                  <li key={`${candidate.entityType}-${candidate.entityId}`}>
                    <button
                      type="button"
                      onClick={() => props.onPick?.(verdict, candidate)}
                      disabled={answering}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-60",
                        ABOVE_STICKY_FOOTER_CLASS,
                      )}
                    >
                      <ShadeTip shade={row} />
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 font-medium">{row.display}</span>
                        {details && <span className="block truncate text-sm text-muted-foreground">{details}</span>}
                      </span>
                      {row.ownershipLabel && (
                        <Badge variant="outline" className="shrink-0">
                          {row.ownershipLabel}
                        </Badge>
                      )}
                    </button>
                  </li>
                );
              })}
              {/* The last row, and in sight before the list has been scrolled to its end. */}
              <li className={cn("-mt-1 bg-card py-1 phone:pb-2", ABOVE_FOOTER_ROW_CLASS)}>
                <button
                  type="button"
                  onClick={() => props.onNoneOfThese?.(verdict)}
                  disabled={answering}
                  className="flex w-full items-center gap-3 rounded-lg border border-foreground/25 px-3 py-2 text-left font-semibold text-foreground transition-colors hover:border-foreground/50 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-60"
                >
                  {/* An unpainted tip: this polish is not there yet. */}
                  <span className="relative shrink-0" aria-hidden>
                    <PolishTip />
                    <Plus className="absolute inset-0 m-auto size-4" />
                  </span>
                  None of these, add it as new
                </button>
              </li>
            </ul>
            {answering && (
              <p role="status" className="flex items-center gap-2 text-sm">
                <Loader2 className="size-3 animate-spin" aria-hidden /> Checking…
              </p>
            )}
          </div>
        ),
        actions: null,
      };
    }
    case "create_card":
      return {
        hideFooter: true,
        icon: <CirclePlus className="size-4" aria-hidden />,
        // Without a brand or a name nobody can say it is not in the catalog.
        eyebrow: verdict.card.brand && verdict.card.shadeName ? "Not in the catalog yet" : "We couldn't read all of it",
        title: "Add it as new",
        body: (
          <CreateShadeCard
            key={verdict.card.captureId}
            card={verdict.card}
            brandConflict={verdict.brandConflict}
            creating={busy === "creating"}
            onCreate={(edits, status) => props.onCreate?.(verdict, edits, status)}
            onNext={props.onScanNext}
            onSwitchBrand={(read) => props.onSwitchBrand?.(read)}
          />
        ),
        actions: null,
      };
    default:
      return assertNever(verdict);
  }
}

/** A result takes no taps this long: longer than a double tap, shorter than anyone can read it. */
const CARD_SETTLE_MS = 500;

/**
 * Covers a card that has just appeared. It comes up by itself, or in place of the last one, so a
 * tap already on its way was meant for what was there before and must not add a bottle (#788).
 */
export function TapShield({ verdict }: { verdict: CaptureVerdict | string }) {
  const [settled, setSettled] = useState<CaptureVerdict | string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(verdict), CARD_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [verdict]);
  return settled === verdict ? null : <div aria-hidden className="absolute inset-0 z-10" />;
}

/** A shade as the scan answered it, a thermal in both of its colors. */
function ShadeTip({
  shade,
  ...look
}: {
  shade: { hex?: string; finishes?: readonly string[]; extraColors?: ExtraColor[] | null };
  size?: "xl";
  className?: string;
}) {
  const colorsOf = useTwoColors();
  return (
    <PolishTip
      hex={shade.hex}
      finishes={shade.finishes}
      colors={colorsOf({ vendorHex: shade.hex, extraColors: shade.extraColors })}
      {...look}
    />
  );
}

export function VerdictCard(props: VerdictCardProps) {
  const layout = layoutFor(props);
  const { verdict } = props;
  const display = verdict.display;
  const polish = verdict.kind === "owned" || verdict.kind === "checked" || verdict.kind === "near_dupe" || verdict.kind === "added" ? verdict : null;

  return (
    <section
      // Focused by the page when a result arrives, which is what announces it.
      tabIndex={-1}
      aria-labelledby="rapid-add-verdict-title"
      className={cn(
        "relative space-y-4 rounded-2xl border bg-card p-4 outline-none md:p-5",
        // On a phone the sheet it sits in is the card.
        !layout.hideFooter && "max-md:rounded-b-none max-md:border-0",
      )}
    >
      {/* First, so that `space-y` keeps the rest where it is when this goes away. */}
      <TapShield verdict={verdict} />
      <div className="flex items-center gap-4">
        {polish && <ShadeTip shade={polish} size="xl" />}
        <div className="min-w-0 flex-1 space-y-1">
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            {layout.icon}
            {layout.eyebrow}
          </p>
          <h2 id="rapid-add-verdict-title" className="heading-section">
            {layout.title}
          </h2>
          {display && <p className="line-clamp-2 font-medium">{display}</p>}
        </div>
      </div>
      <div className="text-sm text-muted-foreground">{layout.body}</div>
      {!layout.hideFooter && (
        <div className={cn("flex flex-wrap gap-2 max-md:[&>*]:grow", STICKY_FOOTER_CLASS)}>
          {layout.primaryAction ?? layout.firstAction}
          <Button type="button" variant={layout.primaryAction || layout.quietScanNext ? "outline" : "default"} onClick={props.onScanNext}>
            {layout.scanNextLabel ? <X aria-hidden /> : <ScanBarcode aria-hidden />}{" "}
            {layout.scanNextLabel ?? "Scan next"}
          </Button>
          {layout.actions}
        </div>
      )}
    </section>
  );
}
