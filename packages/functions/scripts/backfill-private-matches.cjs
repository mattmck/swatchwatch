#!/usr/bin/env node
/**
 * Merge private shades (`user_submitted`, added by users) into the one catalog shade with their brand
 * and name (#536), by calling POST /api/shades-admin/private-matches/backfill in batches until the
 * scan is finished. Dry run unless --write is given. Rules: src/lib/private-matches.ts.
 *
 *   API_BASE_URL=https://<function-app>.azurewebsites.net/api \
 *   ADMIN_BEARER_TOKEN=<admin access token, or dev:<adminUserId> with AUTH_DEV_BYPASS locally> \
 *   npm run backfill:private-matches --workspace=swatchwatch-functions -- [--write] [--after <shadeId>] [--limit <1-200>] [--out report.json]
 *
 * A dry run executes each batch's statements and rolls them back, so its report is exact for that
 * batch. A later batch does not see what an earlier one would have changed (one user holding two
 * private copies of a polish), so a real run can differ there. Read it before --write: a merge cannot
 * be undone. Every pair is printed with both colors and the OKLAB distance between them. Idempotent. On an error it prints the --after value to
 * resume from.
 */
const { openReport } = require("./backfill-report.cjs");
const { requireKnownOptions } = require("./known-options.cjs");

const args = process.argv.slice(2);
requireKnownOptions(args, { values: ["after", "limit", "out"], flags: ["write"] });
function intOption(name, fallback) {
  const index = args.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = /^\d+$/.test(args[index + 1]) ? Number(args[index + 1]) : Number.NaN;
  if (!Number.isSafeInteger(value)) {
    console.error(`--${name} needs a non-negative integer`);
    process.exit(2);
  }
  return value;
}

const write = args.includes("--write");
const outPath = args.includes("--out") ? args[args.indexOf("--out") + 1] : null;
const apiBase = (process.env.API_BASE_URL || "http://localhost:7071/api").replace(/\/+$/, "");
const token = process.env.ADMIN_BEARER_TOKEN;
if (!token) {
  console.error("Set ADMIN_BEARER_TOKEN to an admin bearer token (dev:<adminUserId> with AUTH_DEV_BYPASS locally).");
  process.exit(2);
}

let afterShadeId = intOption("after", 0);

async function main() {
  const limit = intOption("limit", 50);
  const totals = { scanned: 0, merged: 0, inventoryRowsMoved: 0, inventoryRowsCombined: 0 };
  const collected = { merges: [], skipped: [] };
  const report = openReport({ outPath, dryRun: !write, after: afterShadeId, totals, collected });
  console.log(write ? "Merging private shades into the catalog." : "Dry run (pass --write to apply).");

  for (;;) {
    const response = await fetch(`${apiBase}/shades-admin/private-matches/backfill`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ afterShadeId, limit, dryRun: !write }),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`HTTP ${response.status} ${text}`.trim());
    }
    const batch = await response.json();
    for (const key of Object.keys(totals)) totals[key] += batch[key];
    for (const key of Object.keys(collected)) collected[key].push(...batch[key]);
    const colors = (pair) =>
      `(${pair.hex ?? "no color"} / ${pair.targetHex ?? "no color"}, distance ${pair.hexDistance ?? "not compared"})`;
    for (const merge of batch.merges) {
      console.log(`  merge ${merge.shadeId} ${merge.brand} "${merge.name}" → ${merge.targetShadeId} ${merge.targetBrand} "${merge.targetName}" ${colors(merge)}`);
    }
    for (const skip of batch.skipped) {
      console.log(`  skipped ${skip.shadeId} ${skip.brand} "${skip.name}" (${skip.reasons.join(", ")}): ${skip.candidateShadeIds.join(", ")} ${colors(skip)}`);
    }
    console.log(`after=${afterShadeId}: ${batch.scanned} private shades with a match, ${batch.merged} ${write ? "merged" : "to merge"}, ${batch.skipped.length} skipped`);
    report.save(batch.nextAfterShadeId);
    if (batch.nextAfterShadeId === null) break;
    afterShadeId = batch.nextAfterShadeId;
  }

  if (outPath) console.log(`Report written to ${outPath}`);
  console.log(
    `Done${write ? "" : " (dry run)"}: ${totals.scanned} private shades with a match, ${totals.merged} ${write ? "merged" : "to merge"}, ` +
      `${totals.inventoryRowsMoved} inventory rows moved and ${totals.inventoryRowsCombined} combined with the user's own row, ${collected.skipped.length} skipped.`
  );
}

main().catch((error) => {
  console.error(`Backfill stopped: ${error.message}`);
  console.error(`Resume with --after ${afterShadeId}.`);
  process.exit(1);
});
