"use client";

import { useEffect, useMemo, useState } from "react";
import { lookReadiness, type Polish } from "swatchwatch-shared";
import { Copy, Loader2, Paintbrush, Share2 } from "lucide-react";
import { ColorDot } from "@/components/color-dot";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ApiError, getPolish } from "@/lib/api";
import { LOOK_MOOD_LABELS, LOOK_OCCASION_LABELS } from "@/lib/looks";
import { finishNotes, shoppingItemsForLook } from "@/lib/looks-detail";
import type { SavedLook } from "@/lib/looks-saved";
import { openSavedLook, savedLookOrder, unknownShadeIds, type OpenedLook } from "@/lib/saved-look-view";
import { LookColorSearchLink, LookSwatchStrip, OwnershipPill, PolishLink } from "./look-card";
import { LookInstructions } from "./look-drawer";
import { TryAgainButton } from "./notice";
import { ShoppingItems, type ShoppingListProps } from "./shopping-list-dialog";

interface SavedLookDialogProps extends ShoppingListProps {
  look: SavedLook | null;
  /** The user's owned polishes by id; null when they could not be loaded (each polish is then asked for). */
  owned: ReadonlyMap<string, Polish> | null;
  ownedLoading: boolean;
  onOpenChange: (open: boolean) => void;
  /** Omitted while the mani log is off or the collection is not loaded. */
  onWear?: (look: OpenedLook) => void;
  onCopyList: (look: OpenedLook) => void;
  /** Omitted while look sharing is off. */
  onShareLink?: () => void;
  shared: boolean;
  colorSearchHref: string | null;
  onColorSearch: () => void;
}

/** A saved look opened again: its steps, how to apply it, and what is still to add, as they stand today. */
export function SavedLookDialog({ look, onOpenChange, ...rest }: SavedLookDialogProps) {
  return (
    <Dialog open={look !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        {look && <SavedLookBody key={look.id} look={look} {...rest} />}
      </DialogContent>
    </Dialog>
  );
}

const NO_POLISHES: ReadonlyMap<string, Polish> = new Map();

/** The polishes of a saved look that are not in the collection. One the catalog no longer has is left out. */
function useOtherPolishes(ids: readonly string[], ready: boolean) {
  const key = ids.join(",");
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; attempt: number; rows: Polish[] | null } | null>(null);
  useEffect(() => {
    if (!ready || !key) return;
    let cancelled = false;
    Promise.all(
      key.split(",").map((id) =>
        getPolish(id).catch((error: unknown) => {
          if (error instanceof ApiError && error.status === 404) return null;
          throw error;
        })
      )
    ).then(
      (rows) => !cancelled && setResult({ key, attempt, rows: rows.filter((row) => row !== null) }),
      () => !cancelled && setResult({ key, attempt, rows: null })
    );
    return () => {
      cancelled = true;
    };
  }, [key, ready, attempt]);
  const current = result?.key === key && result.attempt === attempt ? result : null;
  const status: "loading" | "ready" | "failed" = !ready ? "loading" : !key ? "ready" : !current ? "loading" : current.rows ? "ready" : "failed";
  return { status, rows: (key && current?.rows) || null, retry: () => setAttempt((n) => n + 1) };
}

function SavedLookBody({
  look,
  owned,
  ownedLoading,
  onWear,
  onCopyList,
  onShareLink,
  shared,
  colorSearchHref,
  onColorSearch,
  ...list
}: Omit<SavedLookDialogProps, "look" | "onOpenChange"> & { look: SavedLook }) {
  const others = useOtherPolishes(unknownShadeIds(look, owned ?? NO_POLISHES), !ownedLoading);
  const opened = useMemo(() => {
    const polishes = new Map(owned ?? []);
    for (const row of others.rows ?? []) polishes.set(row.id, row);
    return openSavedLook(look, polishes);
  }, [look, owned, others.rows]);
  const ready = others.status === "ready";
  const { wear } = lookReadiness(opened);
  const items = shoppingItemsForLook(opened);
  const facts = [
    `${LOOK_OCCASION_LABELS[look.vibe.occasion]} · ${LOOK_MOOD_LABELS[look.vibe.mood]}`,
    ...(opened.minutes ? [`${opened.minutes} min`] : []),
    `saved ${new Date(look.savedAt).toLocaleDateString(undefined, { dateStyle: "medium" })}`,
  ];

  return (
    <>
      <DialogHeader>
        <DialogTitle>{look.name}</DialogTitle>
        <DialogDescription>
          {opened.description} {facts.join(" · ")}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-6">
        <LookSwatchStrip steps={opened.steps} className="h-10" />

        <section aria-labelledby="saved-look-steps">
          <h3 id="saved-look-steps" className="text-sm font-semibold">
            Polishes
          </h3>
          <ul className="divide-y divide-border">
            {opened.steps.map((step) => (
              <li key={`${step.role}-${step.label}`} className="flex items-center gap-3 py-2">
                <ColorDot hex={step.hex} size="lg" className="shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{step.label}</p>
                  {step.polish ? (
                    <PolishLink polish={step.polish} returnTo={list.returnTo} />
                  ) : step.savedAs ? (
                    <>
                      <p className="truncate text-sm font-medium">{step.savedAs.name}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {step.savedAs.brand}
                        {ready && " · no longer in the catalog"}
                      </p>
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground">No polish chosen</p>
                  )}
                </div>
                {(step.polish || ready) && <OwnershipPill owned={step.source === "owned"} />}
              </li>
            ))}
          </ul>
        </section>

        <LookInstructions order={savedLookOrder(opened)} notes={finishNotes(opened)} />

        <section aria-labelledby="saved-look-shop">
          <h3 id="saved-look-shop" className="text-sm font-semibold">
            Still to add
          </h3>
          {others.status === "loading" ? (
            <p role="status" className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Checking what you own…
            </p>
          ) : others.status === "failed" ? (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span>Couldn&apos;t check what you still need for this look.</span>
              <TryAgainButton onClick={others.retry} />
            </div>
          ) : items.length === 0 ? (
            <p className="py-2 text-sm">You own every polish in this look.</p>
          ) : (
            <ShoppingItems items={items} {...list} />
          )}
        </section>
      </div>
      <DialogFooter className="sm:flex-wrap">
        {colorSearchHref && <LookColorSearchLink href={colorSearchHref} onClick={onColorSearch} />}
        {onShareLink && (
          <Button type="button" variant="ghost" size="sm" onClick={onShareLink}>
            <Share2 className="size-4" aria-hidden />
            {shared ? "Manage share link" : "Share link"}
          </Button>
        )}
        {ready && items.length > 0 && (
          <Button type="button" variant="outline" size="sm" onClick={() => onCopyList(opened)}>
            <Copy className="size-4" aria-hidden />
            Copy list
          </Button>
        )}
        {onWear && wear !== "no" && (
          <Button type="button" size="sm" variant={wear === "ready" ? "default" : "outline"} onClick={() => onWear(opened)}>
            <Paintbrush className="size-4" aria-hidden />
            Wear this
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
