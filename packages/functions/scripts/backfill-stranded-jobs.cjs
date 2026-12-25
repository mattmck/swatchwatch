#!/usr/bin/env node
/**
 * Recover ingestion jobs left `running` with nothing to finish them (#630) by calling
 * POST /api/ingestion-admin/stranded-jobs/backfill in batches until the scan is finished. Dry run
 * unless --write is given: it lists each job, its age and what would happen to it. The rule lives
 * in src/lib/ingestion-stranded.ts; the ingestion-stranded-sweep timer applies the same one.
 *
 *   API_BASE_URL=https://<function-app>.azurewebsites.net/api \
 *   ADMIN_BEARER_TOKEN=<admin access token, or dev:<adminUserId> with AUTH_DEV_BYPASS locally> \
 *   npm run backfill:stranded-jobs --workspace=swatchwatch-functions -- [--write] [--after <jobId>] [--limit <1-200>]
 *
 * Safe to repeat: a recovered job has fresh progress. On an error it prints the --after value to
 * resume from.
 */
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

const write = args.includes("--write");
const apiBase = (process.env.API_BASE_URL || "http://localhost:7071/api").replace(/\/+$/, "");
const token = process.env.ADMIN_BEARER_TOKEN;
if (!token) {
  console.error("Set ADMIN_BEARER_TOKEN to an admin bearer token (dev:<adminUserId> with AUTH_DEV_BYPASS locally).");
  process.exit(2);
}

let afterJobId = intOption("after", 0);
const limit = intOption("limit", 50);
if (limit < 1 || limit > 200) {
  console.error("--limit must be between 1 and 200");
  process.exit(2);
}

function formatAge(minutes) {
  return minutes < 48 * 60 ? `${(minutes / 60).toFixed(1)} h` : `${Math.floor(minutes / 1440)} days`;
}

async function main() {
  const totals = { scanned: 0, stranded: 0, handedToPoller: 0, requeued: 0, failed: 0, movedOn: 0, errors: 0 };
  console.log(write ? "Recovering stranded ingestion jobs." : "Dry run (pass --write to recover them).");

  for (;;) {
    const response = await fetch(`${apiBase}/ingestion-admin/stranded-jobs/backfill`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ afterJobId, limit, dryRun: !write }),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`HTTP ${response.status} ${text}`.trim());
    }
    const batch = await response.json();
    for (const job of batch.jobs) {
      console.log(`  job ${job.jobId} ${job.source}: ${job.action}, no progress for ${formatAge(job.minutesSinceProgress)} (${job.reason})`);
    }
    for (const job of batch.leftAlone) console.log(`  job ${job.jobId} ${job.source}: left alone (${job.reason})`);
    for (const failure of batch.errors) console.error(`  job ${failure.jobId}: ERROR ${failure.error}`);
    for (const key of ["scanned", "handedToPoller", "requeued", "failed", "movedOn"]) totals[key] += batch[key];
    totals.stranded += batch.jobs.length;
    totals.errors += batch.errors.length;
    if (batch.nextAfterJobId === null) break;
    afterJobId = batch.nextAfterJobId;
  }

  console.log(
    `Done${write ? "" : " (dry run)"}: ${totals.scanned} older running jobs, ${totals.stranded} stranded; ` +
      `${totals.handedToPoller} handed to the poller, ${totals.requeued} queued again, ${totals.failed} failed, ` +
      `${totals.movedOn} moved on meanwhile, ${totals.errors} errors.`
  );
  if (totals.errors > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Backfill stopped: ${error.message}`);
  console.error(`Resume with --after ${afterJobId}.`);
  process.exit(1);
});
