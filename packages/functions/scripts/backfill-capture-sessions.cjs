#!/usr/bin/env node
/**
 * Record an outcome on Rapid Add capture sessions left open for more than a day by calling
 * POST /api/capture-admin/sessions/backfill in batches until the scan is finished. Dry run unless
 * --write is given. The rule lives in src/lib/capture-session-close.ts; the hourly
 * capture-frame-sweep timer applies the same one.
 *
 *   API_BASE_URL=https://<function-app>.azurewebsites.net/api \
 *   ADMIN_BEARER_TOKEN=<admin access token, or dev:<adminUserId> with AUTH_DEV_BYPASS locally> \
 *   npm run backfill:capture-sessions --workspace=swatchwatch-functions -- [--write] [--after <captureSessionId>] [--limit <1-2000>]
 *
 * Idempotent. On an error it prints the --after value to resume from.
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

let afterCaptureSessionId = intOption("after", 0);

function addCounts(totals, counts) {
  for (const [key, count] of Object.entries(counts ?? {})) totals[key] = (totals[key] ?? 0) + count;
}
function formatCounts(totals) {
  return Object.entries(totals).map(([key, count]) => `${key} ${count}`).join(", ") || "none";
}

async function main() {
  const limit = intOption("limit", 500);
  let scanned = 0;
  let closed = 0;
  const byOutcome = {};
  const byStatus = {};
  console.log(write ? "Closing stale capture sessions." : "Dry run (pass --write to close them).");

  for (;;) {
    const response = await fetch(`${apiBase}/capture-admin/sessions/backfill`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ afterCaptureSessionId, limit, dryRun: !write }),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`HTTP ${response.status} ${text}`.trim());
    }
    const batch = await response.json();
    scanned += batch.scanned;
    closed += batch.closed;
    addCounts(byOutcome, batch.byOutcome);
    addCounts(byStatus, batch.byStatus);
    console.log(`after=${afterCaptureSessionId}: ${batch.scanned} stale, ${batch.closed} closed`);
    if (batch.nextAfterCaptureSessionId === null) break;
    afterCaptureSessionId = batch.nextAfterCaptureSessionId;
  }

  console.log(
    `Done${write ? "" : " (dry run)"}: ${scanned} stale sessions, ${closed} closed. ` +
      `By outcome: ${formatCounts(byOutcome)}. By status: ${formatCounts(byStatus)}.`
  );
}

main().catch((error) => {
  console.error(`Backfill stopped: ${error.message}`);
  console.error(`Resume with --after ${afterCaptureSessionId}.`);
  process.exit(1);
});
