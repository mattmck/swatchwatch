const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

let result = { rows: [], rowCount: 1 };
let last = null;
const dbPath = path.resolve(__dirname, "../dist/lib/db.js");
require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    query: async (sql, params) => {
      last = { sql, params };
      return result;
    },
    transaction: async (cb) => cb({ query: async () => ({ rows: [] }) }),
  },
};

const { getIngestionJobById, getIngestionJobForClaim, markIngestionJobRunning } = require("../dist/lib/ingestion-repo");
const FINGERPRINT = "md5(coalesce(j.metrics_json::text, ''))";

describe("claiming an ingestion job (#630)", () => {
  it("the claim re-checks the status and the fingerprint, and says whether it wrote", async () => {
    assert.equal(await markIngestionJobRunning(7, { a: 1 }, "abc"), true);
    assert.deepEqual(last.params, [7, { a: 1 }, "abc"]);
    assert.match(last.sql, /j\.status IN \('queued', 'running'\)/);
    assert.ok(last.sql.includes(`AND ${FINGERPRINT} = $3`));
    result = { rows: [], rowCount: 0 };
    assert.equal(await markIngestionJobRunning(7, {}, "abc"), false);
  });

  it("the fingerprint is read with the row and never leaves in the job record", async () => {
    result = {
      rowCount: 1,
      rows: [{ jobId: "7", source: "s", jobType: "x", status: "queued", startedAt: "t", finishedAt: null, metrics: { a: 1 }, error: null, fingerprint: "abc" }],
    };
    const read = await getIngestionJobForClaim(7);
    assert.ok(last.sql.includes(`${FINGERPRINT} AS fingerprint`));
    assert.equal(read.fingerprint, "abc");
    assert.deepEqual(read.job.metrics, { a: 1 });
    assert.equal("fingerprint" in (await getIngestionJobById(7)), false);
  });
});
