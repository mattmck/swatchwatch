"use client";

import { useEffect, useState } from "react";
import { backfillRuns, useBackfillRun, useWatchBackfills } from "@/hooks/use-admin-backfills";
import { MAX_BACKFILL_LIST_ITEMS, parseShadePairs, parseSourceNames } from "@/lib/admin-backfills";
import { listAdminSources } from "@/lib/api";
import { sourceOptions, type SourceOption } from "@/lib/source-suggestions";
import { useConfirm } from "@/components/confirm-dialog";
import { SourceNamesInput } from "@/components/source-names-input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

interface BackfillDefinition {
  id: string;
  title: string;
  /** What it changes, in one plain sentence; `description` has the rules and is folded away. */
  summary: string;
  description: string;
  /** The equivalent shell command (README / docs/agents/dev-commands.md). */
  command: string;
  /** API path after `/api/`. */
  path: string;
  /** Request body key for the keyset cursor, and the report key holding the next one. */
  cursorKey: string;
  nextKey: string;
  /** False for idempotent jobs with no dry run (they only fill gaps). */
  dryRun: boolean;
  defaultLimit: number;
  maxLimit: number;
  /** Offers the comma-separated data source filter (`sources`). */
  sources?: boolean;
  /** Replaces the default "comma-separated, empty = all" hint of the data source input. */
  sourcesHint?: string;
  /** `brand`: only brand stores are suggested. `one`: the job takes exactly one source. */
  sourcesPick?: "brand" | "one";
  /** Offers the approved shade pairs field (`approvedPairs`): a run then touches only those pairs. */
  pairs?: boolean;
  /** Boolean body fields shown as switches. */
  options?: { key: string; label: string; defaultValue: boolean }[];
  /** Counters shown as tiles; `hint` explains one on hover, keyboard focus or tap. */
  metrics: {
    key: string;
    label: string;
    hint: string;
    /** Always 0 in a dry run, so the Apply question leaves it out: a 0 there would read as "changes nothing". */
    applyOnly?: boolean;
  }[];
  /** Object-valued report keys shown as `key value` chips. */
  maps?: { key: string; label: string; format?: (value: unknown) => string }[];
  /** List-valued report keys (findings to review). */
  lists?: { key: string; label: string; format: (item: Record<string, unknown>) => string }[];
  /** Lists kept whole across the run (every item in the downloaded report; the display stays capped). */
  uncappedLists?: string[];
  applyConfirm: string;
  /** Apply deletes or merges for good: the confirmation gets a red button. */
  destructive?: boolean;
}

/** Both colors of a private polish and its catalog match, and how far apart they are (OKLAB). */
const pairColors = (pair: Record<string, unknown>) =>
  `(${pair.hex ?? "no color"} / ${pair.targetHex ?? "no color"}, distance ${pair.hexDistance ?? "not compared"})`;

const BACKFILLS: BackfillDefinition[] = [
  {
    id: "image-variants",
    title: "Catalog thumbnails",
    summary: "Makes the small pictures that catalog images are missing. Only adds files.",
    description:
      "Writes the pre-generated WebP thumbnails missing for catalog images. Idempotent: existing variants are skipped, so a re-run only fills gaps. A batch that has to write many thumbnails ends early (about 45 s) and the run carries on from where it stopped. Run after bumping IMAGE_VARIANT_CROP_VERSION or changing the size ladder.",
    command: "npm run backfill:image-variants --workspace=swatchwatch-functions",
    path: "images-admin/variants/backfill",
    cursorKey: "afterImageId",
    nextKey: "nextAfterImageId",
    dryRun: false,
    defaultLimit: 25,
    maxLimit: 100,
    metrics: [
      {
        key: "scanned",
        label: "Images read",
        hint: "Catalog image records the job has gone through.",
      },
      {
        key: "checked",
        label: "Blobs checked",
        hint: "Image files checked for missing thumbnails. Records that share a file are checked once per batch.",
      },
      {
        key: "complete",
        label: "Already complete",
        hint: "Files that already had every thumbnail size, so nothing was written.",
      },
      {
        key: "variantsWritten",
        label: "Variants written",
        hint: "Thumbnail files created. One image can need several, one per size.",
      },
      {
        key: "skipped",
        label: "Skipped",
        hint: "Records left out because they do not point to an original image in our catalog storage.",
      },
      {
        key: "failed",
        label: "Failed",
        hint: "Images that could not be read, or where at least one thumbnail size could not be made. The first ones of each batch are listed below.",
      },
    ],
    lists: [{ key: "failures", label: "Failures", format: (f) => `image ${f.imageId}: ${f.error}` }],
    applyConfirm: "Generate the missing catalog thumbnails? This writes blobs to storage.",
  },
  {
    id: "barcodes",
    title: "Catalog barcodes",
    summary: "Links the barcode numbers stores publish to their shades, so scanning a bottle finds it.",
    description:
      "Builds catalog barcode rows from stored connector products (product GTIN and variant barcodes). A GTIN belongs to one shade: the first keeps it, later claims are listed as conflicts.",
    command: "npm run backfill:barcodes --workspace=swatchwatch-functions -- --write",
    path: "barcodes-admin/backfill",
    cursorKey: "afterExternalProductId",
    nextKey: "nextAfterExternalProductId",
    dryRun: true,
    defaultLimit: 200,
    maxLimit: 1000,
    metrics: [
      {
        key: "scannedProducts",
        label: "Products read",
        hint: "Store products read: those linked to a shade that carry a barcode number.",
      },
      {
        key: "productsWithGtins",
        label: "With a GTIN",
        hint: "Products with at least one well-formed barcode number (GTIN, the number under a UPC or EAN barcode).",
      },
      {
        key: "gtinsFound",
        label: "GTINs found",
        hint: "Barcode numbers found on those products. The same number twice on one product counts once.",
      },
      {
        key: "inserted",
        label: "Barcodes added",
        hint: "Barcodes newly linked to a shade. A dry run counts what Apply would do.",
      },
      {
        key: "alreadyLinked",
        label: "Already linked",
        hint: "Barcode numbers the right shade already had, so nothing changed.",
      },
      {
        key: "shadesGainingBarcode",
        label: "Shades gaining one",
        hint: "Shades that had no barcode before and get their first one.",
      },
    ],
    lists: [
      {
        key: "conflicts",
        label: "Conflicts (GTIN on another shade, or retired)",
        format: (c) => `${c.gtin}: product ${c.externalProductId} → shade ${c.shadeId}, ${c.retired ? "retired by an admin" : `kept on shade ${c.existingShadeId}`}`,
      },
      {
        key: "ambiguousProducts",
        label: "Ambiguous products (several shades)",
        format: (p) => `product ${p.externalProductId} → shades ${Array.isArray(p.shadeIds) ? p.shadeIds.join(", ") : ""}`,
      },
      {
        key: "invalidCheckDigit",
        label: "Wrong check digit (kept)",
        format: (b) => `${b.gtin}: product ${b.externalProductId} → shade ${b.shadeId}`,
      },
    ],
    applyConfirm: "Write catalog barcode rows? Each GTIN goes to the first shade that claims it.",
  },
  {
    id: "gallery-dedupe",
    title: "Gallery duplicates",
    summary: "Takes repeated pictures off a shade's gallery. The image files stay.",
    description:
      "Unlinks gallery images that duplicate another image of the same shade (perceptual match). Product images, labeled images and other sources are never touched; image rows and blobs are kept. Also stores missing image fingerprints, even in a dry run, unless switched off.",
    command: "npm run dedupe:gallery-images --workspace=swatchwatch-functions -- --write",
    path: "images-admin/gallery-dedupe",
    cursorKey: "afterShadeId",
    nextKey: "nextAfterShadeId",
    dryRun: true,
    defaultLimit: 25,
    maxLimit: 100,
    options: [{ key: "storeFingerprints", label: "Store image fingerprints", defaultValue: true }],
    metrics: [
      {
        key: "scannedShades",
        label: "Shades read",
        hint: "Shades with at least one gallery image.",
      },
      {
        key: "shadesWithDuplicates",
        label: "With duplicates",
        hint: "Shades where two or more images look the same.",
      },
      {
        key: "duplicateGroups",
        label: "Duplicate groups",
        hint: "Sets of images of one shade that look the same. One shade can have several.",
      },
      {
        key: "swatchesRemoved",
        label: "Swatches unlinked",
        hint: "Duplicate gallery images taken off their shade. The image files stay. A dry run counts what Apply would do.",
      },
      {
        key: "duplicatesKept",
        label: "Duplicates kept",
        hint: "Duplicates left in place because they are product images, labeled images or otherwise protected.",
      },
      {
        key: "imagesFingerprinted",
        label: "Images fingerprinted",
        hint: "Images opened to compute the fingerprint used to compare them. Those with a stored fingerprint are not opened again.",
      },
      {
        key: "fingerprintsStored",
        label: "Fingerprints stored",
        hint: "Image records that got their fingerprint saved for next time. This happens in a dry run too, unless switched off.",
      },
      {
        key: "unreadableImages",
        label: "Unreadable images",
        hint: "Images that could not be opened. They are never matched or removed.",
      },
    ],
    lists: [
      {
        key: "groups",
        label: "Duplicate groups",
        format: (g) => {
          const removed = Array.isArray(g.removeImageIds) ? g.removeImageIds.join(", ") : "";
          return `shade ${g.shadeId}: keep image ${g.keepImageId}, unlink ${removed}`;
        },
      },
      { key: "failures", label: "Failures", format: (f) => `image ${f.imageId}: ${f.error}` },
    ],
    applyConfirm: "Unlink the duplicate gallery images? Image rows and blobs are kept.",
  },
  {
    id: "hex-remeasure",
    title: "Colors the photo did not confirm",
    summary: "Measures a polish's color again from its shop photo, where the AI's color was a guess. No AI cost.",
    description:
      "Looks at color polishes whose AI color matched nothing in the photo, and at those stored as grey. On any photo, a measured color close to the stored one replaces it. On a plain product photo it also takes the bottle's own color when none is close; hands and busy photos otherwise keep the color they have. Store colors, hand-picked colors and thermals whose two colors were checked are not touched. Keep the downloaded report of an Apply: it is the only list of the old colors.",
    command: "npm run backfill:hex-remeasure --workspace=swatchwatch-functions -- --write",
    path: "polishes-admin/hex-remeasure",
    cursorKey: "afterShadeId",
    nextKey: "nextAfterShadeId",
    dryRun: true,
    defaultLimit: 100,
    maxLimit: 300,
    metrics: [
      { key: "scanned", label: "Shades read", hint: "Color polishes with an AI color and a shop photo." },
      { key: "measured", label: "Photos measured", hint: "Photos opened: the AI's color was not confirmed, or it is grey." },
      { key: "updated", label: "Colors changed", hint: "Polishes that get a color measured in their photo. In a dry run: what Apply would change." },
      { key: "unchanged", label: "Unchanged", hint: "Photo measured, and the stored color stays." },
      { key: "unreadableImages", label: "Unreadable images", hint: "Photos that could not be opened. Their colors stay." },
    ],
    lists: [
      { key: "changes", label: "Changes", format: (c) => `${c.brand} "${c.name}" ${c.shadeId}: ${c.from} → ${c.to} (${c.rule})` },
      { key: "failures", label: "Failures", format: (f) => `shade ${f.shadeId}: ${f.error}` },
    ],
    uncappedLists: ["changes", "failures"],
    applyConfirm: "Write the measured colors? Download the report afterwards: it holds the old ones.",
  },
  {
    id: "hex-reread",
    title: "Read unconfirmed colors again with AI",
    summary: "Asks today's AI model for a polish's color again, where an older model's color was a guess. Costs money: one AI call per polish.",
    description:
      "Sends the shop photo of each color polish whose stored color an earlier AI model guessed to the model in use now, and stores its answer. A dry run only counts the polishes and is free. Polishes this model already read are skipped, so a stopped run can go on without paying twice. Store colors, hand-picked colors, thermals whose two colors were checked and finishes are not touched. Where five or more polishes share one stand-in picture, the color taken from it is removed instead, without an AI call. Keep the downloaded report of an Apply: it is the only list of the old colors.",
    command: "npm run backfill:hex-reread --workspace=swatchwatch-functions -- --write",
    path: "polishes-admin/hex-reread",
    cursorKey: "afterShadeId",
    nextKey: "nextAfterShadeId",
    dryRun: true,
    defaultLimit: 40,
    maxLimit: 100,
    options: [{ key: "includeConfirmed", label: "Also colors a photo confirmed", defaultValue: false }],
    metrics: [
      { key: "scanned", label: "Polishes to read", hint: "Color polishes an earlier AI model read. Apply makes one AI call for each." },
      { key: "read", label: "Colors read", hint: "Photos the AI gave a color for. Always 0 in a dry run.", applyOnly: true },
      { key: "updated", label: "Colors changed", hint: "Polishes that got another color. Always 0 in a dry run.", applyOnly: true },
      { key: "cleared", label: "Colors removed", hint: "Polishes that share one stand-in picture, so its color says nothing about them. In a dry run: what Apply would remove." },
      { key: "unchanged", label: "Unchanged", hint: "The AI gave the same color, or somebody changed it meanwhile. Always 0 in a dry run.", applyOnly: true },
    ],
    lists: [
      { key: "changes", label: "Changes", format: (c) => `${c.brand} "${c.name}" ${c.shadeId}: ${c.from} → ${c.to ?? "no color"}` },
      { key: "failures", label: "Failures", format: (f) => `shade ${f.shadeId}: ${f.error}` },
    ],
    uncappedLists: ["changes", "failures"],
    applyConfirm: "Read these colors again with the AI? Each polish is one paid AI call. Download the report afterwards: it holds the old colors.",
  },
  {
    id: "source-images-remove",
    title: "Remove a source's images",
    summary: "Deletes every catalog picture of one store, for when it asks us to stop using them.",
    description:
      "Removes one data source's catalog images when the store asks us to stop using its pictures: unlinks their swatches, deletes the image rows, blobs and thumbnails. Enter exactly one source name, and disable the source first. Images with a hex label or color features are kept, and a blob another image row shares stays. A batch ends early (about 45 s) and the run carries on from where it stopped.",
    command: "npm run remove:source-images --workspace=swatchwatch-functions -- --source <name> --write",
    path: "images-admin/source-images/remove",
    cursorKey: "afterImageId",
    nextKey: "nextAfterImageId",
    dryRun: true,
    defaultLimit: 100,
    maxLimit: 500,
    sources: true,
    sourcesHint: "Exactly one disabled data source name",
    sourcesPick: "one",
    metrics: [
      {
        key: "scanned",
        label: "Images read",
        hint: "Images of this source the job has gone through.",
      },
      {
        key: "swatchesUnlinked",
        label: "Swatches unlinked",
        hint: "Links between a shade and one of these images that are removed. A dry run counts what Apply would do.",
      },
      {
        key: "imagesDeleted",
        label: "Image rows deleted",
        hint: "Image records deleted from the database. Images with a hex label or color features are kept and listed below. A dry run counts what Apply would do.",
      },
      {
        key: "blobsDeleted",
        label: "Blobs deleted",
        hint: "Image files deleted from storage, thumbnails not counted. A file that another record still uses stays. A dry run counts what Apply would do.",
      },
    ],
    lists: [
      { key: "kept", label: "Kept", format: (k) => `image ${k.imageId}: ${k.reason}` },
      { key: "failures", label: "Failures", format: (f) => `image ${f.imageId}: ${f.error}` },
    ],
    // A blob failure names an orphaned blob whose row is already gone: the report is the only record.
    uncappedLists: ["failures"],
    applyConfirm:
      "Delete this source's catalog images, rows and blobs? This cannot be undone. The source must be disabled first; labeled images are kept.",
    destructive: true,
  },
  {
    id: "product-text",
    title: "Product text",
    summary: "Works out again the product text that finish detection reads. Users never see it.",
    description:
      "Recomputes the stored product description and descriptors from each connector product's raw data (#352). Not shown to users; it feeds finish detection.",
    command: "npm run backfill:product-text --workspace=swatchwatch-functions -- --write",
    path: "products-admin/text/backfill",
    cursorKey: "afterExternalProductId",
    nextKey: "nextAfterExternalProductId",
    dryRun: true,
    defaultLimit: 500,
    maxLimit: 1000,
    sources: true,
    metrics: [
      {
        key: "scanned",
        label: "Products read",
        hint: "Stored store products read.",
      },
      {
        key: "changed",
        label: "Changed",
        hint: "Products whose description or descriptors come out different from what is stored.",
      },
      {
        key: "written",
        label: "Written",
        hint: "Changed products that were saved. Always 0 in a dry run.",
        applyOnly: true,
      },
    ],
    maps: [{ key: "bySource", label: "Changed by source" }],
    applyConfirm: "Rewrite the stored product text?",
  },
  {
    id: "finish-fill",
    title: "Empty shade finishes",
    summary: "Fills in finishes on shades that have none. Shades with finishes are never changed.",
    description:
      "Fills finishes for shades that have none, from their most recently seen connector product, with ingestion's rules (tags, then descriptors, then description). Shades that already have finishes are never changed. Run Product text first.",
    command: "npm run backfill:product-text --workspace=swatchwatch-functions -- --write --fill-finishes",
    path: "shades-admin/finishes/backfill",
    cursorKey: "afterShadeId",
    nextKey: "nextAfterShadeId",
    dryRun: true,
    defaultLimit: 500,
    maxLimit: 1000,
    sources: true,
    metrics: [
      {
        key: "scanned",
        label: "Empty shades read",
        hint: "Shades with no finish that have a store product to read one from. Shades whose finishes an admin set are left out.",
      },
      {
        key: "fillable",
        label: "Fillable",
        hint: "Shades whose store product names a finish we recognize.",
      },
      {
        key: "filled",
        label: "Filled",
        hint: "Shades that got their finishes saved. Always 0 in a dry run.",
        applyOnly: true,
      },
    ],
    maps: [
      { key: "fillableBySource", label: "Fillable from" },
      { key: "coverage", label: "Catalog before this run" },
    ],
    applyConfirm: "Fill finishes on shades that have none?",
  },
  {
    id: "product-price",
    title: "Product prices",
    summary: "Works out again the prices and currencies shown next to buy links.",
    description:
      "Recomputes the brand list price and currency (shown next to buy links) from each connector product's raw data. Shopify currencies come from the source settings, earlier ingests, or the shop's /meta.json.",
    command: "npm run backfill:product-price --workspace=swatchwatch-functions -- --write",
    path: "products-admin/price/backfill",
    cursorKey: "afterExternalProductId",
    nextKey: "nextAfterExternalProductId",
    dryRun: true,
    defaultLimit: 500,
    maxLimit: 1000,
    sources: true,
    options: [{ key: "fetchCurrency", label: "Ask shops for their currency", defaultValue: true }],
    metrics: [
      {
        key: "scanned",
        label: "Products read",
        hint: "Stored store products read.",
      },
      {
        key: "changed",
        label: "Changed",
        hint: "Products whose price or currency comes out different from what is stored.",
      },
      {
        key: "written",
        label: "Written",
        hint: "Changed products that were saved. Always 0 in a dry run.",
        applyOnly: true,
      },
      {
        key: "pricedWithCurrency",
        label: "Priced with currency",
        hint: "Products that end up with both a price and a currency. Only these prices are shown to users.",
      },
      {
        key: "pricedWithoutCurrency",
        label: "Priced, no currency",
        hint: "Products that end up with a price but no known currency. These prices are not shown.",
      },
    ],
    maps: [
      { key: "bySource", label: "Changed by source" },
      {
        key: "currencies",
        label: "Store currencies",
        format: (value) => {
          const entry = (value ?? {}) as { currency?: string | null; origin?: string };
          return `${entry.currency ?? "unknown"} (${entry.origin ?? "?"})`;
        },
      },
    ],
    applyConfirm: "Rewrite the stored product prices?",
  },
  {
    id: "private-matches",
    title: "Private polishes the catalog has now",
    summary: "Merges polishes people added themselves into the catalog's polish of the same brand and name. A merge cannot be undone, so read the dry run first.",
    description:
      "Merges a polish a user added themselves into the catalog's, once exactly one catalog shade has the same brand and name (#536). The user's row, manis, listings and learned barcodes move; the catalog shade itself does not change. Left alone and listed: several shades of that name, vendor codes, finishes, collections or colors that contradict each other, a user with a nail photo on both, and a user who said \"No thanks\" to the catalog's polish. Rejected submissions are not read. A merge cannot be undone, so read the dry run first; it shows both colors of every pair.",
    command: "npm run backfill:private-matches --workspace=swatchwatch-functions -- --write",
    path: "shades-admin/private-matches/backfill",
    cursorKey: "afterShadeId",
    nextKey: "nextAfterShadeId",
    dryRun: true,
    defaultLimit: 50,
    maxLimit: 200,
    metrics: [
      {
        key: "scanned",
        label: "With a match",
        hint: "Private polishes waiting for review whose brand and name are in the catalog now.",
      },
      {
        key: "merged",
        label: "Merged",
        hint: "Of those, polishes merged into the catalog's. A dry run counts what Apply would do.",
      },
      {
        key: "inventoryRowsMoved",
        label: "Rows moved",
        hint: "Entries in users' collections and wishlists that are on the catalog's polish now.",
      },
      {
        key: "inventoryRowsCombined",
        label: "Rows combined",
        hint: "Entries joined with the one the user already had for the catalog's polish. Bottles are added only when both entries have the same status.",
      },
    ],
    lists: [
      {
        key: "merges",
        label: "Merges",
        format: (m) => `${m.shadeId} ${m.brand} "${m.name}" → ${m.targetShadeId} ${m.targetBrand} "${m.targetName}" ${pairColors(m)}`,
      },
      {
        key: "skipped",
        label: "Left alone",
        format: (k) =>
          `${k.shadeId} ${k.brand} "${k.name}" (${Array.isArray(k.reasons) ? k.reasons.join(", ") : ""}): ${Array.isArray(k.candidateShadeIds) ? k.candidateShadeIds.join(", ") : ""} ${pairColors(k)}`,
      },
    ],
    // Every pair with its colors is in the downloaded report, to read before an Apply.
    uncappedLists: ["merges", "skipped"],
    applyConfirm:
      "Merge these private polishes into the catalog's? Users' rows move to the catalog shade. This cannot be undone; each merge is recorded in the admin audit log.",
    destructive: true,
  },
  {
    id: "imported-wishlist",
    title: "Imported wishlist rows",
    summary: "Deletes wishlist rows that old ingestion jobs added to an admin's account and nobody touched.",
    description:
      "Removes the wishlist rows ingestion used to add for the admin who ran each job. Only rows still exactly as ingestion wrote them (\"Imported from …\" note, quantity 0, no rating, price, wear, photo or mani) go; anything a user touched stays. Run the product category backfill afterwards so accessories nobody holds are excluded.",
    command: "npm run backfill:imported-wishlist --workspace=swatchwatch-functions -- --write",
    path: "inventory-admin/imported-wishlist/backfill",
    cursorKey: "afterInventoryItemId",
    nextKey: "nextAfterInventoryItemId",
    dryRun: true,
    defaultLimit: 500,
    maxLimit: 2000,
    metrics: [
      {
        key: "scanned",
        label: "Rows matching",
        hint: "Wishlist entries still exactly as ingestion added them, so they can go.",
      },
      {
        key: "removed",
        label: "Rows removed",
        hint: "Wishlist entries deleted. Always 0 in a dry run.",
        applyOnly: true,
      },
    ],
    maps: [
      { key: "bySource", label: "By source" },
      { key: "byUser", label: "By user id" },
    ],
    applyConfirm: "Delete the untouched imported wishlist rows? This cannot be undone.",
    destructive: true,
  },
  {
    id: "capture-sessions",
    title: "Open Rapid Add sessions",
    summary: "Closes Rapid Add scans left open for more than a day. No collection changes.",
    description:
      "Records how old Rapid Add scans ended. A session with no activity for 24 hours and no outcome is closed: matched ones as added or wishlisted (dismissed when the row is destash or archived now), the rest as abandoned. The hourly timer applies the same rule, so this only brings it forward. Inventory is never changed.",
    command: "npm run backfill:capture-sessions --workspace=swatchwatch-functions -- --write",
    path: "capture-admin/sessions/backfill",
    cursorKey: "afterCaptureSessionId",
    nextKey: "nextAfterCaptureSessionId",
    dryRun: true,
    defaultLimit: 500,
    maxLimit: 2000,
    metrics: [
      {
        key: "scanned",
        label: "Stale sessions",
        hint: "Rapid Add scans with no activity for 24 hours and no recorded outcome.",
      },
      {
        key: "closed",
        label: "Closed",
        hint: "Scans that got their outcome recorded. Always 0 in a dry run.",
        applyOnly: true,
      },
    ],
    maps: [
      { key: "byOutcome", label: "By outcome" },
      { key: "byStatus", label: "By stored status" },
    ],
    applyConfirm: "Close the capture sessions left open for more than a day?",
  },
  {
    id: "stranded-jobs",
    title: "Stranded ingestion jobs",
    summary: "Restarts, or marks failed, ingestion jobs that have been stuck for hours.",
    description:
      "Recovers ingestion jobs left running with nothing to finish them, which keeps their source from ever refreshing again. A running job with no progress for 6 hours (INGESTION_STRANDED_AFTER_MINUTES) is handed to the AI batch poller when batches are pending, queued again from its checkpoint (at most 3 times), or marked failed. The dry run lists each job, its age and what would happen. The hourly timer applies the same rule when it is switched on.",
    command: "npm run backfill:stranded-jobs --workspace=swatchwatch-functions -- --write",
    path: "ingestion-admin/stranded-jobs/backfill",
    cursorKey: "afterJobId",
    nextKey: "nextAfterJobId",
    dryRun: true,
    defaultLimit: 50,
    maxLimit: 200,
    metrics: [
      {
        key: "scanned",
        label: "Older running jobs",
        hint: "Jobs marked running that started longer ago than the limit. Those still making progress are listed under Left alone.",
      },
      {
        key: "handedToPoller",
        label: "Handed to the poller",
        hint: "Jobs passed to the poller that collects finished AI batches, because theirs are still pending. Always 0 in a dry run.",
        applyOnly: true,
      },
      {
        key: "requeued",
        label: "Queued again",
        hint: "Jobs put back in the queue to carry on from their last checkpoint. Always 0 in a dry run.",
        applyOnly: true,
      },
      {
        key: "failed",
        label: "Marked failed",
        hint: "Jobs marked failed because they cannot be recovered. That lets their source run again. Always 0 in a dry run.",
        applyOnly: true,
      },
      {
        key: "movedOn",
        label: "Moved on meanwhile",
        hint: "Jobs that made progress or ended between the check and the change, so nothing was done to them. Always 0 in a dry run.",
        applyOnly: true,
      },
    ],
    maps: [{ key: "byAction", label: "Planned action" }],
    lists: [
      {
        key: "jobs",
        label: "Stranded jobs",
        format: (j) => `job ${j.jobId} ${j.source}: ${j.action}, no progress for ${j.minutesSinceProgress} min (${j.reason})`,
      },
      { key: "leftAlone", label: "Left alone", format: (j) => `job ${j.jobId} ${j.source}: ${j.reason}` },
      { key: "errors", label: "Errors", format: (e) => `job ${e.jobId}: ${e.error}` },
    ],
    applyConfirm: "Recover the stranded ingestion jobs? They are handed to the batch poller, queued again or marked failed.",
  },
  {
    id: "batch-files",
    title: "Old Azure batch files",
    summary: "Deletes the upload files old AI color batches left on the Azure OpenAI account.",
    description:
      "Azure keeps at most 500 files without an expiry and refuses new batches after that, so detection falls back to the dearer direct calls. New uploads expire after 14 days; this removes the ones from before. Only this app's own hex-detection files with no expiry that are at least 3 days old are deleted, never one a running job of this site still waits for. The colors themselves are in the database. The cursor is a creation time in Unix seconds.",
    command: "npm run cleanup:batch-files --workspace=swatchwatch-functions -- --write",
    path: "ingestion-admin/batch-files/cleanup",
    cursorKey: "afterCreatedAt",
    nextKey: "nextAfterCreatedAt",
    dryRun: true,
    defaultLimit: 50,
    maxLimit: 80,
    metrics: [
      { key: "scanned", label: "Files read", hint: "Batch upload files found on the Azure OpenAI account." },
      {
        key: "deleted",
        label: "Files deleted",
        hint: "Old upload files removed from Azure. In a dry run: what Apply would delete.",
      },
      {
        key: "keptRecent",
        label: "Too recent (kept)",
        hint: "Files less than 3 days old, which a batch may still be reading.",
      },
      { key: "keptInUse", label: "In use (kept)", hint: "Files of batches a running ingestion job still waits for." },
      {
        key: "keptExpiring",
        label: "Expire by themselves (kept)",
        hint: "Files uploaded with an expiry. Azure deletes them on its own.",
      },
      {
        key: "keptNotOurs",
        label: "Not from this app (kept)",
        hint: "Files whose name is not the one this app gives its color batches.",
      },
      {
        key: "failed",
        label: "Failed",
        hint: "Files Azure would not delete. They are listed below; run the job again for them. Always 0 in a dry run.",
        applyOnly: true,
      },
    ],
    maps: [{ key: "byAge", label: "Age of the files deleted" }],
    lists: [
      { key: "files", label: "Files", format: (f) => `${f.filename}: ${f.ageDays} days old` },
      { key: "failures", label: "Failures", format: (f) => `${f.id}: ${f.error}` },
    ],
    uncappedLists: ["files", "failures"],
    applyConfirm: "Delete the old batch files from the Azure OpenAI account? They cannot be brought back.",
    destructive: true,
  },
  {
    id: "makeupapi-dedupe",
    title: "MakeupAPI duplicates",
    summary: "Merges MakeupAPI copies into the brand's own shades, then deletes the leftovers nothing uses.",
    description:
      "Merges MakeupAPI shades into the brand's own shade when the names match without MakeupAPI's \"(40052)\" codes, folds MakeupAPI's copies of one color into one shade, then deletes the MakeupAPI-only shades nothing uses. Inventory, mani log and wear history move to the surviving shade, which keeps every vendor listing; its name, finishes and hexes never change. Held, labeled or admin-edited shades are kept.",
    command: "npm run dedupe:makeupapi-shades --workspace=swatchwatch-functions -- --write",
    path: "shades-admin/makeupapi-dedupe/backfill",
    cursorKey: "afterBrandId",
    nextKey: "nextAfterBrandId",
    dryRun: true,
    defaultLimit: 10,
    maxLimit: 100,
    metrics: [
      {
        key: "scannedBrands",
        label: "Brands read",
        hint: "Brands with at least one shade that has a MakeupAPI listing.",
      },
      {
        key: "makeupApiShades",
        label: "MakeupAPI-only shades",
        hint: "Shades in those brands that exist only because of MakeupAPI.",
      },
      {
        key: "merged",
        label: "Merged",
        hint: "MakeupAPI shades merged into another shade of the brand. A dry run counts what Apply would do.",
      },
      {
        key: "mergedIntoStoreShades",
        label: "Into store shades",
        hint: "The part of Merged that goes into the brand's own shade. The rest folds MakeupAPI's copies of one color together.",
      },
      {
        key: "inventoryRowsMoved",
        label: "Inventory rows moved",
        hint: "Entries in users' collections and wishlists moved to the shade that stays, or joined with the entry the user already had for it.",
      },
      {
        key: "deleted",
        label: "Deleted",
        hint: "Shades deleted because nothing uses them, including copies merged in this run. A dry run counts what Apply would do.",
      },
    ],
    lists: [
      {
        key: "merges",
        label: "Merges",
        format: (m) => `${m.brand} "${m.sourceName}" ${m.sourceShadeId} → ${m.targetShadeId} "${m.targetName}" (${m.reason})`,
      },
      {
        key: "skippedGroups",
        label: "Skipped groups",
        format: (g) => `${g.brand} "${g.key}" (${g.reason}): ${Array.isArray(g.shadeIds) ? g.shadeIds.join(", ") : ""}`,
      },
      {
        key: "keptShades",
        label: "Kept (in use)",
        format: (k) => `${k.shadeId} ${k.brand} "${k.name}": ${Array.isArray(k.reasons) ? k.reasons.join(", ") : ""}`,
      },
      { key: "deletedShades", label: "Deleted shades", format: (d) => `${d.shadeId} ${d.brand} "${d.name}"` },
    ],
    applyConfirm:
      "Merge the duplicate MakeupAPI shades and permanently delete the unused MakeupAPI-only shades? This cannot be undone. Each change is recorded in the admin audit log.",
    destructive: true,
  },
  {
    id: "collection-names",
    title: "Retailer shades named after a collection",
    summary: "Splits shades named after a collection into the polishes they really are.",
    description:
      "Splits retailer shades that carry a collection's name (\"OPIcons Spring 2026\") into the polishes their listing titles name (\"Big Apple Energy\", \"Queens Rule\"). Each polish gets its own shade with its listings, codes and barcodes, and two codes or product lines of one name are two polishes; the old shade is hidden from the catalog, never deleted. New shades have no picture, color or finish until the store's next refresh and \"Empty shade finishes\". A shade is listed and left alone when anyone holds or used it, a user added or an admin approved or edited it, a brand store lists it, one of its titles names no other polish, or a listing without a code fits several of them. This job never merges: a new shade that shares its name with another shade of the brand is listed, and \"Same-name duplicate shades\" merges those, so run it afterwards.",
    command: "npm run backfill:collection-names --workspace=swatchwatch-functions -- --write",
    path: "shades-admin/collection-names/backfill",
    cursorKey: "afterShadeId",
    nextKey: "nextAfterShadeId",
    dryRun: true,
    defaultLimit: 50,
    maxLimit: 200,
    metrics: [
      {
        key: "scanned",
        label: "Collection-named shades",
        hint: "Shades whose name is only the collection at the end of a listing title.",
      },
      {
        key: "split",
        label: "Split",
        hint: "Of those, shades replaced by the polishes they held, then hidden from the catalog. A dry run counts what Apply would do.",
      },
      {
        key: "shadesCreated",
        label: "Shades created",
        hint: "New shades, one for each polish named in the titles. A dry run counts what Apply would do.",
      },
      {
        key: "listingsMoved",
        label: "Listings moved",
        hint: "Store product listings (buy links, prices, catalog data) moved from the old shade to the new ones.",
      },
      {
        key: "barcodesMoved",
        label: "Barcodes moved",
        hint: "Barcodes that came from those listings, so scanning a bottle finds the right polish.",
      },
    ],
    uncappedLists: ["splits", "skipped"],
    lists: [
      {
        key: "splits",
        label: "Splits",
        format: (s) =>
          `${s.shadeId} ${s.brand} "${s.name}" → ${(Array.isArray(s.shades) ? s.shades : [])
            .map((shade: { name: string; vendorCodes?: string[]; sameNameShadeIds?: number[] }) =>
              [
                `"${shade.name}"`,
                ...(shade.vendorCodes ?? []),
                ...(shade.sameNameShadeIds?.length ? [`(same name as ${shade.sameNameShadeIds.join(", ")})`] : []),
              ].join(" ")
            )
            .join(", ")}`,
      },
      {
        key: "skipped",
        label: "Skipped",
        format: (s) => `${s.shadeId} ${s.brand} "${s.name}" (${Array.isArray(s.reasons) ? s.reasons.join(", ") : ""})`,
      },
    ],
    applyConfirm:
      "Split the collection-named shades? Each polish gets its own shade and the old one is hidden. Each split is recorded in the admin audit log.",
  },
  {
    id: "retailer-code-names",
    title: "Retailer shades named after a code",
    summary: "Renames shades stored under a code (“#Zp1300”) to their real name (“Merritt”).",
    description:
      "Renames retailer shades stored under a vendor code (\"#Zp1300\") to the shade name their listing title parses to now (\"Merritt\"). The old code stays as an alias; finishes, hexes, listings and inventory are untouched. Shades a user created, an admin approved or a brand store lists are skipped, and so is a shade whose titles do not agree on one name, whose title gives only a product line, collection or size (\"Nail Lacquer\", \"Fall 2024\"), or whose new name another code-named shade of the brand would take too (two codes are two polishes). This job never merges: a renamed shade that now shares its name with another shade of the brand is listed, and \"Same-name duplicate shades\" merges those, so run it afterwards.",
    command: "npm run backfill:retailer-code-names --workspace=swatchwatch-functions -- --write",
    path: "shades-admin/retailer-code-names/backfill",
    cursorKey: "afterShadeId",
    nextKey: "nextAfterShadeId",
    dryRun: true,
    defaultLimit: 200,
    maxLimit: 1000,
    metrics: [
      {
        key: "scanned",
        label: "Code-named shades",
        hint: "Shades whose stored name looks like a vendor code, such as #Zp1300.",
      },
      {
        key: "renamed",
        label: "Renamed",
        hint: "Shades given the real name from their listing title. A dry run counts what Apply would do.",
      },
      {
        key: "renamedWithSameNameShade",
        label: "Now share a name",
        hint: "The part of Renamed that now has the same name as another shade of the brand. Same-name duplicate shades looks at those next.",
      },
    ],
    uncappedLists: ["renames", "skipped"],
    lists: [
      {
        key: "renames",
        label: "Renames",
        format: (r) =>
          `${r.shadeId} ${r.brand} "${r.fromName}" → "${r.toName}" (code ${r.vendorCode ?? "none"}, ${r.holders} holders${
            Array.isArray(r.sameNameShadeIds) && r.sameNameShadeIds.length > 0 ? `, same name as ${r.sameNameShadeIds.join(", ")}` : ""
          })`,
      },
      {
        key: "skipped",
        label: "Skipped",
        format: (k) => `${k.shadeId} ${k.brand} "${k.name}" (${k.reason})${Array.isArray(k.titles) && k.titles.length > 0 ? `: ${k.titles.join(" | ")}` : ""}`,
      },
    ],
    applyConfirm: "Rename the code-named retailer shades? Each rename is recorded in the admin audit log.",
  },
  {
    id: "name-duplicates",
    title: "Same-name duplicate shades",
    summary: "Merges shades of one brand that have the same name. A wrong merge tells someone they own a polish they do not, so read the dry run first.",
    description:
      "Merges a brand's active shades that share one name key (case, spacing, punctuation, apostrophes, accents and & / and ignored): retailer copies into the brand-store shade, or into one copy when the brand store has none. An older shade marked as the brand store's but without a listing from it counts as a copy, and so does a mini the store sells beside the regular bottle (Orly 11 mL), whose own color and category are not compared. Inventory, mani log, wear history, listings, barcodes, catalog images and eval samples move to the surviving shade, whose name and product picture never change. Its finishes and color stay too, unless it has none: then it takes the copy's (no finishes when the copies disagree). Nothing is deleted: the copy is retired and points at the survivor. One name key is not enough: a copy stays and is listed when its name breaks into other words (\"Day Dream\" beside \"Daydream\"), its detected color is far from the survivor's, its listings are of another product line, its vendor code (unless it is a SKU of the brand store's own listing) or category differs, one user has a nail photo on both shades, or a user created, an admin approved or edited it; a name the brand store itself lists twice is skipped. To merge copies kept apart only for their color, compare their pictures and enter the pairs below: the run then touches nothing else, and every other check still holds. Read the dry run before applying: each merge shows both shades' hex, finishes, holders and product lines and what to look at, because a wrong merge tells a user they own a polish they do not.",
    command: "npm run dedupe:name-duplicates --workspace=swatchwatch-functions -- --write",
    path: "shades-admin/name-duplicates/backfill",
    cursorKey: "afterBrandId",
    nextKey: "nextAfterBrandId",
    dryRun: true,
    pairs: true,
    defaultLimit: 10,
    maxLimit: 100,
    metrics: [
      {
        key: "scannedBrands",
        label: "Brands with duplicates",
        hint: "Brands with at least two active shades of the same name (ignoring case, spacing, punctuation and accents). Brands without duplicates are not counted.",
      },
      {
        key: "duplicateGroups",
        label: "Duplicate groups",
        hint: "Sets of two or more shades of one brand with the same name. The lists below show which are merged, kept apart or skipped.",
      },
      {
        key: "merged",
        label: "Merged",
        hint: "Duplicate shades retired into the shade that stays. A dry run counts what Apply would merge.",
      },
      {
        key: "mergedIntoBrandStoreShades",
        label: "Into brand-store shades",
        hint: "The part of Merged that goes into the brand store's own shade. The rest goes into one of the copies, because the brand store has none.",
      },
      {
        key: "inventoryRowsMoved",
        label: "Inventory rows moved",
        hint: "Entries in users' collections and wishlists switched from the retired shade to the one that stays, for users who did not have that one yet.",
      },
      {
        key: "inventoryRowsCombined",
        label: "Inventory rows combined",
        hint: "Entries joined into one because the user had both shades. Each is one entry fewer in that user's collection or wishlist.",
      },
      {
        key: "mergeChainsRepointed",
        label: "Earlier merges re-pointed",
        hint: "Shades merged into a duplicate in the past that now point at the shade that stays, so old links still lead to the right polish.",
      },
      {
        key: "listingsMoved",
        label: "Listings moved",
        hint: "Store product listings (buy links, prices, catalog data) moved to the shade that stays. A listing it already had is not counted.",
      },
      {
        key: "evalSamplesMoved",
        label: "Eval samples moved",
        hint: "Bottle photos and color labels used to test and tune recognition, moved to the shade that stays.",
      },
    ],
    uncappedLists: ["merges", "keptShades", "unmatchedPairs", "skippedGroups"],
    lists: [
      {
        key: "merges",
        label: "Merges",
        format: (m) => {
          const facts = (value: unknown) => {
            const side = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
            const list = (items: unknown) => (Array.isArray(items) && items.length > 0 ? items.join("/") : "none");
            return `hex ${side.detectedHex ?? "none"}, finishes ${list(side.finishes)}, ${side.holders ?? 0} holders (${side.owners ?? 0} own), lines ${list(side.productLines)}`;
          };
          const copiedColor = m.copiedColor as { hex?: string; from?: string } | null | undefined;
          const review = Array.isArray(m.review) && m.review.length > 0 ? m.review.join(", ") : "nothing flagged";
          return `${m.brand} "${m.sourceName}" ${m.sourceShadeId} → ${m.targetShadeId} "${m.targetName}" (${m.reason}) · copy: ${facts(m.source)} · survivor: ${facts(m.target)} · hex distance ${m.hexDistance ?? "not compared"}${
            Array.isArray(m.copiedFinishes) ? ` · survivor takes finish ${m.copiedFinishes.join("/")}` : ""
          }${copiedColor?.hex ? ` · survivor takes color ${copiedColor.hex} (${copiedColor.from})` : ""} · look at: ${review}`;
        },
      },
      {
        key: "keptShades",
        label: "Kept apart",
        format: (k) => `${k.shadeId} ${k.brand} "${k.name}" beside ${k.targetShadeId} (${k.reason})`,
      },
      {
        key: "unmatchedPairs",
        label: "Approved pairs not found",
        format: (p) => `${Array.isArray(p.shadeIds) ? p.shadeIds.join("-") : ""}: not a duplicate and the shade that stays`,
      },
      {
        key: "skippedGroups",
        label: "Skipped groups",
        format: (g) => `${g.brand} "${g.key}" (${g.reason}): ${Array.isArray(g.shadeIds) ? g.shadeIds.join(", ") : ""}`,
      },
    ],
    applyConfirm:
      "Merge the same-name duplicate shades? Users' inventory moves to the surviving shade. This cannot be undone. Each merge is recorded in the admin audit log.",
    destructive: true,
  },
  {
    id: "split-brands",
    title: "Brands under two spellings",
    summary: "Merges polishes left under an old spelling of a brand (CG) into the same polish under the brand itself (China Glaze).",
    description:
      "Which spelling belongs to which brand comes from the vendor aliases of the brand stores' own data sources. A shade merges only into the one active shade of the same name under the brand; its listings, barcodes, pictures and everything in people's collections move with it, and its name becomes an alias. The shade under the brand always survives. Shades with no twin or several, a clearly different color, category, product line or code, two shades that brand stores both list, and shades a user created or an admin edited stay and are listed. Run it last: import the brand's store first (an import corrects every shade it still lists), then same-name duplicate shades. For two brands that are not one, where a shop filed a polish under the wrong one (Beyond Polish calls LOUD Limited polishes Loud Lacquer), compare the pictures and enter the pairs below: the run then touches nothing else, the shade a brand store lists stays, and only the color check is skipped.",
    command: "npm run dedupe:split-brands --workspace=swatchwatch-functions -- --write",
    pairs: true,
    path: "shades-admin/split-brands/backfill",
    cursorKey: "afterBrandId",
    nextKey: "nextAfterBrandId",
    dryRun: true,
    defaultLimit: 10,
    maxLimit: 50,
    metrics: [
      { key: "scannedBrands", label: "Old spellings", hint: "Brands that are another spelling of a brand and still have active shades." },
      { key: "shadesScanned", label: "Shades under them", hint: "Active shades found under the old spellings before the run." },
      { key: "merged", label: "Merged", hint: "Shades merged into the same polish under the brand. In a dry run: what Apply would merge." },
      { key: "unpaired", label: "No single twin (kept)", hint: "Shades the brand has no shade of the same name for, or several. They are listed below." },
      { key: "inventoryRowsMoved", label: "Inventory rows moved", hint: "Collection entries moved to the surviving shade, for users who did not have that one yet." },
      { key: "inventoryRowsCombined", label: "Inventory rows combined", hint: "Collection entries folded into one because the user had both shades." },
      { key: "listingsMoved", label: "Listings moved", hint: "Store product listings that now belong to the surviving shade." },
    ],
    lists: [
      {
        key: "merges",
        label: "Merges",
        format: (m) =>
          `${m.fromBrand} "${m.sourceName}" ${m.sourceShadeId} → ${m.targetShadeId} ${m.brand} "${m.targetName}"${Array.isArray(m.review) && m.review.length > 0 ? ` [${m.review.join(", ")}]` : ""}`,
      },
      { key: "keptShades", label: "Kept apart", format: (s) => `${s.fromBrand} "${s.name}" ${s.shadeId} beside ${s.targetShadeId}: ${s.reason}` },
      {
        key: "unpairedShades",
        label: "No single twin",
        format: (s) =>
          `${s.fromBrand} "${s.name}" ${s.shadeId}: ${Array.isArray(s.twinShadeIds) && s.twinShadeIds.length > 0 ? `several under ${s.brand} (${s.twinShadeIds.join(", ")})` : `no active shade of that name under ${s.brand}`}`,
      },
      {
        key: "skippedBrands",
        label: "Skipped spellings",
        format: (b) =>
          Array.isArray(b.targets) && b.targets.length > 0
            ? `${b.brand}: stores give it to ${b.targets.join(" and ")}`
            : `${b.brand}: the brand its alias names does not exist`,
      },
      {
        key: "unmatchedPairs",
        label: "Approved pairs left alone",
        format: (p) => `${Array.isArray(p.shadeIds) ? p.shadeIds.join("-") : ""}: ${p.reason}`,
      },
    ],
    uncappedLists: ["merges", "keptShades", "unpairedShades", "unmatchedPairs"],
    applyConfirm:
      "Merge the shades left under old brand spellings? Users' inventory moves to the surviving shade and each merge is recorded in the admin audit log.",
    destructive: true,
  },
  {
    id: "brand-store-rejected",
    title: "Products a brand store no longer accepts",
    summary: "Hides shades whose store listings are not nail polish (gel, stickers, merch). No admin screen brings one back, so read the dry run first.",
    description:
      "Re-runs each brand store's current product filter on the stored product of every listing and excludes the shades whose every listing it now rejects (gel and LED lines while includeGel is off, another vendor's items on the store, mystery bags, stickers and merch). Shopify and Big Cartel stores only. A retailer listing or one product still accepted keeps the shade. Held, user, approved and admin-edited shades are kept and listed. Each exclusion is logged in the category change log, from which it can be undone by hand; listings stay, so turning a filter back on finds the same shade. Brands left without an active shade are listed, never deleted.",
    command: "npm run backfill:brand-store-rejected --workspace=swatchwatch-functions -- --write",
    path: "shades-admin/brand-store-rejected/backfill",
    cursorKey: "afterShadeId",
    nextKey: "nextAfterShadeId",
    dryRun: true,
    defaultLimit: 200,
    maxLimit: 1000,
    sources: true,
    sourcesHint: "Brand store data sources, comma-separated (e.g. LeMiniMacaronShopify); empty = every brand store",
    sourcesPick: "brand",
    metrics: [
      {
        key: "scannedShades",
        label: "Shades read",
        hint: "Active shades with at least one brand-store listing.",
      },
      {
        key: "retired",
        label: "Excluded",
        hint: "Shades taken out of the catalog because the store filter rejects every listing they have. A dry run counts what Apply would do.",
      },
    ],
    lists: [
      {
        key: "retire",
        label: "Excluded shades",
        format: (s) => `${s.shadeId} ${s.brand} "${s.name}"`,
      },
      {
        key: "held",
        label: "Held (kept)",
        format: (s) => `${s.shadeId} ${s.brand} "${s.name}": ${s.holders} holder(s)`,
      },
      {
        key: "protectedShades",
        label: "Protected (kept)",
        format: (s) => `${s.shadeId} ${s.brand} "${s.name}": ${Array.isArray(s.reasons) ? s.reasons.join(", ") : ""}`,
      },
      {
        key: "partial",
        label: "Partly rejected (kept)",
        format: (s) => `${s.shadeId} ${s.brand} "${s.name}": kept by ${Array.isArray(s.keptBy) ? s.keptBy.join(", ") : ""}`,
      },
      {
        key: "unsupported",
        label: "Cannot be re-checked",
        format: (s) => `${s.shadeId} ${s.brand} "${s.name}": ${Array.isArray(s.sources) ? s.sources.join(", ") : ""}`,
      },
      {
        key: "brandsWithoutActiveShades",
        label: "Brands without an active shade",
        format: (b) => `${b.brandId} ${b.brand} (${b.shades} shade rows)`,
      },
    ],
    applyConfirm:
      "Exclude the shades whose every brand-store listing the store's filter now rejects? Each exclusion is logged, but no admin screen brings a shade back.",
  },
];

function parseNonNegativeInt(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : null;
}

/** A counter; its whole tile (the `relative` parent) shows the hint on hover, focus or tap. */
function MetricValue({ label, hint, value }: { label: string; hint: string; value: string }) {
  const [open, setOpen] = useState(false);
  return (
    <TooltipProvider>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger
          type="button"
          aria-label={`${label}: ${value}`}
          className="cursor-help rounded-sm underline decoration-dotted underline-offset-4 outline-none after:absolute after:inset-0 focus-visible:ring-2 focus-visible:ring-ring"
          onClick={(event) => {
            // Radix closes a tooltip on click and never opens one on touch: a tap must show it.
            event.preventDefault();
            setOpen(true);
          }}
        >
          {value}
        </TooltipTrigger>
        <TooltipContent side="bottom" align="start">{hint}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

function downloadJson(name: string, data: unknown) {
  const blob = new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/** What the last dry run found, for the Apply question: its counts, then the planned actions by name. */
function dryRunLine(definition: BackfillDefinition, totals: Record<string, unknown>): string {
  const counts = definition.metrics
    .filter((metric) => !metric.applyOnly)
    .map((metric) => `${metric.label}: ${Number(totals[metric.key] ?? 0).toLocaleString()}`);
  const planned = Object.entries((totals.byAction ?? {}) as Record<string, unknown>).map(
    ([action, count]) => `${action === "none" ? "left alone" : `would ${action.replace(/_/g, " ")}`}: ${String(count)}`
  );
  return [...counts, ...planned].join(" · ");
}

function BackfillCard({ definition, sources }: { definition: BackfillDefinition; sources: SourceOption[] | null }) {
  const { status, stopping, dryRun, totals, batches, startedAfter, cursor, error, settings } = useBackfillRun(definition.id);
  // A run outlives this page: coming back shows the options it was started with, so Resume matches.
  const [startAfterText, setStartAfterText] = useState(settings?.startAfterText ?? "0");
  const [limitText, setLimitText] = useState(settings?.limitText ?? String(definition.defaultLimit));
  const [sourcesText, setSourcesText] = useState(settings?.sourcesText ?? "");
  const [pairsText, setPairsText] = useState(settings?.pairsText ?? "");
  const [options, setOptions] = useState<Record<string, boolean>>(
    () =>
      settings?.options ??
      Object.fromEntries((definition.options ?? []).map((option) => [option.key, option.defaultValue]))
  );

  const { confirm, dialog: confirmDialog } = useConfirm();

  const running = status === "running";

  const limit = parseNonNegativeInt(limitText);
  const limitValid = limit !== null && limit >= 1 && limit <= definition.maxLimit;
  const startAfter = parseNonNegativeInt(startAfterText);
  const pairs = definition.pairs ? parseShadePairs(pairsText) : null;
  const formValid = limitValid && startAfter !== null && pairs !== "invalid";
  const canResume = (status === "stopped" || status === "failed") && cursor !== null;

  // Whether the dry run on screen was made with the options now in the form.
  const dryRunMatches =
    definition.dryRun &&
    dryRun &&
    status === "done" &&
    settings !== null &&
    settings.startAfterText === startAfterText &&
    settings.sourcesText === sourcesText &&
    (settings.pairsText ?? "") === pairsText &&
    Object.entries(options).every(([key, value]) => settings.options[key] === value);

  const run = async (runDryRun: boolean, resume: boolean) => {
    if (!limitValid || limit === null) return;
    const from = resume ? cursor : startAfter;
    if (from === null) return;
    if (resume && settings) {
      // The run carries on with the options it was started with; show them again.
      setSourcesText(settings.sourcesText);
      setPairsText(settings.pairsText ?? "");
      setOptions(settings.options);
    } else if (pairs === "invalid") return;
    const applying = !definition.dryRun || !runDryRun;
    const mode = !definition.dryRun ? "Run" : runDryRun ? "Dry run" : "Apply";
    const confirmText = Array.isArray(pairs)
      ? `Merge only these approved pairs, whatever their detected colors: ${pairs.map((pair) => pair.join("-")).join(", ")}? Each merge is recorded in the admin audit log.`
      : definition.applyConfirm;
    if (
      applying &&
      !resume &&
      !(await confirm({
        title: `${mode}: ${definition.title}`,
        description: confirmText,
        details: (
          <dl className="space-y-2 rounded-md bg-muted/40 p-3 text-sm">
            {definition.sources && (
              <div>
                <dt className="font-medium">Data sources</dt>
                <dd className="break-words text-muted-foreground">{parseSourceNames(sourcesText)?.join(", ") ??
                    (definition.sourcesPick === "one" ? "None entered. This job needs exactly one." : definition.sourcesPick === "brand" ? "Every brand store" : "All of them")}</dd>
              </div>
            )}
            {definition.dryRun && (
              <div>
                <dt className="font-medium">Last dry run with these options</dt>
                <dd className="text-muted-foreground">
                  {dryRunMatches
                    ? dryRunLine(definition, totals)
                    : "None. Cancel and do a dry run first to see what would change."}
                </dd>
              </div>
            )}
          </dl>
        ),
        confirmLabel: definition.dryRun ? "Apply changes" : "Run",
        destructive: definition.destructive,
      }))
    )
      return;

    void backfillRuns.start(definition, {
      mode,
      dryRun: runDryRun,
      from,
      limit,
      sources: definition.sources ? parseSourceNames(sourcesText) : null,
      pairs: pairs === "invalid" ? null : pairs,
      settings: { startAfterText, limitText, sourcesText, pairsText, options },
      resume,
    });
  };

  const modeLabel = !definition.dryRun ? "Run" : dryRun ? "Dry run" : "Apply";
  const statusLine =
    status === "idle"
      ? null
      : `${modeLabel} from ${startedAfter} · ${batches} ${batches === 1 ? "batch" : "batches"}` +
        (status === "running"
          ? stopping
            ? " · stopping after this batch…"
            : cursor !== null
              ? ` · next after ${cursor}`
              : ""
          : status === "done"
            ? " · finished"
            : cursor !== null
              ? ` · resume after ${cursor}`
              : "");

  return (
    <section className="space-y-4 rounded-lg border p-4" aria-labelledby={`backfill-${definition.id}`}>
      {confirmDialog}
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id={`backfill-${definition.id}`} className="text-base font-semibold">
            {definition.title}
          </h3>
          {status === "running" && <Badge variant="secondary">Running</Badge>}
          {status === "done" && <Badge variant="outline">{dryRun && definition.dryRun ? "Dry run done" : "Done"}</Badge>}
          {status === "stopped" && <Badge variant="outline">Stopped</Badge>}
          {status === "failed" && <Badge variant="destructive">Failed</Badge>}
        </div>
        <p className="text-sm">{definition.summary}</p>
        <details className="text-sm text-muted-foreground">
          <summary className="w-fit cursor-pointer rounded-sm py-1 text-xs underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Rules and shell command
          </summary>
          <p>{definition.description}</p>
          <p className="mt-1 break-all font-mono text-xs">{definition.command}</p>
        </details>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs">
          <span className="text-muted-foreground">Start after id (0 = all)</span>
          <Input
            className="h-8 w-28"
            inputMode="numeric"
            value={startAfterText}
            onChange={(event) => setStartAfterText(event.target.value)}
            disabled={running}
            aria-invalid={startAfter === null}
          />
        </label>
        <label className="grid gap-1 text-xs">
          <span className="text-muted-foreground">Batch size (1–{definition.maxLimit})</span>
          <Input
            className="h-8 w-24"
            inputMode="numeric"
            value={limitText}
            onChange={(event) => setLimitText(event.target.value)}
            disabled={running}
            aria-invalid={!limitValid}
          />
        </label>
        {definition.sources && (
          <SourceNamesInput
            label={definition.sourcesHint ?? "Data sources (comma-separated, empty = all)"}
            value={sourcesText}
            onChange={setSourcesText}
            sources={definition.sourcesPick === "brand" ? (sources?.filter((s) => s.group === "brand") ?? null) : sources}
            single={definition.sourcesPick === "one"}
            disabled={running}
          />
        )}
        {definition.pairs && (
          <label className="min-w-[12rem] flex-1 space-y-1 text-xs">
            <span className="text-muted-foreground">
              Only these approved pairs, without the color check (shade ids, empty = whole catalog)
            </span>
            <Input
              className="h-8"
              placeholder="5-8378, 3-14489"
              value={pairsText}
              onChange={(event) => setPairsText(event.target.value)}
              disabled={running}
              aria-invalid={pairs === "invalid"}
            />
          </label>
        )}
        {(definition.options ?? []).map((option) => (
          <label key={option.key} className="flex h-8 items-center gap-2 text-sm">
            <Switch
              checked={options[option.key]}
              onCheckedChange={(checked) => setOptions((current) => ({ ...current, [option.key]: checked }))}
              disabled={running}
            />
            {option.label}
          </label>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {definition.dryRun ? (
          <>
            <Button size="sm" onClick={() => void run(true, false)} disabled={running || !formValid}>
              Dry run
            </Button>
            <Button size="sm" variant="outline" onClick={() => void run(false, false)} disabled={running || !formValid}>
              Apply changes
            </Button>
          </>
        ) : (
          <Button size="sm" onClick={() => void run(false, false)} disabled={running || !formValid}>
            Run
          </Button>
        )}
        {running && (
          <Button
            size="sm"
            variant="ghost"
            disabled={stopping}
            onClick={() => backfillRuns.requestStop(definition.id)}
          >
            Stop
          </Button>
        )}
        {canResume && !running && (
          <Button size="sm" variant="outline" onClick={() => void run(dryRun, true)} disabled={!limitValid}>
            Resume after {cursor}
          </Button>
        )}
        {batches > 0 && !running && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              downloadJson(`${definition.id}-${modeLabel.toLowerCase().replace(/\s+/g, "-")}-${new Date().toISOString().slice(0, 10)}.json`, {
                backfill: definition.id,
                mode: modeLabel,
                startedAfter,
                batches,
                finished: status === "done",
                resumeAfter: status === "done" ? null : cursor,
                totals,
              })
            }
          >
            Download report
          </Button>
        )}
      </div>

      {statusLine && <p className="text-xs text-muted-foreground">{statusLine}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      {batches > 0 && (
        <div className="space-y-3 rounded-md bg-muted/40 p-3">
          {definition.dryRun && (
            <p className="text-sm font-medium">
              {dryRun ? "Dry run: these changes were not made." : "Applied: these changes were made."}
            </p>
          )}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
            {definition.metrics.map((metric) => (
              <div key={metric.key} className="relative">
                <dt className="text-xs text-muted-foreground">{metric.label}</dt>
                <dd className="text-sm font-medium tabular-nums">
                  <MetricValue label={metric.label} hint={metric.hint} value={Number(totals[metric.key] ?? 0).toLocaleString()} />
                </dd>
              </div>
            ))}
          </dl>
          {(definition.maps ?? []).map((map) => {
            const value = totals[map.key];
            if (!value || typeof value !== "object") return null;
            const entries = Object.entries(value as Record<string, unknown>);
            if (entries.length === 0) return null;
            return (
              <div key={map.key} className="space-y-1">
                <h4 className="text-xs font-medium">{map.label}</h4>
                <p className="text-xs text-muted-foreground">
                  {entries.map(([key, entry]) => `${key} ${map.format ? map.format(entry) : String(entry)}`).join(" · ")}
                </p>
              </div>
            );
          })}
          {(definition.lists ?? []).map((list) => {
            const items = Array.isArray(totals[list.key]) ? (totals[list.key] as Record<string, unknown>[]) : [];
            const count = Number(totals[`${list.key}Count`] ?? items.length);
            const shown = items.slice(0, MAX_BACKFILL_LIST_ITEMS);
            if (count === 0) return null;
            return (
              <div key={list.key} className="space-y-1">
                <h4 className="text-xs font-medium">
                  {list.label} <span className="text-muted-foreground">({count.toLocaleString()})</span>
                </h4>
                <ul className="max-h-40 space-y-0.5 overflow-y-auto break-all text-xs">
                  {shown.map((item, index) => (
                    <li key={index}>{list.format(item)}</li>
                  ))}
                </ul>
                {count > shown.length && (
                  <p className="text-xs text-muted-foreground">
                    First {shown.length} shown;{" "}
                    {items.length > shown.length ? "the full list is in the downloaded report." : "the rest were only counted."}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/**
 * Admin console Backfills tab: runs the catalog backfills that otherwise need a shell
 * (`npm run backfill:*`), one keyset batch per request, looping until the scan is finished.
 * Stop ends a run after the current batch; a stopped or failed run resumes from its cursor.
 * The loops live in `backfillRuns`, so they carry on when the admin console is left.
 */
export function BackfillsTab({ onOpenProductCategories }: { onOpenProductCategories?: () => void }) {
  useWatchBackfills();
  // Suggestions only: when the list cannot be loaded the fields still take typed names.
  const [sources, setSources] = useState<SourceOption[] | null>(null);
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (definition: BackfillDefinition) => {
    const text = `${definition.title} ${definition.summary} ${definition.description}`.toLowerCase();
    return words.every((word) => text.includes(word));
  };
  useEffect(() => {
    let cancelled = false;
    listAdminSources()
      .then((response) => {
        if (!cancelled) setSources(sourceOptions(response.sources));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Do a dry run first: it lists what would change without changing it.
        Apply changes always asks before it starts. You can use the rest of the app while a job runs, but
        closing or reloading this browser tab stops it.
        {onOpenProductCategories && (
          <>
            {" "}
            The product category backfill lives with the review tools in{" "}
            <button type="button" className="underline underline-offset-2" onClick={onOpenProductCategories}>
              Review Queue
            </button>
            .
          </>
        )}
      </p>
      <Input
        type="search"
        className="max-w-sm"
        aria-label="Find a backfill"
        placeholder="Find a backfill, e.g. barcodes"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {!BACKFILLS.some(matches) && <p className="text-sm text-muted-foreground">No backfill matches “{query.trim()}”.</p>}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-2">
        {BACKFILLS.map((definition) => (
          // Hidden rather than removed: a card keeps the options typed into it.
          <div key={definition.id} hidden={!matches(definition)}>
            <BackfillCard definition={definition} sources={sources} />
          </div>
        ))}
      </div>
    </div>
  );
}
