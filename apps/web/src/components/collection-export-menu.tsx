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
import { CollectionExportError, saveBlobAsFile } from "@/lib/collection-export";
import { loadErrorMessage } from "@/lib/offline";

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
      toast.error("Your polishes could not be exported", { description: loadErrorMessage(error, "Try again.") });
    } finally {
      setPending(null);
    }
  }

  return { pending: pending !== null, exportAs: (format: CollectionExportFormat) => void handleExport(format) };
}

/**
 * The same download as two buttons, for a page or a dialog (`/account`, #1041). It says what happened
 * beside them: a toast would lie over the dialog.
 */
export function CollectionExportButtons({ className }: { className?: string }) {
  const [pending, setPending] = useState<CollectionExportFormat | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function download(format: CollectionExportFormat) {
    setPending(format);
    setSaved(null);
    setError(null);
    try {
      const { blob, filename } = await exportCollection(format);
      saveBlobAsFile(blob, filename);
      setSaved(filename);
    } catch (err) {
      // The API's own words for a failure ("Internal server error") help nobody.
      const failed = "Your polishes could not be exported. Try again.";
      setError(err instanceof CollectionExportError ? failed : loadErrorMessage(err, failed));
    } finally {
      setPending(null);
    }
  }

  return (
    <div className={className}>
      <div className="flex flex-wrap gap-2">
        {(["csv", "json"] as const).map((format) => (
          <Button key={format} type="button" variant="outline" disabled={pending !== null} onClick={() => void download(format)}>
            {pending === format ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="size-4" aria-hidden="true" />
            )}
            {format === "csv" ? "Spreadsheet (CSV)" : "JSON file"}
          </Button>
        ))}
      </div>
      <p role="status" className="text-sm text-muted-foreground">
        {saved && <span className="mt-2 block break-words">Saved to your downloads as {saved}.</span>}
      </p>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** What the export holds and what it leaves out, wherever it is offered as a copy to keep. */
export const EXPORT_CONTENTS_NOTE =
  "Every polish on your lists, with your counts, notes, ratings, prices and wear counts. Photos, single manis and saved looks are not in it.";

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
