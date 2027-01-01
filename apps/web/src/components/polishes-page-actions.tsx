"use client";

import { useState } from "react";
import Link from "next/link";
import { Dices, MoreHorizontal, Upload } from "lucide-react";
import { AddPolishMenu } from "@/components/add-polish-menu";
import { CollectionExportItems, CollectionExportMenu, useCollectionExport } from "@/components/collection-export-menu";
import { NavIcon } from "@/components/nav-icon";
import { PickForMeDialog, type PickList } from "@/components/pick-for-me";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PLACES_HREF } from "@/lib/app-nav";
import { useUserFeatures } from "@/lib/use-user-features";

const IMPORT_HREF = "/polishes/import";

/**
 * The `/polishes` header actions: "+ Add Polish" always, with Pick for me, Export and Import as
 * buttons on wide screens and behind "More" on phones, so the list starts higher. Everything is
 * disabled while a saved copy is shown (`offline`). `showImport` is off when the page's empty state
 * has its own Import button. `pickFrom`: what the list is narrowed to, which is then what Pick for me draws from.
 */
export function PolishesPageActions({
  offline,
  showImport,
  pickFrom,
}: {
  offline: boolean;
  showImport: boolean;
  pickFrom: PickList | null;
}) {
  const features = useUserFeatures();
  const [picking, setPicking] = useState(false);
  const { pending, exportAs } = useCollectionExport();

  return (
    <div className="flex shrink-0 items-center gap-2">
      <div className="hidden items-center gap-2 lg:flex">
        <Button type="button" variant="outline" disabled={offline} onClick={() => setPicking(true)}>
          <Dices aria-hidden="true" />
          Pick for me
        </Button>
        <CollectionExportMenu disabled={offline} />
        {showImport &&
          (offline ? (
            <Button variant="outline" disabled>
              <Upload aria-hidden="true" />
              Import
            </Button>
          ) : (
            <Button asChild variant="outline">
              <Link href={IMPORT_HREF}>
                <Upload aria-hidden="true" />
                Import
              </Link>
            </Button>
          ))}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" size="icon" className="lg:hidden" disabled={offline} aria-label={`More: import, export, pick for me${features.storagePlaces ? ", places" : ""}`}>
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" collisionPadding={16} className="w-64">
          <DropdownMenuItem asChild>
            <Link href={IMPORT_HREF}>
              <Upload aria-hidden="true" />
              Import a spreadsheet
            </Link>
          </DropdownMenuItem>
          <CollectionExportItems disabled={pending} onExport={exportAs} />
          <DropdownMenuItem onSelect={() => setPicking(true)}>
            <Dices aria-hidden="true" />
            Pick for me
          </DropdownMenuItem>
          {/* On a wide screen it is in the sidebar. */}
          {features.storagePlaces && (
            <DropdownMenuItem asChild>
              <Link href={PLACES_HREF}>
                <NavIcon id="places" />
                Places
              </Link>
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <AddPolishMenu disabled={offline} />
      <PickForMeDialog open={picking} onOpenChange={setPicking} from={pickFrom} />
    </div>
  );
}
