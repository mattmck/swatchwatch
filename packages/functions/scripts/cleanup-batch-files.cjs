#!/usr/bin/env node
/**
 * Delete this app's old hex-detection batch input files from the Azure OpenAI account by calling
 * POST /api/ingestion-admin/batch-files/cleanup in batches until every file has been looked at. Dry
 * run unless --write is given: it lists each file and its age. Rules: src/lib/batch-file-cleanup.ts.
 *
 *   API_BASE_URL=https://<function-app>.azurewebsites.net/api \
 *   ADMIN_BEARER_TOKEN=<admin access token, or dev:<adminUserId> with AUTH_DEV_BYPASS locally> \
 *   npm run cleanup:batch-files --workspace=swatchwatch-functions -- [--write] [--after <unix seconds>] [--limit <1-100>]
 *
 * Safe to repeat. On an error it prints the --after value to resume from.
 */
const { requireKnownOptions } = require("./known-options.cjs");

const args = process.argv.slice(2);
requireKnownOptions(args, { values: ["after", "limit"], flags: ["write"] });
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
const apiBase = (process.env.API_BASE_URL || "http://localhost:7071/api").replace(/\/+$/, "");
const token = process.env.ADMIN_BEARER_TOKEN;
if (!token) {
  console.error("Set ADMIN_BEARER_TOKEN to an admin bearer token (dev:<adminUserId> with AUTH_DEV_BYPASS locally).");
  process.exit(2);
}

let afterCreatedAt = intOption("after", 0);
const limit = intOption("limit", 50);

async function main() {
  const totals = { scanned: 0, deleted: 0, keptRecent: 0, keptInUse: 0, keptExpiring: 0, keptNotOurs: 0, failed: 0 };
  console.log(write ? "Deleting old batch files." : "Dry run (pass --write to delete them).");

  for (;;) {
    const response = await fetch(`${apiBase}/ingestion-admin/batch-files/cleanup`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ afterCreatedAt, limit, dryRun: !write }),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`HTTP ${response.status} ${text}`.trim());
    }
    const batch = await response.json();
    for (const file of batch.files) console.log(`  ${file.id} ${file.filename}: ${file.ageDays} days old`);
    for (const failure of batch.failures) console.error(`  ${failure.id}: ERROR ${failure.error}`);
    for (const key of Object.keys(totals)) totals[key] += batch[key];
    if (batch.nextAfterCreatedAt === null) break;
    afterCreatedAt = batch.nextAfterCreatedAt;
  }

  console.log(
    `Done${write ? "" : " (dry run)"}: ${totals.scanned} batch files, ${totals.deleted} ${write ? "deleted" : "to delete"}; kept ` +
      `${totals.keptRecent} recent, ${totals.keptInUse} in use, ${totals.keptExpiring} that expire by themselves, ${totals.keptNotOurs} not from this app; ${totals.failed} failed.`
  );
  if (totals.failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Cleanup stopped: ${error.message}`);
  console.error(`Resume with --after ${afterCreatedAt}.`);
  process.exit(1);
});
