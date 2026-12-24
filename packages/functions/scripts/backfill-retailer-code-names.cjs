#!/usr/bin/env node
/**
 * Rename the retailer shades stored under a vendor code ("#Zp1300") to the shade name their
 * listing title parses to now ("Merritt", #552), by calling
 * POST /api/shades-admin/retailer-code-names/backfill in batches of code-named shades until the
 * scan is finished. Dry run unless --write is given. Rules: lib/retailer-code-names.ts.
 *
 *   API_BASE_URL=https://<function-app>.azurewebsites.net/api \
 *   ADMIN_BEARER_TOKEN=<admin access token, or dev:<adminUserId> with AUTH_DEV_BYPASS locally> \
 *   npm run backfill:retailer-code-names --workspace=swatchwatch-functions -- [--write] [--after <shadeId>] [--limit <1-1000>] [--out report.json]
 *
 * A dry run executes each batch's statements and rolls them back, so its report is exact. The job
 * never merges: a renamed shade that now shares its name with another shade of the brand is
 * marked "same name as", and `npm run dedupe:name-duplicates` merges those afterwards.
 * Idempotent: a re-run finds nothing new. On an error it prints the --after value to resume from.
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
  const limit = intOption("limit", 200);
  const totals = { scanned: 0, renamed: 0, renamedWithSameNameShade: 0 };
  const collected = { renames: [], skipped: [] };
  const report = openReport({ outPath, dryRun: !write, resuming: afterShadeId > 0, totals, collected });
  console.log(write ? "Renaming code-named retailer shades." : "Dry run (pass --write to apply).");

  for (;;) {
    const response = await fetch(`${apiBase}/shades-admin/retailer-code-names/backfill`, {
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

    for (const rename of batch.renames) {
      const same = rename.sameNameShadeIds.length > 0 ? `, same name as ${rename.sameNameShadeIds.join(", ")}` : "";
      console.log(
        `  rename ${rename.shadeId} ${rename.brand} "${rename.fromName}" → "${rename.toName}" (code ${rename.vendorCode ?? "none"}, ${rename.holders} holders${same})`
      );
    }
    for (const skip of batch.skipped) {
      console.warn(`  skipped ${skip.shadeId} ${skip.brand} "${skip.name}" (${skip.reason})${skip.titles.length ? `: ${skip.titles.join(" | ")}` : ""}`);
    }
    console.log(
      `after=${afterShadeId}: ${batch.scanned} code-named shades, ${batch.renamed} ${write ? "renamed" : "to rename"}, ${batch.skipped.length} skipped`
    );
    report.save(batch.nextAfterShadeId);
    if (batch.nextAfterShadeId === null) break;
    afterShadeId = batch.nextAfterShadeId;
  }

  // The job skips a name two code-named shades of a brand would share, so this list should be
  // empty; a name on it means two different codes were given one name: look before --write.
  const byName = new Map();
  for (const rename of collected.renames) {
    const key = `${rename.brand} "${rename.toName.toLowerCase()}"`;
    byName.set(key, [...(byName.get(key) ?? []), rename.shadeId]);
  }
  const repeated = [...byName.entries()].filter(([, shadeIds]) => shadeIds.length > 1);
  for (const [name, shadeIds] of repeated) console.warn(`  repeated new name ${name}: shades ${shadeIds.join(", ")}`);
  console.log(`Repeated new names: ${repeated.length}.`);
  if (outPath) console.log(`Report written to ${outPath}`);
  console.log(
    `Done${write ? "" : " (dry run)"}: ${totals.scanned} code-named shades, ${totals.renamed} ${write ? "renamed" : "to rename"} ` +
      `(${totals.renamedWithSameNameShade} now share a name with another shade: run dedupe:name-duplicates), ${collected.skipped.length} skipped.`
  );
}

main().catch((error) => {
  console.error(`Repair stopped: ${error.message}`);
  console.error(`Resume with --after ${afterShadeId}.`);
  process.exit(1);
});
