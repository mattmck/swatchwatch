"use client";

import { useEffect, useRef, useState } from "react";
import type { WishlistShareStatus } from "swatchwatch-shared";
import { ChevronDown, Link2, Loader2, Share2 } from "lucide-react";
import { RetryNotice } from "@/components/retry-notice";
import { ShareLinkPanel } from "@/components/share-link-panel";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { useOnlineRetry } from "@/hooks/use-online-retry";
import {
  enableWishlistShare,
  getWishlistShare,
  renameWishlistShare,
  revokeWishlistShare,
  rotateWishlistShare,
} from "@/lib/api";
import { useFeatureFlagsState } from "@/lib/use-feature-flags";
import { publicWishlistTitle, wishlistSharePrivacyNote } from "@/lib/wishlist-share";

/** The last answer: the link's status, null when sharing is switched off on the server, or a failed request. */
type Answer = { status: WishlistShareStatus | null } | "failed";

/**
 * The "Share" button of the wishlist and the dialog with the owner's controls for the opt-in public
 * link (#268, #1017). Renders nothing when the server has `SHAREABLE_WISHLIST_ENABLED` off, until that
 * is known, and while the wishlist is `empty`, unless a link is on: that one can always be turned off.
 * A status that cannot be loaded says so with a way to try again: a link that is on must never look as
 * if there were none.
 */
export function WishlistShare({ empty }: { empty: boolean }) {
  const { flags, loaded } = useFeatureFlagsState();
  const off = loaded && !flags.shareableWishlist;
  const { tick, retry } = useOnlineRetry();
  const [open, setOpen] = useState(false);
  const [answer, setAnswer] = useState<{ tick: number; value: Answer } | null>(null);
  const loading = answer?.tick !== tick;
  /** Goes up with every change sent from here: a status asked for before it is out of date. */
  const changes = useRef(0);

  useEffect(() => {
    if (off) return;
    let cancelled = false;
    const asked = changes.current;
    const settle = (value: Answer) => {
      if (!cancelled && changes.current === asked) setAnswer({ tick, value });
    };
    getWishlistShare().then(
      (status) => settle({ status }),
      () => settle("failed")
    );
    return () => {
      cancelled = true;
    };
  }, [off, tick]);

  // Back from another tab, where the link may have been turned off or replaced.
  useEffect(() => {
    if (!open) return;
    const check = () => {
      if (document.visibilityState === "visible") retry();
    };
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, [open, retry]);

  const value = answer?.value;
  const status = value && value !== "failed" ? value.status : null;
  // Nothing is drawn while the feature may be off, or when the answer is that it is.
  const hidden = off || (value === undefined ? !flags.shareableWishlist : value !== "failed" && !status);
  useBackToClose(open && !hidden, () => {
    setOpen(false);
    return true;
  });
  if (hidden) return null;
  const failure = <RetryNotice message="We couldn't check whether your wishlist is shared." onRetry={retry} busy={loading} />;
  if (value === "failed" && !open) return failure;
  // Both: the counts are from when the status was asked for, the prop knows when the last polish left since.
  const nothingToShare = empty || (status !== null && status.wishlistCount + status.hiddenCount === 0);
  if (nothingToShare && !open && !status?.enabled) return null;

  /** Sends a change and shows its answer, unless a later one has been sent since. */
  const change = async (request: Promise<WishlistShareStatus>) => {
    const mine = (changes.current += 1);
    const next = await request;
    if (changes.current === mine) setAnswer({ tick, value: { status: next } });
    return next;
  };
  const privacyNote = status && wishlistSharePrivacyNote(status.wishlistCount, status.hiddenCount);

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          setOpen(true);
          // What is known may be from a while ago.
          retry();
        }}
      >
        {status?.enabled ? <Link2 aria-hidden /> : <Share2 aria-hidden />}
        {status?.enabled ? "Link is on" : "Share"}
        <span className="sr-only">{status?.enabled ? ": sharing your wishlist" : " your wishlist"}</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="sm:max-w-md"
          onOpenAutoFocus={(event) => {
            // The dialog itself: focus in the name field would bring up a phone's keyboard over the rest.
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>Share your wishlist</DialogTitle>
            <DialogDescription>
              {status && !status.enabled ? privacyNote : "Anyone with the link can see your wishlist, without signing in."}
            </DialogDescription>
          </DialogHeader>
          {status ? (
            <ShareLinkPanel
              link={status}
              shareTitle={publicWishlistTitle(status.displayName)}
              offQuestion={{
                text: "Turn the link off? It stops working right away for everyone you sent it to. If you share your wishlist again later, you get a new link.",
                confirm: "Turn off link",
                cancel: "Keep sharing",
              }}
              onCreate={(displayName) => change(enableWishlistShare({ displayName }))}
              onRename={(displayName) => change(renameWishlistShare({ displayName }))}
              onTurnOff={() => change(revokeWishlistShare())}
              replace={{
                question: {
                  text: "Replace the link? The old one stops working right away, so everyone you sent it to needs the new one.",
                  confirm: "Replace link",
                  cancel: "Keep the old link",
                },
                run: () => change(rotateWishlistShare()),
              }}
              onCheck={getWishlistShare}
              onStale={() => {
                setAnswer(null);
                retry();
              }}
            />
          ) : value === "failed" ? (
            failure
          ) : (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Checking your share link…
            </p>
          )}
          {/* Read before sharing; afterwards the link and its buttons come first. */}
          {status?.enabled && (
            <details className="group rounded-lg border px-3 text-sm">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-medium [&::-webkit-details-marker]:hidden">
                What people can see
                <ChevronDown aria-hidden className="ml-auto size-4 text-muted-foreground transition-transform group-open:rotate-180" />
              </summary>
              <p className="pb-3 text-muted-foreground">{privacyNote}</p>
            </details>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
