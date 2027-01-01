"use client";

import { Archive, Droplets, Heart, Package, PackageX, SearchX } from "lucide-react";
import { allElsewhereMessage, type PlacedElsewhere } from "swatchwatch-shared";
import { PLACES_HREF } from "@/lib/app-nav";
import { PRIMARY_ADD_POLISH_OPTION } from "@/lib/add-polish-options";
import { AddPolishMenu } from "@/components/add-polish-menu";
import { EMPTY_STATE_PRIMARY_CLASS, EmptyState } from "@/components/empty-state";
import { trackOnboardingStepClicked } from "@/lib/metrics-events";
import { GETTING_STARTED_STEPS, type PolishesEmptyStateKind } from "@/lib/onboarding";

const IMPORT_HREF = GETTING_STARTED_STEPS.find((step) => step.id === "import")?.href ?? "/polishes/import";

/**
 * Empty `/polishes` table: says what the current view will hold and offers the action that fills
 * it. The empty collection leads with scanning a bottle; "Browse the catalog" stays on the page
 * (switches to All and focuses the search box).
 */
export function PolishesEmptyState({
  kind,
  onBrowseCatalog,
  onClearFilters,
  onSearchCatalog,
  place,
  elsewhere,
  onShowBoth,
}: {
  kind: PolishesEmptyStateKind;
  /** Switch to every polish (All) and focus the search box. */
  onBrowseCatalog: () => void;
  onClearFilters: () => void;
  /** Same search and filters over every polish; given only while the list is limited to a status. */
  onSearchCatalog?: () => void;
  /** With kind `place`: its name, or null for the polishes that live nowhere. */
  place?: string | null;
  /** With kind `place`: the polishes there that are on the list this one is not (`placedElsewhere`). */
  elsewhere?: PlacedElsewhere | null;
  onShowBoth?: () => void;
}) {
  // Only the empty collection is an onboarding step (the user owns nothing there).
  const browse = () => {
    trackOnboardingStepClicked({ step: "search", surface: "polishes_empty", ownedCount: 0 });
    onBrowseCatalog();
  };

  switch (kind) {
    case "collection":
      return (
        <EmptyState
          icon={Droplets}
          title="Your collection starts here"
          description="Polishes you own show up here, ready to sort and filter."
          actionLabel={PRIMARY_ADD_POLISH_OPTION.title}
          actionHref={PRIMARY_ADD_POLISH_OPTION.href}
          onAction={() => trackOnboardingStepClicked({ step: "scan", surface: "polishes_empty", ownedCount: 0 })}
          secondaryAction={[
            { label: "Browse the catalog", onClick: browse },
            {
              label: "Import",
              href: IMPORT_HREF,
              onClick: () => trackOnboardingStepClicked({ step: "import", surface: "polishes_empty", ownedCount: 0 }),
            },
          ]}
        />
      );
    case "wishlist":
      return (
        <EmptyState
          icon={Heart}
          title="Nothing on your wishlist yet"
          description="Tap the heart on any polish in the catalog to keep it here for later."
          actionLabel="Browse the catalog"
          onAction={onBrowseCatalog}
        />
      );
    case "status":
      return (
        <EmptyState
          icon={Archive}
          title="No polishes with this status"
          description="Polishes you destash or archive from your collection land here."
          actionLabel="Show every polish"
          onAction={onBrowseCatalog}
        />
      );
    case "place":
      if (elsewhere && place !== undefined) {
        return (
          <EmptyState icon={Package} {...allElsewhereMessage(place, elsewhere)} actionLabel="Show them too" onAction={onShowBoth} />
        );
      }
      return place === null ? (
        <EmptyState
          icon={Package}
          title="Every polish has a place"
          description="A polish you add without one shows up here."
          actionLabel="Show my collection"
          onAction={onClearFilters}
        />
      ) : (
        <EmptyState
          icon={Package}
          title={place ? `Nothing lives in ${place} yet` : "Nothing lives here yet"}
          description="In My Collection, tap Select, tick the polishes and move them here."
          actionLabel="Show my collection"
          onAction={onClearFilters}
        />
      );
    case "place-gone":
      return (
        <EmptyState
          icon={PackageX}
          title="This place is not there any more"
          description="It may have been deleted. The polishes that lived there are still in your collection."
          actionLabel="Show my collection"
          onAction={onClearFilters}
          secondaryAction={{ label: "See your places", href: PLACES_HREF }}
        />
      );
    case "filtered":
      return (
        <EmptyState
          icon={SearchX}
          title="No matches"
          description={
            onSearchCatalog
              ? "Nothing of yours fits. It may still be in the catalog."
              : "Nothing in the catalog fits. Check the spelling, or clear the filters."
          }
          actionLabel={onSearchCatalog ? "Search the whole catalog" : "Clear filters"}
          onAction={onSearchCatalog ?? onClearFilters}
          secondaryAction={onSearchCatalog && { label: "Clear filters", onClick: onClearFilters }}
        />
      );
    case "catalog":
      return (
        <EmptyState
          title="No polishes yet"
          description="The catalog is empty right now. Add the first polish yourself."
          action={<AddPolishMenu align="center" triggerClassName={EMPTY_STATE_PRIMARY_CLASS} />}
        />
      );
  }
}
