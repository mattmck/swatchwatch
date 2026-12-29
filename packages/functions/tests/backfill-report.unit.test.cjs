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

  // A dry run and a real run never share a report.
  assert.throws(() => openReport({ outPath, dryRun: true, after: 40, ...second }), /use another --out file/);
  // The scan is finished: no cursor continues it.
  assert.throws(() => openReport({ outPath, dryRun: false, after: 40, ...second }), /holds a finished scan/);
});

test("a run from the start never replaces a --write report that lists changes", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "backfill-report-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const outPath = path.join(dir, "report.json");
  const start = (dryRun) => openReport({ outPath, dryRun, after: 0, totals: { renamed: 0 }, collected: { renames: [] } });

  // The repeat of a --write run finds nothing left to change: its report would be empty.
  const applied = { dryRun: false, resumeAfter: null, renamed: 1, renames: [{ shadeId: 1 }] };
  fs.writeFileSync(outPath, JSON.stringify(applied));
  for (const dryRun of [false, true]) {
    assert.throws(() => start(dryRun), /holds the report of a --write run.*use another --out file/);
  }
  assert.deepEqual(read(outPath), applied);

  // A dry-run report, and a --write report that lists nothing, are replaced by a run from the start.
  for (const earlier of [{ dryRun: true, renames: [{ shadeId: 1 }] }, { dryRun: false, resumeAfter: null, renamed: 0, renames: [] }]) {
    fs.writeFileSync(outPath, JSON.stringify(earlier));
    start(true).save(null);
    assert.deepEqual(read(outPath), { dryRun: true, resumeAfter: null, renamed: 0, renames: [] });
  }
});

test("a report path that cannot be written fails before the first batch, and an earlier report survives", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "backfill-report-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const open = (outPath, after = 0) =>
    openReport({ outPath, dryRun: false, after, totals: { split: 0 }, collected: { splits: [] } });

  assert.throws(() => open(path.join(dir, "missing", "report.json")), /ENOENT/);
  assert.throws(() => open(dir), /EISDIR/);

  // A run that stops in its first batch leaves a file its printed cursor resumes from.
  const fresh = path.join(dir, "fresh.json");
  open(fresh, 25);
  assert.deepEqual(read(fresh), { dryRun: false, resumeAfter: 25, split: 0, splits: [] });
  assert.doesNotThrow(() => open(fresh, 25));

  // An earlier report is replaced by the first finished batch, not by starting.
  const earlier = path.join(dir, "earlier.json");
  fs.writeFileSync(earlier, '{"dryRun":true}');
  open(earlier);
  assert.equal(fs.readFileSync(earlier, "utf8"), '{"dryRun":true}');
});
