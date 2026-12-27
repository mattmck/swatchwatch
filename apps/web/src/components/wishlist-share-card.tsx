"use client";

import { useEffect, useRef, useState } from "react";
import type { WishlistShareStatus } from "swatchwatch-shared";
import { Loader2, Share2 } from "lucide-react";
import { RetryNotice } from "@/components/retry-notice";
import { ShareLinkPanel } from "@/components/share-link-panel";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
 * Owner controls for the opt-in public wishlist link (#268). Renders nothing when the server has
 * `SHAREABLE_WISHLIST_ENABLED` off, and until that is known. A status that cannot be loaded says so with
 * a way to try again: a link that is on must never look as if there were none.
 */
export function WishlistShareCard() {
  const { flags, loaded } = useFeatureFlagsState();
  const off = loaded && !flags.shareableWishlist;
  const { tick, retry } = useOnlineRetry();
  const [answer, setAnswer] = useState<{ tick: number; value: Answer } | null>(null);
  const loading = answer?.tick !== tick;
  /** Goes up with every change made here: a status asked for before it is out of date. */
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

  if (off) return null;
  const value = answer?.value;
  const status = value && value !== "failed" ? value.status : null;
  // Nothing is drawn while the feature may be off, or when the answer is that it is.
  if (value === undefined ? !flags.shareableWishlist : value !== "failed" && !status) return null;

  const keep = (next: WishlistShareStatus) => {
    changes.current += 1;
    setAnswer({ tick, value: { status: next } });
    return next;
  };

  return (
    <Card className="gap-4 border-brand-purple/20">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Share2 className="size-4 text-brand-purple" aria-hidden />
          Share your wishlist
        </CardTitle>
        {status && <CardDescription>{wishlistSharePrivacyNote(status.wishlistCount, status.hiddenCount)}</CardDescription>}
      </CardHeader>
      <CardContent>
        {status ? (
          <ShareLinkPanel
            link={status}
            shareTitle={publicWishlistTitle(status.displayName)}
            offQuestion={{
              text: "Turn the link off? It stops working right away for everyone you sent it to. If you share your wishlist again later, you get a new link.",
              confirm: "Turn off link",
              cancel: "Keep sharing",
            }}
            onCreate={(displayName) => enableWishlistShare({ displayName }).then(keep)}
            onRename={(displayName) => renameWishlistShare({ displayName }).then(keep)}
            onTurnOff={() => revokeWishlistShare().then(keep)}
            replace={{
              question: {
                text: "Replace the link? The old one stops working right away, so everyone you sent it to needs the new one.",
                confirm: "Replace link",
                cancel: "Keep the old link",
              },
              run: () => rotateWishlistShare().then(keep),
            }}
            onStale={() => {
              setAnswer(null);
              retry();
            }}
          />
        ) : value === "failed" ? (
          <RetryNotice message="We couldn't check whether your wishlist is shared." onRetry={retry} busy={loading} />
        ) : (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            Checking your share link…
          </p>
        )}
      </CardContent>
    </Card>
  );
}
