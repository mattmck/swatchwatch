#!/usr/bin/env node
/**
 * Merge the duplicate shades a brand has under one name key (shade.name_key, #552): retailer
 * copies into the brand-store shade, or into one retailer copy when the brand store has none, by
 * calling POST /api/shades-admin/name-duplicates/backfill in batches of brands until the scan is
 * finished. Dry run unless --write is given. Nothing is deleted. Rules: lib/name-duplicates.ts.
 *
 *   API_BASE_URL=https://<function-app>.azurewebsites.net/api \
 *   ADMIN_BEARER_TOKEN=<admin access token, or dev:<adminUserId> with AUTH_DEV_BYPASS locally> \
 *   npm run dedupe:name-duplicates --workspace=swatchwatch-functions -- [--write] [--after <brandId>] [--limit <1-100>] [--out report.json]
 *
 * A dry run executes each batch's statements and rolls them back, so its report is exact.
 * Idempotent: a re-run finds nothing new. On an error it prints the --after value to resume from.
 */
const fs = require("node:fs");

const args = process.argv.slice(2);
function intOption(name, fallback) {
  const index = args.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const raw = String(args[index + 1] ?? "");
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(value)) {
    console.error(`--${name} needs a non-negative integer`);
    process.exit(2);
  }
  return value;
}
function stringOption(name) {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? null : args[index + 1] ?? null;
}

const write = args.includes("--write");
const outPath = stringOption("out");
const apiBase = (process.env.API_BASE_URL || "http://localhost:7071/api").replace(/\/+$/, "");
const token = process.env.ADMIN_BEARER_TOKEN;
if (!token) {
  console.error("Set ADMIN_BEARER_TOKEN to an admin bearer token (dev:<adminUserId> with AUTH_DEV_BYPASS locally).");
  process.exit(2);
}

let afterBrandId = intOption("after", 0);

async function main() {
  const limit = intOption("limit", 10);
  const totals = {
    scannedBrands: 0,
    duplicateGroups: 0,
    merged: 0,
    mergedIntoBrandStoreShades: 0,
    inventoryRowsMoved: 0,
    listingsMoved: 0,
    evalSamplesMoved: 0,
  };
  const collected = { merges: [], keptShades: [], skippedGroups: [] };
  console.log(write ? "Merging same-name duplicate shades." : "Dry run (pass --write to apply).");

  for (;;) {
    const response = await fetch(`${apiBase}/shades-admin/name-duplicates/backfill`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ afterBrandId, limit, dryRun: !write }),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`HTTP ${response.status} ${text}`.trim());
    }
    const batch = await response.json();
    for (const key of Object.keys(totals)) totals[key] += batch[key] ?? 0;
    for (const key of Object.keys(collected)) collected[key].push(...(batch[key] ?? []));

    for (const merge of batch.merges) {
      console.log(`  merge ${merge.brand} "${merge.sourceName}" ${merge.sourceShadeId} → ${merge.targetShadeId} "${merge.targetName}" (${merge.reason})`);
    }
    for (const kept of batch.keptShades) {
      console.log(`  kept ${kept.shadeId} ${kept.brand} "${kept.name}" beside ${kept.targetShadeId} (${kept.reason})`);
    }
    for (const group of batch.skippedGroups) {
      console.warn(`  skipped ${group.brand} "${group.key}" (${group.reason}): shades ${group.shadeIds.join(", ")}`);
    }
    console.log(
      `after=${afterBrandId}: ${batch.scannedBrands} brands, ${batch.duplicateGroups} duplicate groups, ${batch.merged} ${write ? "merged" : "to merge"}, ${batch.keptShades.length} kept, ${batch.skippedGroups.length} groups skipped`
    );
    if (batch.nextAfterBrandId === null) break;
    afterBrandId = batch.nextAfterBrandId;
  }

  if (outPath) {
    fs.writeFileSync(outPath, JSON.stringify({ dryRun: !write, ...totals, ...collected }, null, 2));
    console.log(`Report written to ${outPath}`);
  }
  console.log(
    `Done${write ? "" : " (dry run)"}: ${totals.scannedBrands} brands, ${totals.duplicateGroups} duplicate groups, ` +
      `${totals.merged} ${write ? "merged" : "to merge"} (${totals.mergedIntoBrandStoreShades} into brand-store shades), ` +
      `${totals.inventoryRowsMoved} inventory rows, ${totals.listingsMoved} listings and ${totals.evalSamplesMoved} eval samples moved, ` +
      `${collected.keptShades.length} shades kept apart, ${collected.skippedGroups.length} groups skipped.`
  );
}

main().catch((error) => {
  console.error(`Dedupe stopped: ${error.message}`);
  console.error(`Resume with --after ${afterBrandId}.`);
  process.exit(1);
});
