"use client";

import { useId, useRef, useState } from "react";
import { PolishTip, PolishSwatch, SwatchWords } from "@/components/polish-tip";
import Link from "next/link";
import {
  Bookmark,
  BookmarkCheck,
  Check,
  Clock,
  Info,
  Link2,
  MoreHorizontal,
  Paintbrush,
  Palette,
  Repeat,
  Search,
  Share2,
  ShoppingBag,
} from "lucide-react";
import type { Polish } from "swatchwatch-shared";
import { isEstimatedDisplayHex, lookReadiness, wantedShade } from "swatchwatch-shared";
import { BuyFromBrandLink } from "@/components/buy-from-brand-link";
import { detailHref } from "@/lib/detail-href";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Look, LookDifficulty, LookStep, LookStepRole } from "@/lib/looks";
import { colorSearchHrefFor } from "@/lib/looks-url";
import { cn } from "@/lib/utils";

const DIFFICULTY_LABELS: Record<LookDifficulty, string> = {
  easy: "Easy",
  medium: "Medium",
  advanced: "Advanced",
};

/** Swatch strip widths: every color step gets an equal cell, toppers are a sliver. */
const STRIP_GROW: Record<LookStepRole, number> = { base: 2, accent: 2, topper: 1 };

/**
 * A swatch strip for the look's steps, in order (toppers get a sparkle sheen). With `backdrop`
 * (the skin-tone preview) the strip sits on a skin-colored mat; that changes only the mat.
 */
export function LookSwatchStrip({
  steps,
  className,
  backdrop,
}: {
  steps: Pick<LookStep, "role" | "hex">[];
  className?: string;
  backdrop?: string;
}) {
  const strip = (
    <div aria-hidden className={cn("flex h-14 overflow-hidden rounded-xl border border-border shadow-inner", className)}>
      {steps.map((step, index) => (
        <span
          key={`${step.role}-${index}`}
          className="relative block h-full"
          style={{ backgroundColor: step.hex, flexGrow: STRIP_GROW[step.role] }}
        >
          {step.role === "topper" && (
            <span className="absolute inset-0 bg-[radial-gradient(circle_at_30%_30%,rgba(255,255,255,0.8)_0_1.5px,transparent_2px),radial-gradient(circle_at_70%_60%,rgba(255,255,255,0.7)_0_1px,transparent_1.5px)] bg-[length:10px_10px]" />
          )}
        </span>
      ))}
    </div>
  );
  if (!backdrop) return strip;
  return (
    <div aria-hidden className="rounded-2xl p-2.5 transition-colors" style={{ backgroundColor: backdrop }} data-testid="skin-backdrop">
      {strip}
    </div>
  );
}

/** Whether the user has a step's polish. Plain text in a badge: it is not a button. */
export function OwnershipPill({ owned }: { owned: boolean }) {
  return owned ? (
    <Badge className="border-emerald-600/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
      <Check aria-hidden />
      Owned
    </Badge>
  ) : (
    <Badge variant="outline" className="text-muted-foreground">
      To add
    </Badge>
  );
}

/** Said beside a color that is only a guess from the shade's name. */
export function EstimatedColorNote({ polish, className }: { polish: Polish; className?: string }) {
  if (!isEstimatedDisplayHex(polish)) return null;
  return <span className={cn("text-xs text-muted-foreground", className)}>Estimated color</span>;
}

/** "a pale pink shade", "an off-white topper". */
function aWantedShade(step: Pick<LookStep, "role" | "targetHex" | "targetName">): string {
  const wanted = wantedShade(step);
  return `${/^[aeiou]/.test(wanted) ? "an" : "a"} ${wanted}`;
}

/** Opens color search with a look's colors; its "Back to Looks" link returns to the same vibe (#386). */
export function LookColorSearchLink({ href, onClick }: { href: string; onClick: () => void }) {
  return (
    <Button asChild variant="ghost" size="sm">
      <Link href={href} onClick={onClick}>
        <Palette className="size-4" aria-hidden />
        Open in Color Search
      </Link>
    </Button>
  );
}

/** "Find a … shade": color search for a step with no polish, by the look's own name for the color, else in words. */
export function FindShadeLink({ step, returnTo }: { step: Pick<LookStep, "role" | "targetHex" | "targetName">; returnTo: string }) {
  return (
    <Link
      href={colorSearchHrefFor(step.targetHex, returnTo)}
      className="inline-flex min-h-8 items-center gap-1.5 text-sm underline-offset-4 underline hover:text-primary pointer-coarse:min-h-11"
    >
      <Search className="size-3.5 shrink-0" aria-hidden />
      Find {aWantedShade(step)}
    </Link>
  );
}

/** A polish's name and brand as one link, tall enough to tap. */
export function PolishLink({ polish, returnTo }: { polish: Polish; returnTo: string }) {
  return (
    <Link href={detailHref(polish.id, returnTo)} className="group flex min-w-0 flex-col justify-center pointer-coarse:min-h-11">
      <span className="truncate text-sm font-medium group-hover:underline">{polish.name}</span>
      <span className="truncate text-xs text-muted-foreground">{polish.brand}</span>
      <EstimatedColorNote polish={polish} />
    </Link>
  );
}

interface StepRowProps {
  step: LookStep;
  /** Catalog polishes for this look are still loading, so a step without one may yet get it. */
  filling: boolean;
  /** Where the polish detail page's back link returns to (this page with its vibe + seed). */
  returnTo: string;
  onSwap: (polish: Polish) => void;
}

function StepRow({ step, filling, returnTo, onSwap }: StepRowProps) {
  const [swapOpen, setSwapOpen] = useState(false);
  const swapButton = useRef<HTMLButtonElement>(null);
  const optionsId = useId();
  const polish = step.polish;

  return (
    <li className="py-2.5">
      <div className="flex items-center gap-3">
        {step.polish ? <PolishSwatch polish={step.polish} /> : <PolishTip hex={step.hex} />}
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{step.label}</p>
          {polish ? (
            <>
              <PolishLink polish={polish} returnTo={returnTo} />
              {step.source === "owned" && step.alternatives.length === 0 && (
                <p className="text-xs text-muted-foreground">Nothing else you own fits here</p>
              )}
            </>
          ) : filling ? (
            <p className="flex items-center text-sm text-muted-foreground pointer-coarse:min-h-11">Looking for {aWantedShade(step)}…</p>
          ) : (
            <FindShadeLink step={step} returnTo={returnTo} />
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {!(filling && !polish) && <OwnershipPill owned={step.source === "owned"} />}
          {step.alternatives.length > 0 && (
            <Button asChild variant="ghost" size="sm" className="px-2 text-xs">
              <button
                ref={swapButton}
                type="button"
                aria-expanded={swapOpen}
                aria-controls={swapOpen ? optionsId : undefined}
                aria-label={`Swap ${step.label}`}
                onClick={() => setSwapOpen((open) => !open)}
              >
                <Repeat className="size-3.5" aria-hidden />
                Swap
              </button>
            </Button>
          )}
        </div>
      </div>
      {step.source === "catalog" && polish?.buyUrl && (
        <div className="mt-1 pl-11">
          <BuyFromBrandLink url={polish.buyUrl} brand={polish.brand} name={polish.name} variant="button" />
        </div>
      )}
      {swapOpen && step.alternatives.length > 0 && (
        <ul id={optionsId} className="mt-2 space-y-1 rounded-lg border border-dashed border-border p-2" aria-label={`Polishes for ${step.label}`}>
          {step.alternatives.map((alt) => (
            <li key={alt.id}>
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-11"
                onClick={() => {
                  // The tapped row goes away with the list: focus goes back to the button that opened it.
                  swapButton.current?.focus();
                  setSwapOpen(false);
                  onSwap(alt);
                }}
              >
                <PolishSwatch polish={alt} size="sm" decorative />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">
                    {alt.name} <span className="text-muted-foreground">· {alt.brand}</span>
                    <SwatchWords polish={alt} />
                  </span>
                  <EstimatedColorNote polish={alt} />
                </span>
                {alt.status !== "owned" && <span className="shrink-0 text-xs text-muted-foreground">To add</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

interface LookCardProps {
  look: Look;
  /** `returnTo` for the links on the card, so Back returns to the same vibe, seed and swaps. */
  returnTo: string;
  /** Where the catalog polishes for the looks' gaps stand. */
  fill: "loading" | "ready" | "failed";
  saved: boolean;
  /** Log a mani with this look; omitted while the mani log is off. */
  onWear?: () => void;
  onSave: () => void;
  /** Swap the polish of the step at `stepIndex` (a look can have two accents). */
  onSwap: (stepIndex: number, polish: Polish) => void;
  /** Open the list of polishes to add. */
  onShop: () => void;
  /** Open the detail drawer. */
  onDetails: () => void;
  /** Copy the look as text + link. */
  onCopy: () => void;
  /** Open the public Share link dialog (saving the look first); omitted while look sharing is off. */
  onShareLink?: () => void;
  /** The saved copy of this look has a live share link. */
  shared?: boolean;
  /** `/polishes/search` seeded with this look's palette (`lookColorLabHref`, #386). */
  colorSearchHref: string;
  /** Called when the Color Search link is followed (telemetry). */
  onColorSearch: () => void;
  /** Skin-tone preview mat color behind the swatch strip (cosmetic). */
  backdrop?: string;
}

/**
 * One look: swatch strip, steps with ownership and Swap, difficulty and time. It has one main button,
 * what is possible now (wear it when its colors are all there, else see what to add, or how to do it); the rest is quieter, with the
 * occasional actions under More.
 */
export function LookCard({
  look,
  returnTo,
  fill,
  saved,
  onWear,
  onSave,
  onSwap,
  onShop,
  onDetails,
  onCopy,
  onShareLink,
  shared = false,
  colorSearchHref,
  onColorSearch,
  backdrop,
}: LookCardProps) {
  const titleId = useId();
  const saveNoteId = useId();
  const emptySteps = look.steps.filter((step) => !step.polish).length;
  // Not yet the look it will be in a moment: saving it would keep the holes.
  const unfinished = !saved && fill === "loading" && emptySteps > 0;
  const saveNote = unfinished
    ? "You can save this look once its polishes have loaded."
    : !saved && fill === "failed" && emptySteps > 0
      ? `If you save it now, the saved look will have ${emptySteps} step${emptySteps === 1 ? "" : "s"} without a polish.`
      : null;
  const { wear, missing } = lookReadiness(look);
  const main = onWear && wear === "ready" ? "wear" : look.missingSteps > 0 ? "shop" : "details";
  const shopLabel = (
    <>
      <ShoppingBag className="size-4" aria-hidden />
      What to add ({look.missingSteps})
    </>
  );
  return (
    <Card role="article" aria-labelledby={titleId} className="flex flex-col gap-4">
      <CardHeader className="gap-1">
        <div className="flex items-start justify-between gap-2">
          <CardTitle id={titleId} className="text-lg">
            {look.name}
          </CardTitle>
          <Badge variant="secondary" className="font-normal">
            <Clock aria-hidden />
            {DIFFICULTY_LABELS[look.difficulty]} · {look.minutes} min
          </Badge>
        </div>
        <CardDescription>{look.description}</CardDescription>
      </CardHeader>
      <CardContent className="flex-1 space-y-2">
        <LookSwatchStrip steps={look.steps} backdrop={backdrop} />
        <ul className="divide-y divide-border">
          {look.steps.map((step, index) => (
            <StepRow
              key={`${step.role}-${index}`}
              step={step}
              filling={fill === "loading"}
              returnTo={returnTo}
              onSwap={(polish) => onSwap(index, polish)}
            />
          ))}
        </ul>
        {missing && <p className="text-xs text-muted-foreground">{missing}</p>}
        {saveNote && (
          <p id={saveNoteId} className={unfinished ? "sr-only" : "text-xs"}>
            {saveNote}
          </p>
        )}
      </CardContent>
      <CardFooter className="flex flex-wrap gap-2">
        {main === "wear" ? (
          <Button type="button" className="flex-1" onClick={onWear}>
            <Paintbrush className="size-4" aria-hidden />
            Wear this
          </Button>
        ) : main === "shop" ? (
          <Button type="button" className="flex-1" onClick={onShop}>
            {shopLabel}
          </Button>
        ) : (
          <Button type="button" className="flex-1" onClick={onDetails}>
            <Info className="size-4" aria-hidden />
            How to do it
          </Button>
        )}
        {/* Not `disabled`: it keeps its place in the tab order, so the reason is heard. */}
        <Button
          type="button"
          variant="outline"
          onClick={() => !unfinished && onSave()}
          aria-pressed={saved}
          aria-disabled={unfinished}
          aria-describedby={saveNote ? saveNoteId : undefined}
          className={cn(unfinished && "opacity-60")}
        >
          {saved ? <BookmarkCheck className="size-4" aria-hidden /> : <Bookmark className="size-4" aria-hidden />}
          {saved ? "Saved" : "Save"}
        </Button>
        <div className="flex w-full flex-wrap gap-1">
          {main !== "wear" && onWear && wear === "partly" && (
            <Button type="button" variant="ghost" size="sm" onClick={onWear}>
              <Paintbrush className="size-4" aria-hidden />
              Wear this
            </Button>
          )}
          {main !== "shop" && look.missingSteps > 0 && (
            <Button type="button" variant="ghost" size="sm" onClick={onShop}>
              {shopLabel}
            </Button>
          )}
          {main !== "details" && (
            <Button type="button" variant="ghost" size="sm" onClick={onDetails}>
              <Info className="size-4" aria-hidden />
              Details
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="icon-sm" className="ml-auto" aria-label={`More for ${look.name}`}>
                <MoreHorizontal className="size-4" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onCopy}>
                <Link2 aria-hidden />
                Copy look
              </DropdownMenuItem>
              {onShareLink && (
                // A link saves the look first.
                <DropdownMenuItem onSelect={onShareLink} disabled={unfinished}>
                  <Share2 className={cn(shared && "text-brand-purple")} aria-hidden />
                  {shared ? "Manage share link" : "Share link"}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem asChild>
                <Link href={colorSearchHref} onClick={onColorSearch}>
                  <Palette aria-hidden />
                  Open in Color Search
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </CardFooter>
    </Card>
  );
}
