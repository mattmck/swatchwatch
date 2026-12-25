#!/usr/bin/env node
/**
 * Compare two `eval:bottle` reports bottle for bottle (#543).
 *   node scripts/bottle-replay-diff.cjs <before.json> <after.json>
 * Timings are ignored. Prints the outcome counts side by side and one line per bottle that
 * differs; exit 0 when every bottle is identical, 1 when any differs.
 */
const fs = require("node:fs");

const COMPARED = ["outcome", "status", "topEntityId", "candidateIds", "frames", "modelCalls", "createCard", "failureStage", "error"];

/** Pure: outcome counts and the bottles whose result differs. */
function diffResults(before, after) {
  const counts = {};
  const count = (results, side) => {
    for (const { outcome } of results) {
      counts[outcome] ??= { before: 0, after: 0 };
      counts[outcome][side] += 1;
    }
  };
  count(before, "before");
  count(after, "after");
  const previous = new Map(before.map((result) => [result.sampleId, result]));
  const ids = new Set(after.map((result) => result.sampleId));
  const differences = before
    .filter((result) => !ids.has(result.sampleId))
    .map((result) => ({ sampleId: result.sampleId, name: `${result.brand} — ${result.shadeName}`, changes: ["only in the first report"] }));
  for (const result of after) {
    const old = previous.get(result.sampleId);
    const changes = old
      ? COMPARED.filter((key) => JSON.stringify(old[key] ?? null) !== JSON.stringify(result[key] ?? null)).map(
          (key) => `${key} ${JSON.stringify(old[key] ?? null)} → ${JSON.stringify(result[key] ?? null)}`
        )
      : ["only in the second report"];
    if (changes.length > 0) differences.push({ sampleId: result.sampleId, name: `${result.brand} — ${result.shadeName}`, changes });
  }
  return { counts, differences };
}

module.exports = { diffResults };

if (require.main === module) {
  const files = process.argv.slice(2);
  if (files.length !== 2) {
    console.error("Usage: node scripts/bottle-replay-diff.cjs <before.json> <after.json>");
    process.exit(2);
  }
  const [before, after] = files.map((file) => JSON.parse(fs.readFileSync(file, "utf8")).results);
  const { counts, differences } = diffResults(before, after);
  for (const [outcome, n] of Object.entries(counts).sort()) {
    console.log(`${outcome.padEnd(18)} ${String(n.before).padStart(4)} ${String(n.after).padStart(4)}`);
  }
  for (const { sampleId, name, changes } of differences) console.log(`#${sampleId} ${name}: ${changes.join("; ")}`);
  console.log(differences.length === 0 ? `Identical: all ${after.length} bottles` : `${differences.length} bottle(s) differ`);
  process.exit(differences.length === 0 ? 0 : 1);
}
