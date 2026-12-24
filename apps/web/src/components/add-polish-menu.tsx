"use client";

import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { FileSpreadsheet, PencilLine, ScanBarcode } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ADD_POLISH_OPTIONS, type AddPolishOptionId } from "@/lib/add-polish-options";

const ADD_POLISH_OPTION_ICONS: Record<AddPolishOptionId, LucideIcon> = {
  scan: ScanBarcode,
  import: FileSpreadsheet,
  manual: PencilLine,
};

/**
 * "+ Add Polish" as a choice of three (scan a bottle, import a spreadsheet, add manually) instead
 * of a link straight to the manual form. Used by the dashboard and `/polishes` headers; the
 * options and their order live in `lib/add-polish-options.ts`.
 */
export function AddPolishMenu({
  disabled = false,
  align = "end",
  triggerClassName,
}: {
  disabled?: boolean;
  /** Extra classes for the "+ Add Polish" button (e.g. an empty state's primary look). */
  triggerClassName?: string;
  /** Which edge of the button the menu lines up with. */
  align?: "start" | "center" | "end";
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button disabled={disabled} className={triggerClassName}>
          + Add Polish
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="w-72 max-w-[calc(100vw-2rem)]">
        <DropdownMenuLabel>Add a polish</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {ADD_POLISH_OPTIONS.map((option) => {
          const Icon = ADD_POLISH_OPTION_ICONS[option.id];
          return (
            <DropdownMenuItem key={option.id} asChild className="min-h-12 cursor-pointer items-start gap-3 py-2">
              <Link href={option.href}>
                <Icon className="mt-0.5 size-4" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block font-medium">{option.title}</span>
                  <span className="block text-xs text-muted-foreground">{option.description}</span>
                </span>
              </Link>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
