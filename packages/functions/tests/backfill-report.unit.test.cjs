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
  const report = openReport({ outPath, dryRun: false, after: 0, ...first });
  first.totals.renamed += 1;
  first.collected.renames.push({ shadeId: 1 });
  report.save(40);
  // The next batch fails here: the first one is on disk with the cursor to resume from.
  assert.deepEqual(read(outPath), { dryRun: false, resumeAfter: 40, renamed: 1, renames: [{ shadeId: 1 }] });

  // Another cursor would count a batch twice or leave one out.
  for (const after of [20, 60]) {
    const other = { totals: { renamed: 0 }, collected: { renames: [] } };
    assert.throws(() => openReport({ outPath, dryRun: false, after, ...other }), /resumes with --after 40/);
    assert.deepEqual(other, { totals: { renamed: 0 }, collected: { renames: [] } });
  }

  const second = { totals: { renamed: 0 }, collected: { renames: [] } };
  const resumed = openReport({ outPath, dryRun: false, after: 40, ...second });
  second.totals.renamed += 1;
  second.collected.renames.push({ shadeId: 2 });
  resumed.save(null);
  assert.deepEqual(read(outPath), { dryRun: false, resumeAfter: null, renamed: 2, renames: [{ shadeId: 1 }, { shadeId: 2 }] });

  // A dry run and a real run never share a report; a run from the start replaces it.
  assert.throws(() => openReport({ outPath, dryRun: true, after: 40, ...second }), /use another --out file/);
  // The scan is finished: no cursor continues it.
  assert.throws(() => openReport({ outPath, dryRun: false, after: 40, ...second }), /holds a finished scan/);
  const fresh = { totals: { renamed: 0 }, collected: { renames: [] } };
  openReport({ outPath, dryRun: true, after: 0, ...fresh }).save(null);
  assert.deepEqual(read(outPath).renames, []);
});
