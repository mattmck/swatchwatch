"use client";

import { useId, useRef, useState } from "react";
import { OwnedDupeList } from "@/components/owned-dupe-list";
import type { ActiveAddGuard, AddGuardChoiceOptions } from "@/hooks/use-add-guard";
import type { AddGuardChoice } from "@/lib/add-guard";
import { splitDupes } from "@/lib/dupes";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface AddGuardDialogProps {
  /** The guard to show (`useAddGuard().active`); null keeps the dialog closed. */
  guard: ActiveAddGuard | null;
  onChoice: (choice: AddGuardChoice, options: AddGuardChoiceOptions) => void;
  /** `returnTo` for the dupe detail links. */
  returnTo?: string;
}

/**
 * Add guard dialog (#266): the owned dupes of a shade the user is about to add or wishlist,
 * as swatch pairs with finish compatibility and links, plus cancel / wishlist instead / add anyway.
 * Colors that are only similar are counted, not listed (#1041). Focus starts on Cancel (the safe choice); Esc,
 * the close button and an overlay click count as cancel.
 */
export function AddGuardDialog({ guard, onChoice, returnTo }: AddGuardDialogProps) {
  // Mirrors the body's checkbox so Esc / overlay / close-button dismissals honor it too.
  const suppressRef = useRef(false);
  const handleChoice: AddGuardDialogProps["onChoice"] = (choice, options) => {
    suppressRef.current = false;
    onChoice(choice, options);
  };

  return (
    <Dialog
      open={guard !== null}
      onOpenChange={(open) => {
        if (!open && guard) handleChoice("cancelled", { suppress: suppressRef.current, via: "dismiss" });
      }}
    >
      {guard && (
        <AddGuardDialogBody
          // Remount per guard so the checkbox never carries over to another shade.
          key={`${guard.request.guardKey}:${guard.request.intent}`}
          guard={guard}
          onChoice={handleChoice}
          onSuppressChange={(value) => {
            suppressRef.current = value;
          }}
          returnTo={returnTo}
        />
      )}
    </Dialog>
  );
}

function AddGuardDialogBody({
  guard,
  onChoice,
  onSuppressChange,
  returnTo,
}: {
  guard: ActiveAddGuard;
  onChoice: AddGuardDialogProps["onChoice"];
  onSuppressChange: (value: boolean) => void;
  returnTo?: string;
}) {
  const { request, response, verdict } = guard;
  const [suppress, setSuppress] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const checkboxId = useId();
  const owning = request.intent === "own";
  const offerWishlist = owning && request.status !== "wishlist";
  const { stopping, stoppingCount, similarCount } = splitDupes(response);

  function choose(choice: AddGuardChoice, via = "button") {
    onChoice(choice, { suppress, via });
  }

  return (
    <DialogContent
      ref={contentRef}
      className="sm:max-w-xl"
      data-testid="add-guard-dialog"
      onOpenAutoFocus={(event) => {
        // Start on Cancel rather than the first dupe link.
        event.preventDefault();
        contentRef.current?.querySelector<HTMLElement>("[data-add-guard-initial-focus]")?.focus();
      }}
    >
      <DialogHeader>
        <DialogTitle>
          {verdict === "dupe-owned" ? "You already own a close dupe" : "You own something similar"}
        </DialogTitle>
        <DialogDescription>
          {stoppingCount === 1 ? "This polish of yours looks" : `These ${stoppingCount} polishes of yours look`} much like{" "}
          <span className="font-medium text-foreground">{request.shadeLabel}</span>.{" "}
          {owning ? "Add it all the same?" : "Put it on your wishlist all the same?"}
        </DialogDescription>
      </DialogHeader>

      <div className="max-h-[50vh] overflow-y-auto">
        <OwnedDupeList
          target={response.target}
          dupes={stopping}
          label="Dupes you own"
          returnTo={returnTo}
          onOpen={() => choose("cancelled", "dupe_link")}
        />
      </div>
      {(stoppingCount > stopping.length || similarCount > 0) && (
        <p className="-mt-2 text-sm text-muted-foreground">
          {[
            stoppingCount > stopping.length ? `Showing the closest ${stopping.length} of ${stoppingCount}.` : null,
            similarCount > 0 ? `You also own ${similarCount} similar ${similarCount === 1 ? "color" : "colors"}.` : null,
          ]
            .filter(Boolean)
            .join(" ")}
        </p>
      )}

      <div className="flex items-center gap-2 text-sm">
        <input
          id={checkboxId}
          type="checkbox"
          checked={suppress}
          onChange={(event) => {
            setSuppress(event.target.checked);
            onSuppressChange(event.target.checked);
          }}
          className="size-4 rounded border-border accent-primary"
        />
        <label htmlFor={checkboxId} className="flex min-h-11 flex-1 cursor-pointer items-center text-muted-foreground">
          Don&apos;t warn me for this shade again this session
        </label>
      </div>

      <DialogFooter>
        <Button variant="outline" data-add-guard-initial-focus onClick={() => choose("cancelled")}>
          Cancel
        </Button>
        {offerWishlist && (
          <Button variant="secondary" onClick={() => choose("wishlisted_instead")}>
            Wishlist instead
          </Button>
        )}
        <Button onClick={() => choose("added_anyway")}>
          {owning ? "Add anyway" : "Wishlist anyway"}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
