"use client";

import { useState, type FormEvent } from "react";
import type { BarcodeLookupItem, CatalogSearchResult, SharedBarcode } from "swatchwatch-shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { moveBarcode, searchCatalog } from "@/lib/api";
import { polishText } from "@/lib/admin-barcodes";
import { loadErrorMessage } from "@/lib/offline";
import { cn } from "@/lib/utils";
import { DecisionDialog } from "./decision-dialog";

const FOUND_LIMIT = 8;

type Target = Pick<CatalogSearchResult, "shadeId" | "brand" | "name">;

/** Picks the polish a shared code should answer, and names both before anything is saved. */
export function MoveDialog({
  code,
  shared,
  onMoved,
  onClose,
}: {
  code: BarcodeLookupItem;
  shared: SharedBarcode;
  onMoved: (codes: BarcodeLookupItem[], message: string) => void;
  onClose: (outcome: "done" | "cancelled" | "failed") => void;
}) {
  const current = shared.shade;
  const [search, setSearch] = useState("");
  const [searching, setSearching] = useState(false);
  const [found, setFound] = useState<CatalogSearchResult[] | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  // A retired code usually goes back to the polish it was on.
  const [target, setTarget] = useState<Target | null>(
    shared.retired && current?.active ? { shadeId: String(current.shadeId), brand: current.brand, name: current.name } : null
  );
  const isCurrent = (shadeId: string) => !shared.retired && Number(shadeId) === current?.shadeId;

  async function find(event: FormEvent) {
    event.preventDefault();
    if (!search.trim()) return;
    setSearching(true);
    setSearchError(null);
    try {
      setFound((await searchCatalog(search.trim(), FOUND_LIMIT)).results);
    } catch (error: unknown) {
      setFound(null);
      setSearchError(loadErrorMessage(error, "The search failed. Try again."));
    } finally {
      setSearching(false);
    }
  }

  const from = current ? polishText(current) : "no polish";
  return (
    <DecisionDialog
      title={shared.retired ? "Put this code back in service" : "Point this code at another polish"}
      description={
        shared.retired
          ? `${code.gtin} is retired. It was on ${from}.`
          : `Everyone who scans ${code.gtin} gets ${from} now. Find the right polish.`
      }
      confirmLabel={target ? `Point it at ${target.name}` : "Pick a polish"}
      ready={target !== null}
      onConfirm={async () => {
        if (!target) return;
        const { codes } = await moveBarcode({
          gtin: code.gtin,
          expectedShadeId: current?.shadeId ?? null,
          expectedRetired: shared.retired,
          shadeId: Number(target.shadeId),
        });
        onMoved(codes, `${code.gtin} now answers ${polishText(target)}.`);
      }}
      onClose={onClose}
    >
      <form onSubmit={(event) => void find(event)} className="flex gap-2">
        <Input
          type="search"
          className="min-w-0 flex-1"
          aria-label="Find the right polish"
          placeholder="Brand or polish name"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Button type="submit" variant="outline" disabled={searching || !search.trim()}>
          {searching ? "Finding…" : "Find"}
        </Button>
      </form>
      {searchError && (
        <p role="alert" className="text-sm text-destructive">
          {searchError}
        </p>
      )}
      <div role="status" className="sr-only">
        {found && (found.length === 0 ? "No polish found" : `${found.length} polishes found`)}
      </div>
      {found?.length === 0 && <p className="text-sm text-muted-foreground">No polish in the catalog has a name like that.</p>}
      {found && found.length > 0 && (
        <ul aria-label="Polishes found" className="max-h-56 divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {found.map((result) => {
            const picked = target?.shadeId === result.shadeId;
            return (
              <li key={result.shadeId}>
                <button
                  type="button"
                  aria-pressed={picked}
                  disabled={isCurrent(result.shadeId)}
                  onClick={() => setTarget(result)}
                  className={cn(
                    "flex min-h-11 w-full flex-col justify-center px-3 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60",
                    picked && "bg-muted font-medium"
                  )}
                >
                  <span>{polishText(result)}</span>
                  <span className="text-xs font-normal text-muted-foreground">
                    {[isCurrent(result.shadeId) ? "What it answers now" : null, result.collection, `polish ${result.shadeId}`].filter(Boolean).join(" · ")}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {target && (
        <p className="rounded-lg bg-muted/60 p-3 text-sm" data-testid="barcode-change">
          <strong>{code.gtin}</strong> will answer <strong>{polishText(target)}</strong>
          {shared.retired ? "" : <> instead of <strong>{from}</strong></>}, for everyone. Nobody&apos;s collection changes, and
          a store&apos;s next update cannot change it back.
        </p>
      )}
    </DecisionDialog>
  );
}
