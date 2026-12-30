#!/usr/bin/env node
/**
 * Read stored detected colors again with the current hex detection model (one paid AI call per
 * shade), by calling POST /api/polishes-admin/hex-reread in batches until the scan is finished.
 * A dry run (the default) only counts the shades; --write asks the model. --include-confirmed
 * also reads colors a photo confirmed. Rules: src/lib/hex-reread.ts.
 *
 *   API_BASE_URL=https://<function-app>.azurewebsites.net/api \
 *   ADMIN_BEARER_TOKEN=<admin access token, or dev:<adminUserId> with AUTH_DEV_BYPASS locally> \
 *   npm run backfill:hex-reread --workspace=swatchwatch-functions -- [--write] [--include-confirmed] [--after <shadeId>] [--limit <1-100>] [--out report.json]
 *
 * Keep the --out report of a --write run: it holds every old color, and a run from the start
 * refuses to replace it (use another --out file). Idempotent. On an error it prints the --after
 * value to resume from.
 */
const { openReport } = require("./backfill-report.cjs");
const { requireKnownOptions } = require("./known-options.cjs");

const args = process.argv.slice(2);
requireKnownOptions(args, { values: ["after", "limit", "out"], flags: ["write", "include-confirmed"] });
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
const includeConfirmed = args.includes("--include-confirmed");
const outIndex = args.indexOf("--out");
const outPath = outIndex === -1 ? null : args[outIndex + 1] ?? null;
const apiBase = (process.env.API_BASE_URL || "http://localhost:7071/api").replace(/\/+$/, "");
const token = process.env.ADMIN_BEARER_TOKEN;
if (!token) {
  console.error("Set ADMIN_BEARER_TOKEN to an admin bearer token (dev:<adminUserId> with AUTH_DEV_BYPASS locally).");
  process.exit(2);
}

let afterShadeId = intOption("after", 0);

async function main() {
  const limit = intOption("limit", 40);
  const totals = { scanned: 0, read: 0, updated: 0, cleared: 0, unchanged: 0 };
  const collected = { changes: [], failures: [] };
  const report = openReport({ outPath, dryRun: !write, after: afterShadeId, totals, collected });
  console.log(write ? "Reading colors again (paid AI calls)." : "Dry run (pass --write to apply).");

  for (;;) {
    const response = await fetch(`${apiBase}/polishes-admin/hex-reread`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ afterShadeId, limit, includeConfirmed, dryRun: !write }),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`HTTP ${response.status} ${text}`.trim());
    }
    const batch = await response.json();
    for (const key of Object.keys(totals)) totals[key] += batch[key];
    for (const key of Object.keys(collected)) collected[key].push(...batch[key]);
    for (const change of batch.changes) {
      console.log(`  ${change.brand} "${change.name}" ${change.shadeId}: ${change.from} → ${change.to ?? "no color"}`);
    }
    for (const failure of batch.failures) console.warn(`  shade ${failure.shadeId}: ${failure.error}`);
    report.save(batch.nextAfterShadeId);
    if (batch.nextAfterShadeId === null) break;
    afterShadeId = batch.nextAfterShadeId;
  }

  console.log(
    write
      ? `Done: ${totals.scanned} shades, ${totals.read} read, ${totals.updated} updated, ${totals.cleared} removed (stand-in picture), ${totals.unchanged} unchanged, ${collected.failures.length} failed.`
      : `Done (dry run): ${totals.scanned} shades to read, one AI call each; ${totals.cleared} colors from a stand-in picture to remove.`
  );
}

main().catch((error) => {
  console.error(`Re-read stopped: ${error.message}`);
  console.error(`Resume with --after ${afterShadeId}.`);
  process.exit(1);
});
