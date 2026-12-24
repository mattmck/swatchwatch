/** The `--out` report of the #552 job scripts (scripts/backfill-report.cjs). */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { openReport } = require("../scripts/backfill-report.cjs");

const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

test("finished batches stay in the report when a run stops and is resumed", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "backfill-report-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const outPath = path.join(dir, "report.json");

  const first = { totals: { renamed: 0 }, collected: { renames: [] } };
  const report = openReport({ outPath, dryRun: false, resuming: false, ...first });
  first.totals.renamed += 1;
  first.collected.renames.push({ shadeId: 1 });
  report.save(40);
  // The next batch fails here: the first one is on disk with the cursor to resume from.
  assert.deepEqual(read(outPath), { dryRun: false, resumeAfter: 40, renamed: 1, renames: [{ shadeId: 1 }] });

  const second = { totals: { renamed: 0 }, collected: { renames: [] } };
  const resumed = openReport({ outPath, dryRun: false, resuming: true, ...second });
  second.totals.renamed += 1;
  second.collected.renames.push({ shadeId: 2 });
  resumed.save(null);
  assert.deepEqual(read(outPath), { dryRun: false, resumeAfter: null, renamed: 2, renames: [{ shadeId: 1 }, { shadeId: 2 }] });

  // A dry run and a real run never share a report; a run from the start replaces it.
  assert.throws(() => openReport({ outPath, dryRun: true, resuming: true, ...second }), /use another --out file/);
  const fresh = { totals: { renamed: 0 }, collected: { renames: [] } };
  openReport({ outPath, dryRun: true, resuming: false, ...fresh }).save(null);
  assert.deepEqual(read(outPath).renames, []);
});
