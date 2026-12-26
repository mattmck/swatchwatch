"use client";

import { useState } from "react";
import { Download, FileJson, FileSpreadsheet, Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { CollectionExportFormat } from "swatchwatch-shared";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { exportCollection } from "@/lib/api";
import { saveBlobAsFile } from "@/lib/collection-export";

/** Downloads the caller's whole collection (every inventory status) through the authenticated API. */
export function useCollectionExport() {
  const [pending, setPending] = useState<CollectionExportFormat | null>(null);

  async function handleExport(format: CollectionExportFormat) {
    if (pending) return;
    setPending(format);
    try {
      const { blob, filename } = await exportCollection(format);
      saveBlobAsFile(blob, filename);
      toast.success(`Exported your collection as ${format.toUpperCase()}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Export failed");
    } finally {
      setPending(null);
    }
  }

  return { pending: pending !== null, exportAs: (format: CollectionExportFormat) => void handleExport(format) };
}

/** The two file formats, for any dropdown menu. */
export function CollectionExportItems({
  disabled,
  onExport,
}: {
  disabled?: boolean;
  onExport: (format: CollectionExportFormat) => void;
}) {
  return (
    <>
      <DropdownMenuItem disabled={disabled} onSelect={() => onExport("csv")}>
        <FileSpreadsheet className="size-4" aria-hidden="true" />
        Export as CSV (spreadsheet)
      </DropdownMenuItem>
      <DropdownMenuItem disabled={disabled} onSelect={() => onExport("json")}>
        <FileJson className="size-4" aria-hidden="true" />
        Export as JSON
      </DropdownMenuItem>
    </>
  );
}

/** "Export" menu for `/polishes` (issue #264). */
export function CollectionExportMenu({ disabled = false }: { disabled?: boolean }) {
  const { pending, exportAs } = useCollectionExport();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" disabled={pending || disabled} aria-label="Export collection">
          {pending ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
          Export
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <CollectionExportItems onExport={exportAs} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
