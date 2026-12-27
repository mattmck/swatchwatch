"use client";

import { useRef } from "react";
import type { LookShareStatus } from "swatchwatch-shared";
import { CloudUpload, Paintbrush, Share2, Smartphone, Trash2 } from "lucide-react";
import { BrandSpinner } from "@/components/brand-spinner";
import { ErrorState } from "@/components/error-state";
import { Button } from "@/components/ui/button";
import type { SavedLook } from "@/lib/looks-saved";
import { savedLookFacts } from "@/lib/saved-look-view";
import { LookSwatchStrip } from "./look-card";
import { LookName } from "./look-name";
import { Notice, TryAgainButton } from "./notice";

interface SavedLooksProps {
  looks: readonly SavedLook[];
  /** Looks the account has not taken yet. */
  pendingIds: ReadonlySet<string>;
  /** Looks whose new name the account has not taken yet. */
  unsentNameIds: ReadonlySet<string>;
  status: "loading" | "ready" | "error";
  onRetry: () => void;
  shares: ReadonlyMap<string, LookShareStatus> | null;
  onOpen: (look: SavedLook) => void;
  /** Omitted while the mani log is off. */
  onWear?: (look: SavedLook, position: number) => void;
  /** Resolves true when the look has the new name. */
  onRename: (look: SavedLook, name: string) => Promise<boolean>;
  /** Send a look that is only on this device to the account. */
  onUpload: (look: SavedLook) => void;
  /** Resolves true when the look is gone. */
  onRemove: (look: SavedLook) => Promise<boolean>;
}

/** Where a saved look is from, when it was saved and, while there is a mani log, when it was worn. */
function SavedLookLines({ look, showWorn }: { look: SavedLook; showWorn: boolean }) {
  const { from, saved, worn } = savedLookFacts(look);
  return (
    <div className="text-xs text-muted-foreground">
      <p>
        {from} · {saved}
      </p>
      {showWorn && worn && <p>{worn}</p>}
    </div>
  );
}

/** The Saved tab: every saved look, with a way into it, and what is true when the list could not be loaded. */
export function SavedLooks({ looks, pendingIds, unsentNameIds, status, onRetry, shares, onOpen, onWear, onRename, onUpload, onRemove }: SavedLooksProps) {
  const region = useRef<HTMLDivElement>(null);

  if (looks.length === 0) {
    if (status === "loading") return <BrandSpinner label="Loading your saved looks…" />;
    if (status === "error") {
      return (
        <ErrorState
          title="Couldn't load your saved looks"
          message="They are safe in your account. Check your connection and try again."
          onRetry={onRetry}
          className="min-h-[240px]"
        />
      );
    }
  }

  return (
    // Takes the focus when a look is removed, since the button that did it is gone.
    <div ref={region} tabIndex={-1} role="region" aria-label="Saved looks" className="space-y-4 rounded-lg outline-none">
      {status === "error" && (
        <Notice alert actions={<TryAgainButton onClick={onRetry} />}>
          Couldn&apos;t load your saved looks. These are the ones kept on this device, so some may be missing.
        </Notice>
      )}
      {looks.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          No saved looks yet. Tap <span className="font-medium text-foreground">Save</span> on a look to keep it here,
          on every device you sign in on.
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {looks.map((look, index) => (
            <li key={look.id} className="flex flex-col gap-2 rounded-lg border border-border p-3">
              <LookName look={look} onRename={(name) => onRename(look, name)} />
              <SavedLookLines look={look} showWorn={onWear !== undefined} />
              <LookSwatchStrip steps={look.steps} className="h-8" />
              <p className="line-clamp-2 text-xs text-muted-foreground">{look.steps.map((s) => s.name ?? s.label).join(" · ")}</p>
              {pendingIds.has(look.id) && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5">
                    <Smartphone className="size-3.5" aria-hidden />
                    Only on this device
                  </span>
                  <Button type="button" size="sm" variant="ghost" onClick={() => onUpload(look)}>
                    <CloudUpload className="size-4" aria-hidden />
                    Save to account
                  </Button>
                </div>
              )}
              {unsentNameIds.has(look.id) && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5">
                    <Smartphone className="size-3.5" aria-hidden />
                    New name not in your account yet
                  </span>
                  <Button type="button" size="sm" variant="ghost" onClick={onRetry}>
                    <CloudUpload className="size-4" aria-hidden />
                    Try again
                  </Button>
                </div>
              )}
              {shares?.has(look.id) && (
                <p className="flex items-center gap-1.5 text-xs">
                  <Share2 className="size-3.5 text-brand-purple" aria-hidden />
                  Has a share link
                </p>
              )}
              <div className="mt-auto flex gap-2">
                <Button type="button" size="sm" className="flex-1" aria-label={`Open ${look.name}`} onClick={() => onOpen(look)}>
                  Open
                </Button>
                {onWear && (
                  <Button type="button" size="sm" variant="outline" aria-label={`Wear ${look.name}`} onClick={() => onWear(look, index)}>
                    <Paintbrush className="size-4" aria-hidden />
                    Wear
                  </Button>
                )}
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Remove ${look.name} from saved looks`}
                  onClick={() => void onRemove(look).then((removed) => removed && region.current?.focus())}
                >
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
