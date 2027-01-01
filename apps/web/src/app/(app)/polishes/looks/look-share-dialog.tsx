"use client";

import type { LookShareStatus } from "swatchwatch-shared";
import { Loader2 } from "lucide-react";
import { RetryNotice } from "@/components/retry-notice";
import { ShareLinkPanel, SharePrivacyNote } from "@/components/share-link-panel";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { createLookShare, renameLookShare, revokeLookShare } from "@/lib/api";
import { LOOK_SHARE_PRIVACY_NOTE } from "@/lib/look-share";

export interface LookShareTarget {
  /** The saved look's key (`SavedLook.id`). */
  lookKey: string;
  /** The name its owner knows it by, which stays on this side of the link. */
  name: string;
  /** Heads the message in the phone's share sheet, so it is not that name (`lookShareTitle`). */
  shareTitle: string;
}

interface LookShareDialogProps {
  /** The saved look to share; null closes the dialog. */
  target: LookShareTarget | null;
  /** The look's live link, or null when it has none. Means nothing until `links` is "ready". */
  status: LookShareStatus | null;
  /** The account's links: until they are loaded nobody knows whether this look is shared. */
  links: "loading" | "failed" | "ready";
  /** Load the links again. */
  onReload: () => void;
  onOpenChange: (open: boolean) => void;
  /** Called with the new status after creating, renaming or turning off the link. */
  onChange: (status: LookShareStatus) => void;
}

/**
 * Owner controls for one saved look's public link (behind `SHAREABLE_LOOKS_ENABLED`).
 * Render it with `key={target?.lookKey}`.
 */
export function LookShareDialog({ target, status, links, onReload, onOpenChange, onChange }: LookShareDialogProps) {
  const keep = (next: LookShareStatus) => {
    onChange(next);
    return next;
  };
  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-md"
        onOpenAutoFocus={(event) => {
          // The dialog itself: focus in the name field would bring up a phone's keyboard over the rest.
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
      >
        <DialogHeader className="text-left">
          <DialogTitle className="pr-10">{target ? `Share ${target.name}` : "Share look"}</DialogTitle>
          <DialogDescription>
            {links === "ready" && !status?.enabled
              ? LOOK_SHARE_PRIVACY_NOTE
              : "Anyone with the link can see this look, without signing in."}
          </DialogDescription>
        </DialogHeader>

        {links === "failed" ? (
          <RetryNotice message="We couldn't check whether this look is shared." onRetry={onReload} busy={false} />
        ) : links === "loading" || !target ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            Checking this look&rsquo;s link…
          </p>
        ) : (
          <ShareLinkPanel
            link={status ?? { enabled: false, path: null, displayName: null }}
            shareTitle={target.shareTitle}
            offQuestion={{
              text: "Turn the link off? It stops working right away for everyone you sent it to. If you share this look again later, it gets a new link.",
              confirm: "Turn off link",
              cancel: "Keep sharing",
            }}
            onCreate={(displayName) => createLookShare({ lookKey: target.lookKey, displayName }).then(keep)}
            onRename={(displayName) => renameLookShare({ lookKey: target.lookKey, displayName }).then(keep)}
            onTurnOff={() => revokeLookShare(target.lookKey).then(keep)}
            onStale={onReload}
          />
        )}
        {links === "ready" && status?.enabled && <SharePrivacyNote>{LOOK_SHARE_PRIVACY_NOTE}</SharePrivacyNote>}
      </DialogContent>
    </Dialog>
  );
}
