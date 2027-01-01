"use client";

import { useRef } from "react";
import type { LookShareStatus } from "swatchwatch-shared";
import { Bookmark, CloudUpload, Paintbrush, Share2, Smartphone, Trash2 } from "lucide-react";
import { BrandSpinner } from "@/components/brand-spinner";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { LookHand } from "@/components/look-hand";
import { Button } from "@/components/ui/button";
import type { SavedLook } from "@/lib/looks-saved";
import { savedLookFacts } from "@/lib/saved-look-view";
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
  /** Lead to the looks there are to save. */
  onFindLooks: () => void;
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
    <div className="text-sm text-muted-foreground">
      <p>
        {from} · {saved}
      </p>
      {showWorn && worn && <p>{worn}</p>}
    </div>
  );
}

/** The Saved tab: every saved look, with a way into it, and what is true when the list could not be loaded. */
export function SavedLooks({ looks, pendingIds, unsentNameIds, status, onRetry, shares, onOpen, onFindLooks, onWear, onRename, onUpload, onRemove }: SavedLooksProps) {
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
        <EmptyState
          icon={Bookmark}
          title="No saved looks yet"
          description="Tap Save on a look to keep it here, on every device you sign in on."
          actionLabel="See looks for your vibe"
          onAction={onFindLooks}
          className="min-h-0 py-0"
        />
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {looks.map((look, index) => (
            <li key={look.id} className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
              <div>
                <LookName look={look} onRename={(name) => onRename(look, name)} />
                <SavedLookLines look={look} showWorn={onWear !== undefined} />
              </div>
              <LookHand steps={look.steps} size="md" />
              <p className="line-clamp-2 text-sm">{look.steps.map((s) => s.name ?? s.label).join(" · ")}</p>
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
                <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                  <Share2 className="size-3.5" aria-hidden />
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
