"use client";

import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { NO_PLACE } from "swatchwatch-shared";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PLACES_HREF } from "@/lib/app-nav";
import type { StoragePlacesState } from "@/lib/storage-places-store";

/** What the filter is set to, in words; null while the places are not known. */
export function placeFilterName(value: string, places: StoragePlacesState["places"]): string | null {
  if (value === NO_PLACE) return "No place";
  return places?.find((place) => place.id === value)?.name ?? null;
}

/**
 * The Place filter of `/polishes`, and the way to the Places page. `value`: a place's id, `none`, or "" for
 * every place.
 */
export function PlaceFilter({
  value,
  onChange,
  state,
}: {
  value: string;
  onChange: (value: string) => void;
  state: StoragePlacesState & { retry: () => void };
}) {
  const { places, withoutPlace, failed, loading, retry } = state;
  const name = value ? (placeFilterName(value, places) ?? "One place") : "Any place";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant={value ? "secondary" : "outline"}
          size="sm"
          className="h-8 max-w-48"
          aria-label={`Filter by place: ${name}`}
        >
          <span className="truncate">{name}</span>
          <ChevronDown className="size-3.5 opacity-60" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" collisionPadding={16} className="max-h-[60dvh] w-64 overflow-y-auto">
        <DropdownMenuLabel>Place</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          <DropdownMenuRadioItem value="">Any place</DropdownMenuRadioItem>
          {places?.map((place) => (
            <DropdownMenuRadioItem key={place.id} value={place.id}>
              <span className="min-w-0 flex-1 truncate">{place.name}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{place.count}</span>
            </DropdownMenuRadioItem>
          ))}
          {places && places.length > 0 && (
            <DropdownMenuRadioItem value={NO_PLACE}>
              <span className="min-w-0 flex-1">No place</span>
              <span className="text-xs text-muted-foreground tabular-nums">{withoutPlace}</span>
            </DropdownMenuRadioItem>
          )}
        </DropdownMenuRadioGroup>
        {!places && (
          <DropdownMenuItem
            disabled={loading}
            onSelect={(event) => {
              event.preventDefault();
              retry();
            }}
          >
            {loading || !failed ? "Loading your places…" : "Your places could not be loaded. Try again"}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={PLACES_HREF}>{places?.length === 0 ? "Set up your places" : "Manage places"}</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
