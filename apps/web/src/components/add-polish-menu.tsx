"use client";

import { useState } from "react";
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
import { addPolishOptions, type AddPolishOptionId } from "@/lib/add-polish-options";
import { useUserFeatures } from "@/lib/use-user-features";

const ADD_POLISH_OPTION_ICONS: Record<AddPolishOptionId, LucideIcon> = {
  scan: ScanBarcode,
  import: FileSpreadsheet,
  manual: PencilLine,
};

/**
 * "+ Add Polish" as a choice (scan a bottle, import a spreadsheet, and add manually while that is on) instead
 * of a link straight to the manual form. Used by the dashboard and `/polishes` headers; the
 * options and their order live in `lib/add-polish-options.ts`. `disabled` (offline) also closes
 * an open menu, so its links cannot be used after the button is.
 */
export function AddPolishMenu({
  disabled = false,
  align = "end",
  triggerClassName,
  triggerVariant = "default",
}: {
  disabled?: boolean;
  /** Extra classes for the "+ Add Polish" button (e.g. an empty state's primary look). */
  triggerClassName?: string;
  /** "outline" where the page has another primary action. */
  triggerVariant?: "default" | "outline";
  /** Which edge of the button the menu lines up with. */
  align?: "start" | "center" | "end";
}) {
  const features = useUserFeatures();
  const [open, setOpen] = useState(false);
  // Going offline with the menu open: close it now, and keep it closed when `disabled` clears.
  if (disabled && open) setOpen(false);

  return (
    <DropdownMenu open={open && !disabled} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button disabled={disabled} variant={triggerVariant} className={triggerClassName}>
          + Add Polish
        </Button>
      </DropdownMenuTrigger>
      {/* collisionPadding keeps a margin from the screen edge when the button wraps to the left on a phone. */}
      <DropdownMenuContent align={align} collisionPadding={16} className="w-72 max-w-[calc(100vw-2rem)]">
        <DropdownMenuLabel>Add a polish</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {addPolishOptions(features).map((option) => {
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
