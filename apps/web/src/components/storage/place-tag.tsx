"use client";

import { Package } from "lucide-react";
import { placeOfPolish, type Polish } from "swatchwatch-shared";
import { useUserFeatures } from "@/lib/use-user-features";
import { cn } from "@/lib/utils";

/**
 * Where a polish lives, in small text under its name (#1117). Nothing for a polish without a place, for one the
 * user does not have, and while the feature is off. Never on a page that strangers see.
 */
export function PlaceTag({
  polish,
  className,
}: {
  polish: Pick<Polish, "status" | "storagePlace"> | null | undefined;
  className?: string;
}) {
  const { storagePlaces } = useUserFeatures();
  const place = storagePlaces && polish ? placeOfPolish(polish) : null;
  if (!place) return null;
  return (
    <span className={cn("flex w-fit max-w-full items-center gap-1 text-xs text-muted-foreground", className)} data-testid="place-tag">
      <Package className="size-3 shrink-0" aria-hidden="true" />
      <span className="sr-only">Lives in </span>
      <span className="truncate">{place.name}</span>
    </span>
  );
}
