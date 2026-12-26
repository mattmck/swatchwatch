#!/usr/bin/env node
/**
 * Merge the duplicate shades a brand has under one name key (shade.name_key, #552): retailer
 * copies into the brand-store shade, or into one retailer copy when the brand store has none, by
 * calling POST /api/shades-admin/name-duplicates/backfill in batches of brands until the scan is
 * finished. Dry run unless --write is given. Nothing is deleted. Rules: lib/name-duplicates.ts.
 *
 *   API_BASE_URL=https://<function-app>.azurewebsites.net/api \
 *   ADMIN_BEARER_TOKEN=<admin access token, or dev:<adminUserId> with AUTH_DEV_BYPASS locally> \
 *   npm run dedupe:name-duplicates --workspace=swatchwatch-functions -- [--write] [--after <brandId>] [--limit <1-100>] [--pairs 5-8378,3-14489] [--out report.json]
 *
 * --pairs merges only those pairs of shade ids, without the color check, for copies an admin has
 * compared by picture (flag color_approved). Every other rule still holds.
 *
 * A dry run executes each batch's statements and rolls them back, so its report is exact. Every
 * planned merge is printed with both shades' detected hex, finishes, holders and listing product
 * lines, the distance between the hexes and the flags a person should look at (names_differ,
 * short_key, non_ascii_name, hex_distance, color_unchecked, product_line_unchecked, owned,
 * no_store_listing, finish_copied, finishes_disagree, color_copied, no_brand_store_shade). Read a dry run before --write: a wrong merge tells a user they own a
 * polish they do not.
 * Idempotent: a re-run finds nothing new. On an error it prints the --after value to resume from.
 */
const { openReport } = require("./backfill-report.cjs");

const { requireKnownOptions } = require("./known-options.cjs");

const args = process.argv.slice(2);
requireKnownOptions(args, { values: ["after", "limit", "pairs", "out"], flags: ["write"] });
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

const pairsText = args.includes("--pairs") ? String(stringOption("pairs") ?? "") : null;
const approvedPairs = pairsText === null ? undefined : pairsText.split(",").map((pair) => pair.trim().split("-").map(Number));
if (approvedPairs && !/^\s*\d+-\d+\s*(,\s*\d+-\d+\s*)*$/.test(pairsText)) {
  console.error('--pairs needs shade ids like "5-8378,3-14489"');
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
    inventoryRowsCombined: 0,
    mergeChainsRepointed: 0,
    listingsMoved: 0,
    evalSamplesMoved: 0,
  };
  const collected = { merges: [], keptShades: [], skippedGroups: [], unmatchedPairs: [] };
  const report = openReport({ outPath, dryRun: !write, after: afterBrandId, totals, collected });
  console.log(write ? "Merging same-name duplicate shades." : "Dry run (pass --write to apply).");

  for (;;) {
    const response = await fetch(`${apiBase}/shades-admin/name-duplicates/backfill`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ afterBrandId, limit, dryRun: !write, approvedPairs }),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`HTTP ${response.status} ${text}`.trim());
    }
    const batch = await response.json();
    for (const key of Object.keys(totals)) totals[key] += batch[key] ?? 0;
    for (const key of Object.keys(collected)) collected[key].push(...(batch[key] ?? []));

    for (const merge of batch.merges) {
      const facts = (side) =>
        `hex ${side.detectedHex ?? "none"}, finishes ${side.finishes.join("/") || "none"}, ` +
        `${side.holders} holders (${side.owners} own), lines ${side.productLines.join("/") || "none"}`;
      console.log(`  merge ${merge.brand} "${merge.sourceName}" ${merge.sourceShadeId} → ${merge.targetShadeId} "${merge.targetName}" (${merge.reason})`);
      console.log(`    copy:     ${facts(merge.source)}`);
      console.log(`    survivor: ${facts(merge.target)}`);
      if (merge.copiedFinishes) console.log(`    survivor has no finish, takes ${merge.copiedFinishes.join("/")}`);
      if (merge.copiedColor) console.log(`    survivor has no color, takes ${merge.copiedColor.hex} (${merge.copiedColor.from})`);
      console.log(
        `    hex distance ${merge.hexDistance ?? "not compared"}; look at: ${merge.review.length > 0 ? merge.review.join(", ") : "nothing flagged"}`
      );
    }
    for (const kept of batch.keptShades) {
      console.log(`  kept ${kept.shadeId} ${kept.brand} "${kept.name}" beside ${kept.targetShadeId} (${kept.reason})`);
    }
    for (const pair of batch.unmatchedPairs ?? []) {
      console.warn(`  not found ${pair.shadeIds.join("-")}: not a duplicate and the shade that stays`);
    }
    for (const group of batch.skippedGroups) {
      console.warn(`  skipped ${group.brand} "${group.key}" (${group.reason}): shades ${group.shadeIds.join(", ")}`);
    }
    console.log(
      `after=${afterBrandId}: ${batch.scannedBrands} brands, ${batch.duplicateGroups} duplicate groups, ${batch.merged} ${write ? "merged" : "to merge"}, ${batch.keptShades.length} kept, ${batch.skippedGroups.length} groups skipped`
    );
    report.save(batch.nextAfterBrandId);
    if (batch.nextAfterBrandId === null) break;
    afterBrandId = batch.nextAfterBrandId;
  }

  const flagged = {};
  for (const merge of collected.merges) for (const flag of merge.review) flagged[flag] = (flagged[flag] ?? 0) + 1;
  console.log(
    `Merges to look at: ${Object.entries(flagged).map(([flag, count]) => `${flag} ${count}`).join(", ") || "none flagged"} ` +
      `(${collected.merges.filter((merge) => merge.review.length === 0).length} of ${collected.merges.length} with no flag).`
  );
  if (outPath) console.log(`Report written to ${outPath}`);
  console.log(
    `Done${write ? "" : " (dry run)"}: ${totals.scannedBrands} brands, ${totals.duplicateGroups} duplicate groups, ` +
      `${totals.merged} ${write ? "merged" : "to merge"} (${totals.mergedIntoBrandStoreShades} into brand-store shades), ` +
      `${totals.inventoryRowsMoved} inventory rows moved and ${totals.inventoryRowsCombined} combined with the user's own row, ` +
      `${totals.listingsMoved} listings and ${totals.evalSamplesMoved} eval samples moved, ` +
      `${totals.mergeChainsRepointed} earlier merges re-pointed, ` +
      `${collected.keptShades.length} shades kept apart, ${collected.skippedGroups.length} groups skipped.`
  );
}

main().catch((error) => {
  console.error(`Dedupe stopped: ${error.message}`);
  console.error(`Resume with --after ${afterBrandId}.`);
  process.exit(1);
});
