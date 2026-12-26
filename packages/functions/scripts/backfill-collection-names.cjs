#!/usr/bin/env node
/**
 * Split the retailer shades named after a collection ("OPIcons Spring 2026") into the polishes
 * their listing titles name (#552), by calling POST /api/shades-admin/collection-names/backfill
 * until the scan is finished. Dry run unless --write is given. Rules: lib/collection-names.ts.
 *
 *   API_BASE_URL=https://<function-app>.azurewebsites.net/api \
 *   ADMIN_BEARER_TOKEN=<admin access token, or dev:<adminUserId> with AUTH_DEV_BYPASS locally> \
 *   npm run backfill:collection-names --workspace=swatchwatch-functions -- [--write] [--after <shadeId>] [--limit <1-200>] [--out report.json]
 *
 * Shades in use or edited are listed and left alone. The job never merges: run
 * dedupe:name-duplicates afterwards. Idempotent; on an error it prints the --after value to resume from.
 */
const { openReport } = require("./backfill-report.cjs");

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

let afterShadeId = intOption("after", 0);

async function main() {
  const limit = intOption("limit", 50);
  const totals = { scanned: 0, split: 0, shadesCreated: 0, listingsMoved: 0, barcodesMoved: 0 };
  const collected = { splits: [], skipped: [] };
  const report = openReport({ outPath, dryRun: !write, after: afterShadeId, totals, collected });
  console.log(write ? "Splitting collection-named shades." : "Dry run (pass --write to apply).");

  for (;;) {
    const response = await fetch(`${apiBase}/shades-admin/collection-names/backfill`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ afterShadeId, limit, dryRun: !write }),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`HTTP ${response.status} ${text}`.trim());
    }
    const batch = await response.json();
    for (const key of Object.keys(totals)) totals[key] += batch[key] ?? 0;
    for (const key of Object.keys(collected)) collected[key].push(...(batch[key] ?? []));
    for (const split of batch.splits) {
      console.log(`  split ${split.shadeId} ${split.brand} "${split.name}"`);
      for (const shade of split.shades) {
        const same = shade.sameNameShadeIds.length > 0 ? `, same name as ${shade.sameNameShadeIds.join(", ")}` : "";
        console.log(`    "${shade.name}" ${shade.vendorCodes.join("/")} (${shade.externalProductIds.length} listings${same})`);
      }
    }
    for (const skip of batch.skipped) console.warn(`  skipped ${skip.shadeId} ${skip.brand} "${skip.name}" (${skip.reasons.join(", ")})`);
    report.save(batch.nextAfterShadeId);
    if (batch.nextAfterShadeId === null) break;
    afterShadeId = batch.nextAfterShadeId;
  }

  if (outPath) console.log(`Report written to ${outPath}`);
  console.log(
    `Done${write ? "" : " (dry run)"}: ${totals.scanned} collection-named shades, ${totals.split} ${write ? "split" : "to split"} into ` +
      `${totals.shadesCreated} shades, ${totals.listingsMoved} listings and ${totals.barcodesMoved} barcodes moved, ${collected.skipped.length} skipped.`
  );
}

main().catch((error) => {
  console.error(`Repair stopped: ${error.message}`);
  console.error(`Resume with --after ${afterShadeId}.`);
  process.exit(1);
});
