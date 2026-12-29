"use client";

import type { Polish } from "swatchwatch-shared";
import { PickForMePanel, pickDescription } from "@/components/pick-for-me";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useUserFeatures } from "@/lib/use-user-features";

interface PilePickDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Everything the user owns: what a pick is weighed against. */
  owned: Polish[];
  /** Ids of the pile it is drawn from. */
  pile: ReadonlySet<string>;
}

/** "Just pick one" (#1130): Pick for me, from the pile only. */
export function PilePickDialog({ open, onOpenChange, owned, pile }: PilePickDialogProps) {
  const features = useUserFeatures();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Just pick one</DialogTitle>
          <DialogDescription>{pickDescription(features, true)}</DialogDescription>
        </DialogHeader>
        {open && <PickForMePanel polishes={owned} among={pile} source="looks-pile" />}
      </DialogContent>
    </Dialog>
  );
}
