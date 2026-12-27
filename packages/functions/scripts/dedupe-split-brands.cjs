#!/usr/bin/env node
/**
 * Merge the shades left under another spelling of a brand ("CG", "ColorClub") into the same polish
 * under the brand itself, by calling POST /api/shades-admin/split-brands/backfill in batches of
 * spellings until the scan is finished. Dry run unless --write is given. Rules: lib/split-brands.ts.
 *
 *   API_BASE_URL=https://<function-app>.azurewebsites.net/api \
 *   ADMIN_BEARER_TOKEN=<admin access token, or dev:<adminUserId> with AUTH_DEV_BYPASS locally> \
 *   npm run dedupe:split-brands --workspace=swatchwatch-functions -- [--write] [--after <brandId>] [--limit <1-50>] [--out report.json]
 *
 * Import the brand's own store first (an import corrects every shade it still lists), then run
 * dedupe:name-duplicates, then this. A dry run
 * executes each batch's statements and rolls them back, so its report is exact; read it before
 * --write. Idempotent. On an error it prints the --after value to resume from.
 */
const { openReport } = require("./backfill-report.cjs");
const { requireKnownOptions } = require("./known-options.cjs");

const args = process.argv.slice(2);
requireKnownOptions(args, { values: ["after", "limit", "out"], flags: ["write"] });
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

const write = args.includes("--write");
const outIndex = args.indexOf("--out");
const outPath = outIndex === -1 ? null : args[outIndex + 1] ?? null;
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
    shadesScanned: 0,
    merged: 0,
    unpaired: 0,
    inventoryRowsMoved: 0,
    inventoryRowsCombined: 0,
    mergeChainsRepointed: 0,
    listingsMoved: 0,
    evalSamplesMoved: 0,
  };
  const collected = { merges: [], keptShades: [], unpairedShades: [], skippedBrands: [] };
  const report = openReport({ outPath, dryRun: !write, after: afterBrandId, totals, collected });
  console.log(write ? "Merging shades of split brands." : "Dry run (pass --write to apply).");

  for (;;) {
    const response = await fetch(`${apiBase}/shades-admin/split-brands/backfill`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ afterBrandId, limit, dryRun: !write }),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`HTTP ${response.status} ${text}`.trim());
    }
    const batch = await response.json();
    for (const key of Object.keys(totals)) totals[key] += batch[key];
    for (const key of Object.keys(collected)) collected[key].push(...batch[key]);
    for (const merge of batch.merges) {
      const flags = merge.review.length > 0 ? ` [${merge.review.join(", ")}]` : "";
      console.log(`  merge ${merge.fromBrand} "${merge.sourceName}" ${merge.sourceShadeId} → ${merge.targetShadeId} ${merge.brand} "${merge.targetName}"${flags}`);
    }
    for (const shade of batch.keptShades) {
      console.log(`  keep ${shade.fromBrand} "${shade.name}" ${shade.shadeId} beside ${shade.targetShadeId}: ${shade.reason}`);
    }
    for (const shade of batch.unpairedShades) {
      const why = shade.twinShadeIds.length === 0 ? `no active shade of that name under ${shade.brand}` : `several under ${shade.brand}: ${shade.twinShadeIds.join(", ")}`;
      console.log(`  leave ${shade.fromBrand} "${shade.name}" ${shade.shadeId}: ${why}`);
    }
    for (const brand of batch.skippedBrands) {
      console.warn(`  skip ${brand.brand}: ${brand.targets.length > 0 ? `stores give it to ${brand.targets.join(" and ")}` : "the brand its alias names does not exist"}`);
    }
    report.save(batch.nextAfterBrandId);
    if (batch.nextAfterBrandId === null) break;
    afterBrandId = batch.nextAfterBrandId;
  }

  console.log(
    `Done${write ? "" : " (dry run)"}: ${totals.scannedBrands} spellings, ${totals.shadesScanned} shades, ${totals.merged} ${write ? "merged" : "to merge"}, ` +
      `${collected.keptShades.length} kept, ${totals.unpaired} without one twin; ${totals.inventoryRowsMoved} inventory rows moved, ${totals.inventoryRowsCombined} combined.`
  );
}

main().catch((error) => {
  console.error(`Cleanup stopped: ${error.message}`);
  console.error(`Resume with --after ${afterBrandId}.`);
  process.exit(1);
});
