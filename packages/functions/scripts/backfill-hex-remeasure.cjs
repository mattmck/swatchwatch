#!/usr/bin/env node
/**
 * Measure stored detected colors again from each shade's catalog photo (no AI call), by calling
 * POST /api/polishes-admin/hex-remeasure in batches until the scan is finished. Dry run unless
 * --write is given. Rules: src/lib/hex-remeasure.ts.
 *
 *   API_BASE_URL=https://<function-app>.azurewebsites.net/api \
 *   ADMIN_BEARER_TOKEN=<admin access token, or dev:<adminUserId> with AUTH_DEV_BYPASS locally> \
 *   npm run backfill:hex-remeasure --workspace=swatchwatch-functions -- [--write] [--after <shadeId>] [--limit <1-300>] [--out report.json]
 *
 * Keep the --out report of a --write run: it holds every old color, and a run from the start
 * refuses to replace it (use another --out file). Idempotent. On an error it prints the --after
 * value to resume from.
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

let afterShadeId = intOption("after", 0);

async function main() {
  const limit = intOption("limit", 100);
  const totals = { scanned: 0, measured: 0, updated: 0, unchanged: 0, unreadableImages: 0 };
  const collected = { changes: [], failures: [] };
  const report = openReport({ outPath, dryRun: !write, after: afterShadeId, totals, collected });
  console.log(write ? "Writing re-measured colors." : "Dry run (pass --write to apply).");

  for (;;) {
    const response = await fetch(`${apiBase}/polishes-admin/hex-remeasure`, {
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
    for (const change of batch.changes) {
      console.log(`  ${change.brand} "${change.name}" ${change.shadeId}: ${change.from} → ${change.to} (${change.rule})`);
    }
    for (const failure of batch.failures) console.warn(`  shade ${failure.shadeId}: ${failure.error}`);
    report.save(batch.nextAfterShadeId);
    if (batch.nextAfterShadeId === null) break;
    afterShadeId = batch.nextAfterShadeId;
  }

  console.log(
    `Done${write ? "" : " (dry run)"}: ${totals.scanned} shades, ${totals.measured} photos measured, ` +
      `${totals.updated} ${write ? "updated" : "to update"}, ${totals.unchanged} unchanged, ${totals.unreadableImages} unreadable.`
  );
}

main().catch((error) => {
  console.error(`Re-measure stopped: ${error.message}`);
  console.error(`Resume with --after ${afterShadeId}.`);
  process.exit(1);
});
